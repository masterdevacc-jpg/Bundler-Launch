import { Keypair, PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { connection } from "../rpc/connection.ts";
import { launchWallets } from "../funding/targets.ts";
import { buildBuyIx } from "../launchpads/pumpfun/buy.ts";
import { buildSellIx } from "../launchpads/pumpfun/sell.ts";
import { bondingCurvePda } from "../launchpads/pumpfun/accounts.ts";
import { buildTipIx, buildTx, sign } from "../bundle/tx.ts";
import { tipAccountQueue } from "../bundle/tip.ts";
import { submitBundle, waitForBundle } from "../bundle/submit.ts";
import { readFeeBps, readFeeRecipient } from "../bundle/assemble.ts";
import { fetchTipFloorLamports } from "../bundle/tipfloor.ts";
import { assertDetectorReadable, readDetector } from "../detector.ts";
import type { AutomationJob } from "./policy.ts";
import { listAutomations, saveAutomation } from "./store.ts";
import { recordPnlMirror } from "../db/postgres.ts";
import { recordTradeOutcome } from "../pnl/store.ts";

let running = false;

async function held(owner: PublicKey, mint: PublicKey): Promise<bigint> {
  try {
    return BigInt((await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value.amount);
  } catch {
    return 0n;
  }
}

function selectWallet(job: AutomationJob, wallets: Keypair[]): Keypair {
  if (job.config.walletAddress) {
    const wallet = wallets.find((candidate) => candidate.publicKey.toBase58() === job.config.walletAddress);
    if (!wallet) throw new Error("Selected wallet is not available to the launch engine.");
    return wallet;
  }
  if (job.config.whitelist.length > 0) {
    const allowed = new Set(job.config.whitelist);
    const wallet = wallets.find((candidate) => allowed.has(candidate.publicKey.toBase58()));
    if (!wallet) throw new Error("No whitelisted launch wallet is available.");
    return wallet;
  }
  const wallet = wallets[0];
  if (!wallet) throw new Error("No launch wallet is available.");
  return wallet;
}

async function checkMarketCap(job: AutomationJob): Promise<void> {
  if (job.config.minMarketCap === null && job.config.maxMarketCap === null) return;
  const apiKey = process.env.SOLANA_TRACKER_API_KEY;
  if (!apiKey) throw new Error("Market-cap limits require SOLANA_TRACKER_API_KEY.");
  const response = await fetch(`https://data.solanatracker.io/tokens/${encodeURIComponent(job.config.mint)}`, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error("Market-cap data is unavailable.");
  const data = await response.json() as Record<string, unknown>;
  const token = data.token && typeof data.token === "object" ? data.token as Record<string, unknown> : {};
  const marketCap = Number(data.marketCap ?? data.market_cap ?? token.marketCap ?? token.market_cap);
  if (!Number.isFinite(marketCap)) throw new Error("Market-cap data is incomplete.");
  if (job.config.minMarketCap !== null && marketCap < job.config.minMarketCap) throw new Error("Market cap is below the configured range.");
  if (job.config.maxMarketCap !== null && marketCap > job.config.maxMarketCap) throw new Error("Market cap is above the configured range.");
}

async function submitTrade(job: AutomationJob, side: "buy" | "sell"): Promise<string> {
  const mint = new PublicKey(job.config.mint);
  const wallets = launchWallets();
  let wallet = selectWallet(job, wallets);
  const curveInfo = await connection.getAccountInfo(bondingCurvePda(mint));
  if (!curveInfo) throw new Error("Token bonding curve is unavailable.");
  const creator = new PublicKey(curveInfo.data.subarray(49, 81));
  const feeRecipient = await readFeeRecipient(connection);
  const solBefore = BigInt(await connection.getBalance(wallet.publicKey));
  const tokenBefore = await held(wallet.publicKey, mint);
  let instruction;
  if (side === "buy") {
    const feeBps = await readFeeBps(connection);
    const lamports = BigInt(Math.round(job.config.amountSol * 1_000_000_000));
    const solIn = (lamports * 10_000n) / (10_000n + feeBps);
    const vToken = curveInfo.data.readBigUInt64LE(8);
    const vSol = curveInfo.data.readBigUInt64LE(16);
    const tokens = (vToken * solIn) / (vSol + solIn);
    if (tokens <= 0n) throw new Error("Buy amount is too small for this token.");
    const maxSolCost = (lamports * BigInt(10_000 + job.config.slippageBps)) / 10_000n;
    const ata = getAssociatedTokenAddressSync(mint, wallet.publicKey);
    instruction = [
      createAssociatedTokenAccountIdempotentInstruction(wallet.publicKey, ata, wallet.publicKey, mint),
      buildBuyIx({ mint, buyer: wallet.publicKey, creator, feeRecipient, tokenAmount: tokens, maxSolCost }),
    ];
  } else {
    if (!job.config.walletAddress && job.config.whitelist.length === 0) {
      for (const candidate of wallets) {
        if (await held(candidate.publicKey, mint) > 0n) { wallet = candidate; break; }
      }
    }
    const balance = await held(wallet.publicKey, mint);
    const tokens = (balance * BigInt(Math.round(job.config.sellPercent * 100))) / 10_000n;
    if (tokens <= 0n) throw new Error("Selected wallet has no tokens to sell.");
    instruction = [buildSellIx({ mint, seller: wallet.publicKey, creator, feeRecipient, tokenAmount: tokens, minSolOutput: 0n })];
  }
  const trade = sign(await buildTx(connection, wallet.publicKey, instruction), [wallet]);
  const tipLamports = Number(await fetchTipFloorLamports(95));
  const tip = sign(
    await buildTx(connection, wallet.publicKey, [buildTipIx(wallet.publicKey, new PublicKey(tipAccountQueue()[0]), tipLamports)]),
    [wallet],
  );
  const { bundleId } = await submitBundle([trade, tip]);
  if (!await waitForBundle(bundleId)) throw new Error("Trade bundle did not land.");
  const solAfter = BigInt(await connection.getBalance(wallet.publicKey));
  const tokenAfter = await held(wallet.publicKey, mint);
  const outcome = recordTradeOutcome({
    jobId: job.id, wallet: wallet.publicKey.toBase58(), mint: job.config.mint, kind: job.config.kind as "autoBuy" | "autoSell" | "volume", side,
    solDeltaLamports: (solAfter - solBefore).toString(), tokenDelta: (tokenAfter - tokenBefore).toString(), bundleId,
  });
  void recordPnlMirror(outcome.wallet, outcome.mint, { ...outcome }).catch(() => false);
  return bundleId;
}

async function executeAutomation(job: AutomationJob): Promise<string | null> {
  const reading = await readDetector(job.config.mint);
  assertDetectorReadable(reading);
  if (reading.launchTool || (reading.rotationPct ?? 0) > 0 || (reading.insidersPct ?? 0) > 0) {
    throw new Error("Sniper Guard found an unsafe token pattern.");
  }
  if (job.config.kind === "sniperGuard") {
    if ((reading.snipersPct ?? 0) > 0) {
      for (const candidate of listAutomations()) {
        if (candidate.id !== job.id && candidate.config.mint === job.config.mint && candidate.status === "active") {
          candidate.status = "paused";
          candidate.lastError = "Paused by Sniper Guard.";
          saveAutomation(candidate);
        }
      }
      throw new Error("Sniper Guard paused trading after detecting snipers.");
    }
    return null;
  }
  if ((reading.snipersPct ?? 0) > 0 && job.config.kind !== "autoSell") throw new Error("Sniper Guard detected snipers; buy delayed.");
  await checkMarketCap(job);
  const side = job.config.kind === "autoBuy" ? "buy"
    : job.config.kind === "autoSell" ? "sell"
    : ((job.config.counterTrading ? job.actions + 1 : job.actions) % 2 === 0 ? "buy" : "sell");
  return submitTrade(job, side);
}

export async function runDueAutomations(now = Date.now()): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const job of listAutomations()) {
      if (job.status !== "active") continue;
      if (job.expiresAt <= now || job.actions >= job.config.maxActions) {
        job.status = "complete";
        saveAutomation(job);
        continue;
      }
      if (job.nextActionAt > now) continue;
      if (process.env.WEB_SIMULATION === "1") {
        job.lastBundleId = job.config.kind === "sniperGuard" ? null : "simulated";
        if (job.config.kind !== "sniperGuard") {
          const side = job.config.kind === "autoBuy" ? "buy" : job.config.kind === "autoSell" ? "sell" : ((job.config.counterTrading ? job.actions + 1 : job.actions) % 2 === 0 ? "buy" : "sell");
          const solDelta = side === "buy" ? -BigInt(Math.round(job.config.amountSol * 1_000_000_000)) : 1_000_000n;
          const outcome = recordTradeOutcome({
            jobId: job.id, wallet: job.config.walletAddress ?? "engine", mint: job.config.mint, kind: job.config.kind, side,
            solDeltaLamports: solDelta.toString(), tokenDelta: side === "buy" ? "1" : "-1", bundleId: "simulated", timestamp: now,
          });
          void recordPnlMirror(outcome.wallet, outcome.mint, { ...outcome }).catch(() => false);
        }
        job.lastError = null;
      } else {
        try {
          job.lastBundleId = await executeAutomation(job);
          job.lastError = null;
        } catch (error) {
          job.errors++;
          job.lastError = error instanceof Error ? error.message : String(error);
          job.nextActionAt = now + job.config.intervalSeconds * 1_000;
          if (job.errors >= 3) job.status = "failed";
          saveAutomation(job);
          continue;
        }
      }
      job.errors = 0;
      job.actions++;
      job.lastActionAt = now;
      job.nextActionAt = now + job.config.intervalSeconds * 1_000;
      if (job.actions >= job.config.maxActions) job.status = "complete";
      saveAutomation(job);
    }
  } finally {
    running = false;
  }
}
