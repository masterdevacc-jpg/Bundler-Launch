import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { connection } from "./rpc/connection.ts";
import { loadFleet } from "./funding/fleet.ts";
import { launchWallets } from "./funding/targets.ts";
import { buildSellIx } from "./launchpads/pumpfun/sell.ts";
import { buildBuyIx } from "./launchpads/pumpfun/buy.ts";
import { buildTipIx, buildTx, sign } from "./bundle/tx.ts";
import { tipAccountQueue } from "./bundle/tip.ts";
import { submitBundle, waitForBundle } from "./bundle/submit.ts";
import { readFeeRecipient } from "./bundle/assemble.ts";
import { assertDetectorReadable, DetectorReading, readDetector } from "./detector.ts";
import { fetchTipFloorLamports } from "./bundle/tipfloor.ts";
import { resolveMigrationConfig, ResolvedMigrationConfig } from "./migration/policy.ts";
import { ensurePendingBuyTiming, remainingPendingBuyBlocks } from "./migration/recovery.ts";

const STATE_PATH = process.env.MIGRATION_STATE?.trim() || "state/migration.json";
const MAX_BUNDLES = 20;
const LEG_RESERVE_LAMPORTS = 20_000n;
const MIN_SELL_BPS = 1_000;
const MAX_SELL_BPS = 3_500;

type MigState = {
  mint: string;
  bundleIndex: number;
  soldTokens: string;
  boughtTokens: string;
  drainedWallets: string[];
  usedReplacements: string[];
  pendingBuyAmount: string | null;
  pendingBuySlot: number | null;
  pendingBuyDelayBlocks: number | null;
  launchWindowBundlerPct: number | null;
  finalBundlerPct: number | null;
  netSupplyDriftPct: number | null;
  haltReason: string | null;
};

type LaunchConfig = {
  migrationMode?: "hold" | "staggered";
  minDelayBlocks?: number;
  maxDelayBlocks?: number;
  bundlerGreenPct?: number;
};

function blankState(mint: PublicKey): MigState {
  return {
    mint: mint.toBase58(), bundleIndex: 0, soldTokens: "0", boughtTokens: "0",
    drainedWallets: [], usedReplacements: [], pendingBuyAmount: null, pendingBuySlot: null, pendingBuyDelayBlocks: null,
    launchWindowBundlerPct: null, finalBundlerPct: null, netSupplyDriftPct: null, haltReason: null,
  };
}

function loadState(path: string): MigState | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as MigState;
}

function saveState(state: MigState, path = STATE_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2));
}

async function held(owner: PublicKey, mint: PublicKey): Promise<bigint> {
  try {
    const account = getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID);
    return BigInt((await connection.getTokenAccountBalance(account)).value.amount);
  } catch {
    return 0n;
  }
}

