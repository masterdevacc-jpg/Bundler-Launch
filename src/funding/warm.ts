import "dotenv/config";
import { pathToFileURL } from "node:url";
import { Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { connection } from "../rpc/connection.ts";
import { launchWallets } from "./targets.ts";
import { DAY_MS, loadWarmState, planWallet, saveWarmState, USDC_MINT, walletWarmActions } from "./warmPlanning.ts";
import { loadFactoryKeypairs, loadFactoryWarmActions } from "./factory.ts";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const JUP_QUOTE = "https://lite-api.jup.ag/swap/v1/quote";
const JUP_SWAP = "https://lite-api.jup.ag/swap/v1/swap";

export type { WarmAction } from "./warmPlanning.ts";
export { planWallet, walletWarmActions } from "./warmPlanning.ts";

function statePath(): string {
  return process.env.WARM_STATE?.trim() || "state/warm_queue.json";
}

export function warmQueueStatus(): Record<string, unknown> {
  const state = loadWarmState();
  const wallets = Object.entries(state).map(([address, actions]) => ({
    address,
    planned: actions.length,
    completed: actions.filter((action) => action.done).length,
    nextDueTs: actions.filter((action) => !action.done).reduce((earliest, action) => Math.min(earliest, action.dueTs), Number.MAX_SAFE_INTEGER),
  }));
  const planned = wallets.reduce((sum, wallet) => sum + wallet.planned, 0);
  const completed = wallets.reduce((sum, wallet) => sum + wallet.completed, 0);
  return {
    wallets,
    planned,
    completed,
    active: planned > completed,
    message: planned === 0 ? "No warm-up activity has been planned yet." : `${completed} of ${planned} warm-up actions completed.`,
  };
}

function randomAddress(): string {
  return Keypair.generate().publicKey.toBase58();
}

export function agedWalletInventory(now = Date.now()): { address: string; ageDays: number; completedActions: number }[] {
  const state = loadWarmState();
  return Object.entries(state).flatMap(([address, actions]) => {
    const completed = actions.filter((action) => action.done && action.signature);
    const firstAction = completed.reduce((earliest, action) => Math.min(earliest, action.dueTs), Number.MAX_SAFE_INTEGER);
    if (completed.length < 3 || firstAction > now - 4 * DAY_MS) return [];
    return [{ address, ageDays: Math.floor((now - firstAction) / DAY_MS), completedActions: completed.length }];
  });
}

async function transfer(wallet: Keypair, to: PublicKey, lamports: number): Promise<string> {
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: to, lamports }));
  return sendAndConfirmTransaction(connection, tx, [wallet], { commitment: "confirmed" });
}

async function jupiterSwap(wallet: Keypair, lamports: number, direction: "buy" | "sell" = "buy", mint = USDC_MINT): Promise<string> {
  let amount = lamports;
  if (direction === "sell") {
    const tokenAccount = getAssociatedTokenAddressSync(new PublicKey(mint), wallet.publicKey);
    const balance = BigInt((await connection.getTokenAccountBalance(tokenAccount, "confirmed")).value.amount);
    amount = Number(balance * BigInt(lamports) / 8_000_000n);
    if (amount <= 0) throw new Error("No retained token balance is available for this sale.");
  }
  const inputMint = direction === "sell" ? mint : SOL_MINT;
  const outputMint = direction === "sell" ? SOL_MINT : mint;
  const quoteRes = await fetch(`${JUP_QUOTE}?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=100&restrictIntermediateTokens=true`);
  if (!quoteRes.ok) throw new Error(`Jupiter quote failed (HTTP ${quoteRes.status})`);
  const quote = await quoteRes.json();
  const swapRes = await fetch(JUP_SWAP, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: wallet.publicKey.toBase58(), wrapAndUnwrapSol: true }),
  });
  if (!swapRes.ok) throw new Error(`Jupiter swap failed (HTTP ${swapRes.status})`);
  const { swapTransaction } = (await swapRes.json()) as { swapTransaction: string };
  const tx = VersionedTransaction.deserialize(Buffer.from(swapTransaction, "base64"));
  tx.sign([wallet]);
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
  await connection.confirmTransaction(signature, "confirmed");
  return signature;
}

export async function main(): Promise<void> {
  let launch: Keypair[] = [];
  try { launch = launchWallets(); } catch { launch = []; }
  const wallets = [...launch, ...loadFactoryKeypairs()];
  const factoryActions = loadFactoryWarmActions();
  const state = loadWarmState();
  for (const [address, actions] of Object.entries(factoryActions)) {
    if (!state[address] && actions.length > 0) state[address] = actions;
  }
  const now = Date.now();

  for (const wallet of wallets) {
    const address = wallet.publicKey.toBase58();
    const existingActions = state[address];
    if (existingActions && !existingActions.some((action) => !action.done && action.dueTs <= now)) continue;
    let balance = 0;
    try {
      balance = await connection.getBalance(wallet.publicKey, "confirmed");
    } catch {
      continue;
    }
    if (balance < 5_000) continue;
    if (!state[address]) {
      state[address] = planWallet();
      console.log(`planned ${state[address].length} warm-up action(s) for ${address}`);
    }

    for (const action of state[address]) {
      if (action.done || action.dueTs > now) continue;
      const rentMinimum = action.type === "swap" ? 0 : await connection.getMinimumBalanceForRentExemption(0);
      const transferAmount = action.type === "dust" || action.amount < rentMinimum
        ? action.amount + rentMinimum
        : action.amount;
      const requiredSol = action.type === "swap" && action.direction === "sell" ? 0 : transferAmount;
      if (balance < requiredSol + 5_000) continue;
      try {
        if (action.type === "swap") {
          action.signature = await jupiterSwap(wallet, action.amount, action.direction, action.mint);
        } else {
          action.signature = await transfer(wallet, new PublicKey(action.to ?? randomAddress()), transferAmount);
        }
        action.done = true;
        balance = Math.max(0, balance - requiredSol - 5_000);
        console.log(`  ${address}  ${action.type}  ok  ${action.signature}`);
      } catch (err) {
        console.log(`  ${address}  ${action.type}  failed: ${err instanceof Error ? err.message : err}`);
      }
      saveWarmState(state);
    }
  }

  saveWarmState(state);
  console.log(`\nWarm-up queue processed (resumable; state in ${statePath()}).`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("\nWarm-up failed:");
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
