import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Keypair } from "@solana/web3.js";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createWebServer } from "./server.ts";
import { clearChainAdapterOverrides, registerChainAdapter } from "../chains/index.ts";
import type { ChainAdapter, ChainRequest } from "../chains/types.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function mockChainAdapter(pad: ChainRequest["pad"], calls: string[]): ChainAdapter {
  return {
    prepare(request) {
      calls.push(`${pad}:prepare`);
      return { ...request, adapter: pad };
    },
    async compile(request) {
      calls.push(`${pad}:compile`);
      return { ...request, engine: pad === "meteora-dbc" ? "meteora-dbc" : pad === "uniswap-v4" ? "uniswap-v4" : "existing-pumpfun-ladder", rawTransaction: "mock-transaction" };
    },
    async submit(request) {
      calls.push(`${pad}:submit`);
      return { id: `${pad}-transaction`, chain: request.chain, pad };
    },
    async confirm(submission) {
      calls.push(`${pad}:confirm`);
      return { ...submission, status: "confirmed" };
    },
  };
}

test("web API starts a configured launch and reports completion without transactions", async (t) => {
  const previousSimulation = process.env.WEB_SIMULATION;
  const previousAutomationState = process.env.AUTOMATION_STATE;
  const previousWalletState = process.env.WALLET_REGISTRY_STATE;
  const previousPnlState = process.env.PNL_STATE;
  const previousFactoryState = process.env.FACTORY_STATE;
  const previousFactoryWallets = process.env.FACTORY_WALLETS;
  const previousFactoryActions = process.env.FACTORY_ACTIONS_STATE;
  const previousFactoryUsage = process.env.FACTORY_USAGE_STATE;
  const previousWarmState = process.env.WARM_STATE;
  const previousHusherKey = process.env.HUSHER_API_KEY;
  const previousHusherApproval = process.env.HUSHER_PARTNER_APPROVED;
  const previousHusherBase = process.env.HUSHER_BASE_URL;
  const automationDirectory = mkdtempSync(join(tmpdir(), "bundler-web-automation-"));
  process.env.WEB_SIMULATION = "1";
  process.env.AUTOMATION_STATE = join(automationDirectory, "automations.json");
  process.env.WALLET_REGISTRY_STATE = join(automationDirectory, "wallets.json");
  process.env.PNL_STATE = join(automationDirectory, "pnl.json");
  process.env.FACTORY_STATE = join(automationDirectory, "factory.json");
  process.env.FACTORY_WALLETS = join(automationDirectory, "factory-wallets.json");
  process.env.FACTORY_ACTIONS_STATE = join(automationDirectory, "factory-actions.json");
  process.env.FACTORY_USAGE_STATE = join(automationDirectory, "factory-usage.json");
  process.env.WARM_STATE = join(automationDirectory, "warm.json");
  delete process.env.HUSHER_API_KEY;
  delete process.env.HUSHER_PARTNER_APPROVED;
  delete process.env.HUSHER_BASE_URL;
  const server = createWebServer();
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  let jobId = "";

  t.after(async () => {
    clearChainAdapterOverrides();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    if (previousSimulation === undefined) delete process.env.WEB_SIMULATION;
    else process.env.WEB_SIMULATION = previousSimulation;
    if (previousAutomationState === undefined) delete process.env.AUTOMATION_STATE;
    else process.env.AUTOMATION_STATE = previousAutomationState;
    if (previousWalletState === undefined) delete process.env.WALLET_REGISTRY_STATE;
    else process.env.WALLET_REGISTRY_STATE = previousWalletState;
    if (previousPnlState === undefined) delete process.env.PNL_STATE;
    else process.env.PNL_STATE = previousPnlState;
    if (previousFactoryState === undefined) delete process.env.FACTORY_STATE;
    else process.env.FACTORY_STATE = previousFactoryState;
    if (previousFactoryWallets === undefined) delete process.env.FACTORY_WALLETS;
    else process.env.FACTORY_WALLETS = previousFactoryWallets;
    if (previousFactoryActions === undefined) delete process.env.FACTORY_ACTIONS_STATE;
    else process.env.FACTORY_ACTIONS_STATE = previousFactoryActions;
    if (previousFactoryUsage === undefined) delete process.env.FACTORY_USAGE_STATE;
    else process.env.FACTORY_USAGE_STATE = previousFactoryUsage;
    if (previousWarmState === undefined) delete process.env.WARM_STATE;
    else process.env.WARM_STATE = previousWarmState;
    if (previousHusherKey === undefined) delete process.env.HUSHER_API_KEY;
    else process.env.HUSHER_API_KEY = previousHusherKey;
    if (previousHusherApproval === undefined) delete process.env.HUSHER_PARTNER_APPROVED;
    else process.env.HUSHER_PARTNER_APPROVED = previousHusherApproval;
    if (previousHusherBase === undefined) delete process.env.HUSHER_BASE_URL;
    else process.env.HUSHER_BASE_URL = previousHusherBase;
    if (jobId) rmSync(resolve(ROOT, "state", "web-launches", jobId), { recursive: true, force: true });
  });

  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  const integrations = await fetch(`${base}/api/integrations`);
  assert.equal(integrations.status, 200);
  const integrationStatus = await integrations.json();
  assert.equal(integrationStatus.husher.services.privateFunding, false);
  const warmer = await fetch(`${base}/api/warmer`, { method: "POST" });
  assert.equal(warmer.status, 200);
  assert.equal((await warmer.json()).simulated, true);
  const page = await fetch(`${base}/simple-launch.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Simple Launch<\/title>/);

  const market = await fetch(`${base}/api/market/${Keypair.generate().publicKey.toBase58()}`);
  assert.equal(market.status, 200);
  assert.equal((await market.json()).marketCapUsd, 100000);
  const marketHistory = await fetch(`${base}/api/market/${Keypair.generate().publicKey.toBase58()}/history`);
  assert.equal(marketHistory.status, 200);
  assert.equal((await marketHistory.json()).length, 12);
  const marketHolders = await fetch(`${base}/api/market/${Keypair.generate().publicKey.toBase58()}/holders`);
  assert.equal(marketHolders.status, 200);
  assert.equal((await marketHolders.json()).length, 2);

  const detection = await fetch(`${base}/api/detection`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mint: Keypair.generate().publicKey.toBase58() }),
  });
  assert.equal(detection.status, 200);
  assert.equal((await detection.json()).scorePct, 0);

  const factory = await fetch(`${base}/api/factory`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ count: 3 }),
  });
  assert.equal(factory.status, 201);
  assert.equal((await factory.json()).wallets, 3);

  const createdWallet = await fetch(`${base}/api/wallets/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "UI wallet", group: "Test" }),
  });
  assert.equal(createdWallet.status, 201);
  const wallet = await createdWallet.json();
  assert.equal(wallet.name, "UI wallet");
  assert.equal("secret" in wallet, false);
  const walletAnalytics = await fetch(`${base}/api/wallets/${wallet.address}/analytics`);
  assert.equal(walletAnalytics.status, 200);
  assert.equal((await walletAnalytics.json()).solLamports, "0");
  const uiState = await fetch(`${base}/api/ui/state`);
  assert.equal(uiState.status, 200);
  assert.equal((await uiState.json()).wallets.length, 4);

  const automation = await fetch(`${base}/api/automations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "autoBuy", mint: Keypair.generate().publicKey.toBase58() }),
  });
  assert.equal(automation.status, 202);
  const automationRun = await fetch(`${base}/api/automations/run`, { method: "POST" });
  assert.equal(automationRun.status, 200);
  const automationResult = await automationRun.json();
  assert.equal(automationResult.automations[0].status, "complete");
  const analyticsAfterTrade = await fetch(`${base}/api/ui/state`);
  const analyticsJson = await analyticsAfterTrade.json();
  assert.equal(analyticsJson.automationAnalytics.realizedPnlLamports, "-10000000");

  const invalid = await fetch(`${base}/api/launches`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "", symbol: "COMM", ownership: 15, style: "balanced" }),
  });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /token name/);

  const preview = await fetch(`${base}/api/launches/preview`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Community Coin", symbol: "COMM", ownership: 22, style: "balanced" }),
  });
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).projectedSupplyPct, 22);

  const started = await fetch(`${base}/api/launches`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Community Coin", symbol: "COMM", ownership: 22, style: "balanced" }),
  });
  assert.equal(started.status, 202);
  const initial = await started.json();
  jobId = initial.id;
  assert.ok(jobId);
  assert.equal(initial.simulated, true);

  const config = JSON.parse(readFileSync(resolve(ROOT, "state", "web-launches", jobId, "launch.json"), "utf8")) as Record<string, unknown>;
  assert.equal(config.name, "Community Coin");
  assert.equal(config.targetSupplyPct, 22);
  assert.equal(config.ladderBlocks, 16);
  assert.equal(config.block0Buyers, 0);
  assert.equal(config.migrationMode, "hold");
  assert.equal("metadataUri" in config, false);

  let job = initial;
  for (let attempt = 0; attempt < 20 && job.status !== "complete"; attempt++) {
    await delay(20);
    const response = await fetch(`${base}/api/launches/${jobId}`);
    assert.equal(response.status, 200);
    job = await response.json();
  }
  assert.equal(job.status, "complete");
  assert.equal(job.stage, 5);
  assert.equal(job.simulated, true);
  assert.match(job.message, /No funds moved/);

  process.env.UNISWAP_V4_LAUNCH_ABI = "function createToken(string name,string symbol,string uri,uint256 ownership)";
  process.env.UNISWAP_V4_LAUNCH_FUNCTION = "createToken";
  process.env.UNISWAP_V4_LAUNCH_CONTRACT = "0x0000000000000000000000000000000000000001";
  process.env.EVM_WALLET_PRIVATE_KEY = "0x0123456789012345678901234567890123456789012345678901234567890123";
  for (const [chain, pad] of [["solana", "meteora-dbc"], ["evm", "uniswap-v4"]] as const) {
    const calls: string[] = [];
    registerChainAdapter(pad, mockChainAdapter(pad, calls));
    const response = await fetch(`${base}/api/launches`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: `${pad} Token`, symbol: "ADAPT", ownership: 15, style: "balanced", chain, pad }),
    });
    const responseText = await response.text();
    assert.equal(response.status, 202, responseText);
    const adapterJob = JSON.parse(responseText);
    assert.equal(adapterJob.status, "complete");
    assert.equal(adapterJob.chain, chain);
    assert.equal(adapterJob.pad, pad);
    assert.deepEqual(calls, [`${pad}:prepare`, `${pad}:compile`, `${pad}:submit`, `${pad}:confirm`]);
  }
});
