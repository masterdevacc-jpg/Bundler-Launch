import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Keypair } from "@solana/web3.js";

export const DAY_MS = 86_400_000;
const MIN_ACTIONS = 3;
const MAX_ACTIONS = 10;
const MIN_DAYS = 3;
const MAX_DAYS = 3;

export type ActionType = "sol-transfer" | "dust" | "swap";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PERSONA_TOKEN_MINTS: Record<TraderPersona, string[]> = {
  "Organic Trader": [USDC_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"],
  "Memecoin Degen": ["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"],
  "DeFi Farmer": ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R"],
};
export type WarmAction = {
  id: string;
  type: ActionType;
  dueTs: number;
  amount: number;
  to?: string;
  direction?: "buy" | "sell";
  mint?: string;
  done: boolean;
  signature?: string;
};
export type WarmState = Record<string, WarmAction[]>;

function statePath(): string {
  return process.env.WARM_STATE?.trim() || "state/warm_queue.json";
}

export function loadWarmState(): WarmState {
  if (!existsSync(statePath())) return {};
  return JSON.parse(readFileSync(statePath(), "utf8")) as WarmState;
}

export function saveWarmState(state: WarmState): void {
  const path = statePath();
  const temporary = `${path}.${process.pid}.tmp`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(temporary, JSON.stringify(state, null, 2));
  renameSync(temporary, path);
}

export function walletWarmActions(address: string): WarmAction[] {
  return loadWarmState()[address] ?? [];
}

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function randomAddress(): string {
  return Keypair.generate().publicKey.toBase58();
}

/** 3-10 actions: the first batch is due now, the rest stay spread over a maximum three-day window. */
export type TraderPersona = "Organic Trader" | "Memecoin Degen" | "DeFi Farmer";

export function personaTokenMint(persona: TraderPersona, seed: string): string {
  const mints = PERSONA_TOKEN_MINTS[persona];
  const hash = Array.from(seed).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return mints[hash % mints.length];
}

export function planPersonaWallet(persona: TraderPersona, tokenSeed = ""): WarmAction[] {
  const actions = planWallet();
  const mint = personaTokenMint(persona, tokenSeed);
  const targetSwaps = persona === "Organic Trader" ? 1 : persona === "Memecoin Degen" ? 4 : 2;
  const existingSwaps = actions.filter((action) => action.type === "swap").length;
  for (const action of actions) if (action.type === "swap") {
    action.direction = "buy";
    action.mint = mint;
  }
  for (let index = existingSwaps; index < targetSwaps; index++) {
    const dueTs = Date.now() + Math.floor(Math.random() * 3 * DAY_MS);
    actions.push({
      id: `${dueTs}-swap-persona-${index}`,
      type: "swap",
      dueTs,
      amount: randInt(2_000_000, 8_000_000),
      direction: index % 2 === 0 ? "sell" : "buy",
      mint,
      done: false,
    });
  }
  // Holder-compatible personas finish with a token purchase rather than selling the full position.
  if (targetSwaps > 1) {
    const lastSwap = [...actions].reverse().find((action) => action.type === "swap");
    if (lastSwap) lastSwap.direction = "buy";
  }
  return actions;
}

export function planWallet(): WarmAction[] {
  const count = randInt(MIN_ACTIONS, MAX_ACTIONS);
  const firstBatch = Math.max(1, Math.ceil(count / 3));
  const span = randInt(MIN_DAYS, MAX_DAYS) * DAY_MS;
  const now = Date.now();
  const swapAt = randInt(0, count - 1);

  return Array.from({ length: count }, (_, i) => {
    const dueTs = i < firstBatch ? now : now + Math.floor(Math.random() * span);
    if (i === swapAt) {
      return { id: `${dueTs}-swap-${i}`, type: "swap", dueTs, amount: randInt(2_000_000, 8_000_000), done: false };
    }
    const dust = Math.random() < 0.5;
    return {
      id: `${dueTs}-${dust ? "dust" : "transfer"}-${i}`,
      type: dust ? "dust" : "sol-transfer",
      dueTs,
      amount: dust ? randInt(1_000, 50_000) : randInt(200_000, 2_000_000),
      to: randomAddress(),
      done: false,
    };
  });
}