function randomBps(): bigint {
  return BigInt(MIN_SELL_BPS + Math.floor(Math.random() * (MAX_SELL_BPS - MIN_SELL_BPS + 1)));
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function tradeTransaction(
  side: "sell" | "buy",
  wallet: Keypair,
  mint: PublicKey,
  creator: PublicKey,
  feeRecipient: PublicKey,
  tokens: bigint,
  maxSol = 0n,
): Promise<VersionedTransaction> {
  const instruction = side === "sell"
    ? buildSellIx({ mint, seller: wallet.publicKey, creator, feeRecipient, tokenAmount: tokens, minSolOutput: 0n })
    : buildBuyIx({ mint, buyer: wallet.publicKey, creator, feeRecipient, tokenAmount: tokens, maxSolCost: maxSol });
  return sign(await buildTx(connection, wallet.publicKey, [instruction]), [wallet]);
}

function detectorHalt(reading: DetectorReading, greenPct: number): string | null {
  if (reading.launchTool) return `launch-tool fingerprint detected: ${reading.launchTool}`;
  if ((reading.rotationPct ?? 0) > 0) return `same-block rotation detected: ${reading.rotationPct}%`;
  if ((reading.insidersPct ?? 0) > 0) return `insiders non-zero: ${reading.insidersPct}%`;
  if (reading.bundlerPct !== null && reading.topHolderPct !== null && reading.bundlerPct <= greenPct && reading.topHolderPct <= 15) {
    return `detector green (bundler ${reading.bundlerPct}% <= ${greenPct}%, top10 ${reading.topHolderPct}% <= 15%)`;
  }
  return null;
}

async function readAndCheck(mint: PublicKey, state: MigState, greenPct: number): Promise<string | null> {
  const reading = await readDetector(mint.toBase58());
  assertDetectorReadable(reading);
  state.launchWindowBundlerPct = state.launchWindowBundlerPct ?? reading.bundlerPct;
  state.finalBundlerPct = reading.bundlerPct;
  saveState(state);
  return detectorHalt(reading, greenPct);
}

async function waitBlocks(blocks: number): Promise<void> {
  if (blocks <= 0) return;
  const start = await connection.getSlot("confirmed");
  let polls = 0;
  const limit = Math.max(600, blocks * 4);
  while ((await connection.getSlot("confirmed")) - start < blocks) {
    if (++polls > limit) throw new Error(`slot wait timed out after ${blocks} blocks`);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

async function submitTrade(
  side: "sell" | "buy",
  wallet: Keypair,
  dev: Keypair,
  mint: PublicKey,
  creator: PublicKey,
  feeRecipient: PublicKey,
  tokens: bigint,
  maxSol = 0n,
): Promise<boolean> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const trade = await tradeTransaction(side, wallet, mint, creator, feeRecipient, tokens, maxSol);
      const tipLamports = Number(await fetchTipFloorLamports(95));
      const tip = sign(
        await buildTx(connection, creator, [buildTipIx(creator, new PublicKey(tipAccountQueue()[0]), tipLamports)]),
        [dev],
      );
      const { bundleId, endpoint } = await submitBundle([trade, tip]);
      const landed = await waitForBundle(bundleId);
      console.log(`${side}: attempt ${attempt} ${landed ? "landed" : "did not land"} (${endpoint})`);
      if (landed) return true;
    } catch (error) {
      console.log(`${side}: attempt ${attempt} failed: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
    }
  }
  return false;
}

function updateDrift(state: MigState): void {
  const sold = BigInt(state.soldTokens);
  const bought = BigInt(state.boughtTokens);
  state.netSupplyDriftPct = sold > 0n ? Number(((sold - bought) * 10_000n) / sold) / 100 : 0;
}

async function main(): Promise<void> {
  const mintArg = process.argv[2];
  if (!mintArg) throw new Error("usage: npm run migrate -- <mint>");
  const mint = new PublicKey(mintArg);
  const cfg = JSON.parse(readFileSync("config/launch.json", "utf8")) as LaunchConfig;
  const migration = resolveMigrationConfig({
    mode: cfg.migrationMode,
    minDelayBlocks: cfg.minDelayBlocks,
    maxDelayBlocks: cfg.maxDelayBlocks,
  });
  const greenPct = cfg.bundlerGreenPct ?? 5;

  const launch = launchWallets();
  const dev = launch[0];
  const creator = dev.publicKey;
  const prior = loadState(STATE_PATH);
  const state: MigState = prior && prior.mint === mint.toBase58()
    ? { ...blankState(mint), ...prior, usedReplacements: prior.usedReplacements ?? [], pendingBuyAmount: prior.pendingBuyAmount ?? null, pendingBuySlot: prior.pendingBuySlot ?? null, pendingBuyDelayBlocks: prior.pendingBuyDelayBlocks ?? null }
    : blankState(mint);
  saveState(state);

  if (migration.mode === "hold") {
    for (const wallet of launch) console.log(`hold: ${wallet.publicKey.toBase58()} has ${await held(wallet.publicKey, mint)} tokens`);
    state.haltReason = "hold mode: no migration requested";
    saveState(state);
    console.log(state.haltReason);
    return;
  }

  const fleet = loadFleet();
  if (fleet.length === 0) throw new Error("no replacement fleet — build it first");
  const feeRecipient = await readFeeRecipient(connection);

  const initialHalt = await readAndCheck(mint, state, greenPct);
  if (initialHalt) {
    state.haltReason = initialHalt;
    saveState(state);
    console.log(initialHalt);
    return;
  }

  for (; state.bundleIndex < MAX_BUNDLES;) {
    if (state.pendingBuyAmount === null) {
      const sources: { wallet: Keypair; amount: bigint }[] = [];
      for (const wallet of shuffled(launch)) {
        const amount = await held(wallet.publicKey, mint);
        if (amount > 0n) sources.push({ wallet, amount });
      }
      if (sources.length === 0) {
        state.haltReason = "no launch supply remaining";
        saveState(state);
        break;
      }

      const source = sources[0];
      let sellAmount = (source.amount * randomBps()) / 10_000n;
      if (sellAmount <= 0n) sellAmount = source.amount;
      const sold = await submitTrade("sell", source.wallet, dev, mint, creator, feeRecipient, sellAmount);
      if (!sold) {
        state.haltReason = "source sell failed after 3 attempts";
        saveState(state);
        break;
      }

      state.soldTokens = (BigInt(state.soldTokens) + sellAmount).toString();
      state.pendingBuyAmount = sellAmount.toString();
      if ((await held(source.wallet.publicKey, mint)) === 0n) {
        const address = source.wallet.publicKey.toBase58();
        if (!state.drainedWallets.includes(address)) state.drainedWallets.push(address);
      }
      updateDrift(state);
      saveState(state);

      const afterSell = await readAndCheck(mint, state, greenPct);
      if (afterSell) {
        state.haltReason = afterSell;
        saveState(state);
        break;
      }

      const timing = ensurePendingBuyTiming(state, migration, await connection.getSlot("confirmed"));
      state.pendingBuySlot = timing.slot;
      state.pendingBuyDelayBlocks = timing.delayBlocks;
      saveState(state);
      console.log(`waiting ${timing.delayBlocks} blocks before replacement buy`);
      await waitBlocks(timing.delayBlocks);
    }

    if (state.pendingBuyAmount !== null) {
      const currentSlot = await connection.getSlot("confirmed");
      const timing = ensurePendingBuyTiming(state, migration, currentSlot);
      state.pendingBuySlot = timing.slot;
      state.pendingBuyDelayBlocks = timing.delayBlocks;
      const remaining = remainingPendingBuyBlocks(state, currentSlot);
      if (remaining > 0) {
        saveState(state);
        console.log(`resuming replacement buy delay: ${remaining} blocks remaining`);
        await waitBlocks(remaining);
      }
    }

    const replacements = fleet.filter((wallet) => !state.usedReplacements.includes(wallet.publicKey.toBase58()));
    if (replacements.length === 0) {
      state.haltReason = "no unused replacements left";
      saveState(state);
      break;
    }
    const replacement = replacements[Math.floor(Math.random() * replacements.length)];
    const replacementBalance = BigInt(await connection.getBalance(replacement.publicKey));
    const maxSol = replacementBalance > LEG_RESERVE_LAMPORTS ? replacementBalance - LEG_RESERVE_LAMPORTS : 0n;
    if (maxSol <= 0n) {
      state.haltReason = "replacement has no SOL";
      saveState(state);
      break;
    }

    const buyAmount = BigInt(state.pendingBuyAmount ?? "0");
    const bought = await submitTrade("buy", replacement, dev, mint, creator, feeRecipient, buyAmount, maxSol);
    if (!bought) {
      state.haltReason = "replacement buy failed after 3 attempts; pending buy retained";
      saveState(state);
      break;
    }

    state.boughtTokens = (BigInt(state.boughtTokens) + buyAmount).toString();
    state.pendingBuyAmount = null;
    state.pendingBuySlot = null;
    state.pendingBuyDelayBlocks = null;
    state.usedReplacements.push(replacement.publicKey.toBase58());
    state.bundleIndex++;
    updateDrift(state);
    saveState(state);

    const afterBuy = await readAndCheck(mint, state, greenPct);
    if (afterBuy) {
      state.haltReason = afterBuy;
      saveState(state);
      break;
    }
    if ((state.netSupplyDriftPct ?? 0) > 1) {
      state.haltReason = "net supply drift over 1%";
      saveState(state);
      break;
    }
  }

  if (state.haltReason === null) state.haltReason = `reached MAX_BUNDLES (${MAX_BUNDLES})`;
  updateDrift(state);
  saveState(state);
  console.log(`\nmigration finished: bundles=${state.bundleIndex} sold=${state.soldTokens} bought=${state.boughtTokens} drift=${state.netSupplyDriftPct}%`);
  console.log(`pending buy: ${state.pendingBuyAmount ?? "none"}`);
  console.log(`halt reason: ${state.haltReason}`);
  console.log(`state: ${STATE_PATH}`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error("\nMigration failed:");
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
