import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import { Wallet } from "ethers";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertDetectorReadable, readDetector, type DetectorReading } from "../detector.ts";
import { buildLaunchConfig, parseSimpleLaunchInput, type SimpleLaunchInput } from "./launchConfig.ts";
import { createCollection, createPrivateFunding, distributeFunding, executeCollection, husherStatus } from "../integrations/husher.ts";
import { main as processWarmQueue, warmQueueStatus } from "../funding/warm.ts";
import { createFactoryBatch, factoryStatus, listFactoryPublicWallets } from "../funding/factory.ts";
import { fundFactoryBatch } from "../funding/factoryFunding.ts";
import { parseAutomationConfig } from "../automation/policy.ts";
import { createAutomation, listAutomations, mutateAutomation } from "../automation/store.ts";
import { runDueAutomations } from "../automation/engine.ts";
import { automationAnalytics, walletAutomationPerformance } from "../automation/analytics.ts";
import { createProductWallet, exportProductWallet, importProductWallet, listProductWallets, updateProductWallet } from "../wallet/registry.ts";
import { readWalletPortfolio } from "../wallet/analytics.ts";
import { listMarketplaceWallets, purchaseMarketplaceWallet } from "../wallet/marketplace.ts";
import { listTradeOutcomes } from "../pnl/store.ts";
import { simulateDetection } from "../detection/simulator.ts";
import { readHolderSnapshots, readMarketHistory, readMarketSnapshot } from "../market/snapshot.ts";
import { exitConfigs } from "../trading/exit.ts";
import { launchWallets } from "../funding/targets.ts";
import { sendTelegramAlert, telegramStatus } from "../alerts/telegram.ts";
import { chainCapabilities, compile as compileChain, confirm as confirmChain, hasChainAdapterOverride, prepare as prepareChain, submit as submitChain } from "../chains/index.ts";
import { submitMeteoraFeeClaim } from "../chains/meteoraFees.ts";
import { uploadMetadata } from "../metadata.ts";
import { postgresStatus, recordLaunchMirror, recordScoreMirror } from "../db/postgres.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const HTML_PATH = resolve(ROOT, "simple-launch.html");
const BASE_CONFIG_PATH = resolve(ROOT, "config", "launch.json");
const LAUNCH_PATH = resolve(ROOT, "src", "launch.ts");
const LADDER_PATH = resolve(ROOT, "src", "ladder.ts");
const TSX_CLI_PATH = resolve(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const JOB_ROOT = resolve(ROOT, "state", "web-launches");

type LaunchJob = {
  id: string;
  status: "queued" | "running" | "complete" | "failed";
  stage: number;
  input: SimpleLaunchInput;
  createdAt: string;
  updatedAt: string;
  mint: string | null;
  simulated: boolean;
  message: string;
  scanner: DetectorReading | null;
};

function jobDirectory(id: string): string {
  return resolve(JOB_ROOT, id);
}

function jobPath(id: string): string {
  return resolve(jobDirectory(id), "job.json");
}

function saveJob(job: LaunchJob): void {
  job.updatedAt = new Date().toISOString();
  mkdirSync(dirname(jobPath(job.id)), { recursive: true });
  writeFileSync(jobPath(job.id), JSON.stringify(job, null, 2));
  void recordLaunchMirror(job).catch(() => false);
}

function notifyJob(job: LaunchJob): void {
  if (!job.simulated) void sendTelegramAlert(`${job.status === "complete" ? "Launch completed" : "Launch needs review"}: ${job.input.symbol}\n${job.message}\n${job.mint ?? "No token address"}`).catch(() => false);
}

function publicJob(job: LaunchJob): Record<string, unknown> {
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    name: job.input.name,
    symbol: job.input.symbol,
    ownership: job.input.ownership,
    style: job.input.style,
    chain: job.input.chain,
    pad: job.input.pad,
    mint: job.mint,
    simulated: job.simulated,
    message: job.message,
    scanner: job.scanner,
  };
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

function plainFailure(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : "The launch could not be started. Please try again.";
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of request) {
    text += String(chunk);
    if (text.length > 16_384) throw new Error("The request is too large.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("The launch details were not readable.");
  }
}

function scannerFailure(reading: DetectorReading, ownership: number): string | null {
  if (reading.launchTool) return "The final Safety check found a launch-pattern issue.";
  if ((reading.rotationPct ?? 0) > 0) return "The final Safety check found same-block token movement.";
  if ((reading.insidersPct ?? 0) > 0) return "The final Safety check found insider holdings.";
  if ((reading.snipersPct ?? 0) > 0) return "The final Safety check found sniper activity.";
  if ((reading.topHolderPct ?? 100) > 15) return "The final Safety check found concentrated holdings.";
  if ((reading.bundlerPct ?? 100) >= ownership) return "The final Safety check found bundled holdings.";
  return null;
}

async function finishWithScanner(job: LaunchJob): Promise<void> {
  if (process.env.WEB_SIMULATION === "1") {
    job.status = "complete";
    job.stage = 5;
    job.message = `${job.input.pad} adapter test launch completed. No funds moved.`;
    saveJob(job);
    return;
  }
  if (job.input.chain === "evm") {
    job.status = "complete";
    job.stage = 5;
    job.message = "Uniswap V4 transaction confirmed. Solana scanner checks do not apply.";
    notifyJob(job);
    saveJob(job);
    return;
  }
  if (!job.mint) {
    job.status = "failed";
    job.message = "The launch finished without a readable token address.";
    notifyJob(job);
    saveJob(job);
    return;
  }
  try {
    const reading = await readDetector(job.mint);
    assertDetectorReadable(reading);
    job.scanner = reading;
    void recordScoreMirror(job.mint, { ...reading }).catch(() => false);
    const failure = scannerFailure(reading, job.input.ownership);
    if (failure) {
      job.status = "failed";
      job.message = failure;
    } else {
      job.status = "complete";
      job.stage = 5;
      job.message = "Launch and final Safety checks completed.";
    }
  } catch {
    job.status = "failed";
    job.message = "The token launched, but its final Safety check was unavailable.";
  }
  notifyJob(job);
  saveJob(job);
}

function runLaunch(job: LaunchJob, configPath: string): void {
  if (process.env.WEB_SIMULATION === "1") {
    job.status = "running";
    job.stage = 1;
    job.simulated = true;
    saveJob(job);
    setTimeout(() => {
      job.status = "complete";
      job.stage = 5;
      job.message = "Test launch completed. No funds moved.";
      saveJob(job);
    }, 40);
    return;
  }

  job.status = "running";
  job.stage = 1;
  saveJob(job);
  const logPath = resolve(jobDirectory(job.id), "engine.log");
  const child = spawn(process.execPath, [TSX_CLI_PATH, LAUNCH_PATH], {
    cwd: ROOT,
    env: { ...process.env, LAUNCH_CONFIG: configPath },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const onOutput = (chunk: unknown): void => {
    const text = String(chunk);
    appendFileSync(logPath, text);
    const mintMatches = [...text.matchAll(/mint:\s+([1-9A-HJ-NP-Za-km-z]{32,44})/g)];
    if (mintMatches.length > 0) job.mint = mintMatches[mintMatches.length - 1][1];
    if (text.includes("=== SUBMIT LADDER ===")) job.stage = Math.max(job.stage, 2);
    if (/block [1-9]\d*: sent/.test(text)) job.stage = Math.max(job.stage, 3);
    saveJob(job);
  };
  child.stdout.on("data", onOutput);
  child.stderr.on("data", onOutput);
  child.on("error", () => {
    job.status = "failed";
    job.message = "The launch engine could not be started.";
    saveJob(job);
  });
  child.on("close", (code) => {
    if (code !== 0) {
      job.status = "failed";
      job.message = "The launch stopped safely. No further purchases were made.";
      notifyJob(job);
      saveJob(job);
      return;
    }
    job.stage = 4;
    saveJob(job);
    void finishWithScanner(job);
  });
}

async function chainPayload(job: LaunchJob, base: Record<string, unknown>): Promise<Record<string, unknown>> {
  const input = job.input;
  let uri = process.env.WEB_SIMULATION === "1" ? `https://simulation.local/${input.symbol}.json` : typeof base.metadataUri === "string" ? base.metadataUri : "";
  if (!uri) {
    uri = await uploadMetadata({ name: input.name, symbol: input.symbol, description: input.name, imagePath: resolve(ROOT, "assets", "test.png") });
  }
  if (input.pad === "meteora-dbc") {
    let payer: Keypair;
    try { payer = launchWallets()[0] ?? Keypair.generate(); }
    catch { payer = Keypair.generate(); }
    const config = Keypair.generate();
    const baseMint = Keypair.generate();
    job.mint = baseMint.publicKey.toBase58();
    return {
      payerSecret: Array.from(payer.secretKey), configSecret: Array.from(config.secretKey), baseMintSecret: Array.from(baseMint.secretKey),
      name: input.name, symbol: input.symbol, uri,
    };
  }
  const privateKey = process.env.EVM_WALLET_PRIVATE_KEY?.trim() || (process.env.WEB_SIMULATION === "1" ? Wallet.createRandom().privateKey : "");
  const abi = process.env.UNISWAP_V4_LAUNCH_ABI?.trim();
  const functionName = process.env.UNISWAP_V4_LAUNCH_FUNCTION?.trim();
  const to = process.env.UNISWAP_V4_LAUNCH_CONTRACT?.trim();
  if (!privateKey || !abi || !functionName || !to) throw new Error("Uniswap V4 requires the approved ABI, function, contract, and EVM wallet private key.");
  return { abi, functionName, args: [input.name, input.symbol, uri, input.ownership], to, privateKey };
}

async function runChainLaunch(job: LaunchJob, base: Record<string, unknown>): Promise<void> {
  const useMock = hasChainAdapterOverride(job.input.pad);
  job.simulated = process.env.WEB_SIMULATION === "1" && !useMock;
  if (job.simulated) {
    job.status = "complete";
    job.stage = 5;
    job.message = `${job.input.pad} test launch completed. No funds moved.`;
    saveJob(job);
    return;
  }
  job.status = "running";
  job.stage = 1;
  saveJob(job);
  try {
    const prepared = prepareChain({ chain: job.input.chain, pad: job.input.pad, payload: await chainPayload(job, base) });
    job.stage = 2;
    saveJob(job);
    const compiled = await compileChain(prepared);
    job.stage = 3;
    saveJob(job);
    const submission = await submitChain(compiled);
    job.stage = 4;
    saveJob(job);
    await confirmChain(submission);
    await finishWithScanner(job);
  } catch (error) {
    job.status = "failed";
    job.message = error instanceof Error ? error.message : `The ${job.input.pad} launch stopped before completion.`;
    notifyJob(job);
    saveJob(job);
  }
}

async function previewLaunch(input: SimpleLaunchInput): Promise<Record<string, unknown>> {
  if (input.pad !== "pumpfun") return { projectedSupplyPct: input.ownership, totalCommittedSol: 0, withinBand: true, simulated: process.env.WEB_SIMULATION === "1" };
  if (process.env.WEB_SIMULATION === "1") return { projectedSupplyPct: input.ownership, totalCommittedSol: 0, withinBand: true, simulated: true };
  const id = randomUUID();
  const directory = resolve(JOB_ROOT, "previews", id);
  mkdirSync(directory, { recursive: true });
  const base = JSON.parse(readFileSync(BASE_CONFIG_PATH, "utf8")) as Record<string, unknown>;
  const configPath = resolve(directory, "launch.json");
  writeFileSync(configPath, JSON.stringify(buildLaunchConfig(base, input, ROOT), null, 2));
  return new Promise((resolvePreview, reject) => {
    const child = spawn(process.execPath, [TSX_CLI_PATH, LADDER_PATH], { cwd: ROOT, env: { ...process.env, LAUNCH_CONFIG: configPath }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += String(chunk); });
    child.stderr.on("data", (chunk) => { output += String(chunk); });
    child.on("error", reject);
    child.on("close", (code) => {
      const projected = /projected supply:\s+([\d.]+)%/.exec(output);
      const committed = /total committed across ladder:\s+([\d.]+) SOL/.exec(output);
      if (code !== 0 || !projected || !committed) {
        reject(new Error("The launch preview could not fit the current wallet and funding settings."));
        return;
      }
      resolvePreview({ projectedSupplyPct: Number(projected[1]), totalCommittedSol: Number(committed[1]), withinBand: !output.includes("OUTSIDE BAND"), simulated: false });
    });
  });
}

async function startLaunch(input: SimpleLaunchInput): Promise<LaunchJob> {
  const id = randomUUID();
  const directory = jobDirectory(id);
  mkdirSync(directory, { recursive: true });
  const base = JSON.parse(readFileSync(BASE_CONFIG_PATH, "utf8")) as Record<string, unknown>;
  const config = buildLaunchConfig(base, input, ROOT);
  const configPath = resolve(directory, "launch.json");
  writeFileSync(configPath, JSON.stringify(config, null, 2));
  const job: LaunchJob = {
    id,
    status: "queued",
    stage: 0,
    input,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mint: null,
    simulated: false,
    message: "Your launch is queued.",
    scanner: null,
  };
  saveJob(job);
  if (input.pad === "pumpfun") runLaunch(job, configPath);
  else await runChainLaunch(job, base);
  return job;
}

function listLaunchJobs(): LaunchJob[] {
  try {
    return readdirSync(JOB_ROOT).map(loadJob).filter((job): job is LaunchJob => job !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

function listWallets(): Record<string, unknown>[] {
  const engine: Record<string, unknown>[] = [];
  for (const file of ["wallets.json", "wallets.replacement.json"]) {
    try {
      const stored = JSON.parse(readFileSync(resolve(ROOT, file), "utf8")) as { address?: string }[];
      stored.forEach((wallet, index) => {
        if (wallet.address) engine.push({ address: wallet.address, name: `${file.includes("replacement") ? "Replacement" : "Launch"} wallet ${index + 1}`, group: "Engine", source: "engine" });
      });
    } catch {
      // Optional engine wallet files.
    }
  }
  return [...listProductWallets(), ...listFactoryPublicWallets(), ...engine];
}

function loadJob(id: string): LaunchJob | null {
  try {
    return JSON.parse(readFileSync(jobPath(id), "utf8")) as LaunchJob;
  } catch {
    return null;
  }
}

export function createWebServer(): ReturnType<typeof createServer> {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        sendJson(response, 200, { ok: true });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/integrations") {
        sendJson(response, 200, { husher: husherStatus(), warmer: warmQueueStatus(), factory: factoryStatus(), telegram: telegramStatus(), chains: chainCapabilities(), database: postgresStatus() });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/factory") {
        sendJson(response, 200, factoryStatus());
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/factory") {
        const body = await readBody(request) as Record<string, unknown>;
        createFactoryBatch(body.count === undefined ? 20 : Number(body.count));
        sendJson(response, 201, factoryStatus());
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/factory/fund") {
        sendJson(response, 200, await fundFactoryBatch());
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/warmer") {
        if (process.env.WEB_SIMULATION !== "1") await processWarmQueue();
        sendJson(response, 200, { warmer: warmQueueStatus(), simulated: process.env.WEB_SIMULATION === "1" });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/husher/fund") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, await createPrivateFunding({
          send: String(body.send ?? "USDT"), sendNetwork: String(body.sendNetwork ?? "BSC"),
          receive: "SOL", receiveNetwork: "SOL", amount: Number(body.amount), receiveAddress: String(body.receiveAddress ?? ""),
        }));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/husher/distribute") {
        const body = await readBody(request) as Record<string, unknown>;
        const recipients = Array.isArray(body.recipients) ? body.recipients.map((recipient) => {
          const item = recipient as Record<string, unknown>;
          return { address: String(item.address ?? ""), percent: Number(item.percent), timeDelay: Number(item.timeDelay ?? 0) };
        }) : [];
        sendJson(response, 200, await distributeFunding({
          send: String(body.send ?? "USDT"), sendNetwork: String(body.sendNetwork ?? "BSC"),
          receive: "SOL", receiveNetwork: "SOL", totalAmount: Number(body.totalAmount), recipients,
        }));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/husher/collect") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, await createCollection({
          send: String(body.send ?? "SOL"), sendNetwork: "SOL", receive: String(body.receive ?? "USDT"),
          receiveNetwork: String(body.receiveNetwork ?? "BSC"), addressCount: Number(body.addressCount), receiveAddress: String(body.receiveAddress ?? ""),
        }));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/husher/collect/execute") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, await executeCollection(String(body.orderId ?? "")));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/fees/meteora/claim") {
        const body = await readBody(request) as Record<string, unknown>;
        const dev = launchWallets()[0];
        if (!dev) throw new Error("No dev wallet is available for fee claims.");
        const signature = await submitMeteoraFeeClaim({
          pool: String(body.pool ?? ""), payerSecret: Array.from(dev.secretKey),
          receiver: typeof body.receiver === "string" && body.receiver.trim() ? body.receiver.trim() : undefined,
        });
        sendJson(response, 200, { signature });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/marketplace/wallets") {
        sendJson(response, 200, { wallets: listMarketplaceWallets() });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/marketplace/wallets/purchase") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, purchaseMarketplaceWallet(String(body.address ?? "")));
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/ui/state") {
        sendJson(response, 200, {
          launches: listLaunchJobs().map(publicJob),
          automations: listAutomations(),
          automationAnalytics: automationAnalytics(listAutomations(), listTradeOutcomes()),
          wallets: listWallets(),
          marketplaceWallets: listMarketplaceWallets(),
          integrations: { husher: husherStatus(), warmer: warmQueueStatus(), factory: factoryStatus(), telegram: telegramStatus(), chains: chainCapabilities(), database: postgresStatus() },
        });
        return;
      }
      const walletAnalyticsMatch = /^\/api\/wallets\/([1-9A-HJ-NP-Za-km-z]{32,44})\/analytics$/.exec(url.pathname);
      if (request.method === "GET" && walletAnalyticsMatch) {
        sendJson(response, 200, await readWalletPortfolio(walletAnalyticsMatch[1], listAutomations()));
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/wallets") {
        sendJson(response, 200, { wallets: listWallets() });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/wallets/create") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 201, createProductWallet(body.name, body.group));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/wallets/import") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 201, importProductWallet(body.secret, body.name, body.group));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/wallets/export") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, exportProductWallet(String(body.address ?? "")));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/wallets/update") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, updateProductWallet(String(body.address ?? ""), body.name, body.group));
        return;
      }
      const marketHistoryMatch = /^\/api\/market\/([1-9A-HJ-NP-Za-km-z]{32,44})\/(history|holders)$/.exec(url.pathname);
      if (request.method === "GET" && marketHistoryMatch) {
        sendJson(response, 200, marketHistoryMatch[2] === "history" ? await readMarketHistory(marketHistoryMatch[1]) : await readHolderSnapshots(marketHistoryMatch[1]));
        return;
      }
      const marketMatch = /^\/api\/market\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(url.pathname);
      if (request.method === "GET" && marketMatch) {
        sendJson(response, 200, await readMarketSnapshot(marketMatch[1]));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/detection") {
        const body = await readBody(request) as Record<string, unknown>;
        sendJson(response, 200, await simulateDetection(String(body.mint ?? "")));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/trading/exit") {
        const body = await readBody(request) as Record<string, unknown>;
        const configs = exitConfigs(launchWallets().map((wallet) => wallet.publicKey.toBase58()), {
          mint: String(body.mint ?? ""),
          percent: Number(body.percent),
          walletAddress: typeof body.walletAddress === "string" ? body.walletAddress : undefined,
          mode: body.mode === "nuke" ? "nuke" : "staggered",
        });
        const jobs = configs.map((config) => createAutomation(config));
        sendJson(response, 202, { jobs });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/automations") {
        sendJson(response, 200, { automations: listAutomations() });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/automations") {
        const job = createAutomation(parseAutomationConfig(await readBody(request)));
        sendJson(response, 202, job);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/automations/run") {
        await runDueAutomations();
        sendJson(response, 200, { automations: listAutomations() });
        return;
      }
      const automationMatch = /^\/api\/automations\/([0-9a-f-]{36})\/(pause|resume|cancel)$/.exec(url.pathname);
      if (request.method === "POST" && automationMatch) {
        sendJson(response, 200, mutateAutomation(automationMatch[1], automationMatch[2] as "pause" | "resume" | "cancel"));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/launches/preview") {
        sendJson(response, 200, await previewLaunch(parseSimpleLaunchInput(await readBody(request))));
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/launches") {
        sendJson(response, 200, { launches: listLaunchJobs().map(publicJob) });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/launches") {
        const input = parseSimpleLaunchInput(await readBody(request));
        const job = await startLaunch(input);
        sendJson(response, 202, publicJob(job));
        return;
      }
      const match = /^\/api\/launches\/([0-9a-f-]{36})$/.exec(url.pathname);
      if (request.method === "GET" && match) {
        const job = loadJob(match[1]);
        if (!job) sendJson(response, 404, { error: "That launch could not be found." });
        else sendJson(response, 200, publicJob(job));
        return;
      }
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/simple-launch.html")) {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        response.end(readFileSync(HTML_PATH));
        return;
      }
      if (request.method === "GET" && url.pathname === "/favicon.ico") {
        response.writeHead(204);
        response.end();
        return;
      }
      sendJson(response, 404, { error: "Not found." });
    } catch (error) {
      sendJson(response, 400, { error: plainFailure(error) });
    }
  });
}

export function main(): void {
  const port = Number(process.env.PORT ?? 3000);
  const server = createWebServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`Simple Launch is available at http://localhost:${port}/simple-launch.html`);
  });
  const scheduler = setInterval(() => { void runDueAutomations(); }, 5_000);
  scheduler.unref();
  let factoryWorkerRunning = false;
  const factoryScheduler = setInterval(() => {
    if (factoryWorkerRunning) return;
    factoryWorkerRunning = true;
    void (async () => {
      await fundFactoryBatch().catch((error) => console.error(`Factory funding: ${error instanceof Error ? error.message : error}`));
      await processWarmQueue().catch((error) => console.error(`Factory warm-up: ${error instanceof Error ? error.message : error}`));
    })().finally(() => { factoryWorkerRunning = false; });
  }, 60_000);
  factoryScheduler.unref();
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
