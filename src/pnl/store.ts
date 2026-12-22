import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export type TradeOutcome = {
  id: string;
  jobId: string;
  wallet: string;
  mint: string;
  kind: "autoBuy" | "autoSell" | "volume";
  side: "buy" | "sell";
  solDeltaLamports: string;
  tokenDelta: string;
  bundleId: string;
  timestamp: number;
};

function path(): string {
  return process.env.PNL_STATE?.trim() || "state/trade-outcomes.json";
}

export function listTradeOutcomes(): TradeOutcome[] {
  if (!existsSync(path())) return [];
  return JSON.parse(readFileSync(path(), "utf8")) as TradeOutcome[];
}

export function recordTradeOutcome(outcome: Omit<TradeOutcome, "id" | "timestamp"> & { timestamp?: number }): TradeOutcome {
  const outcomes = listTradeOutcomes();
  const saved: TradeOutcome = { ...outcome, id: randomUUID(), timestamp: outcome.timestamp ?? Date.now() };
  outcomes.push(saved);
  mkdirSync(dirname(path()), { recursive: true });
  writeFileSync(path(), JSON.stringify(outcomes, null, 2));
  return saved;
}

export function tradeOutcomeSummary(outcomes: TradeOutcome[]): {
  realizedPnlLamports: string;
  spentLamports: string;
  proceedsLamports: string;
  boughtTokens: string;
  soldTokens: string;
  trades: number;
} {
  let pnl = 0n, spent = 0n, proceeds = 0n, bought = 0n, sold = 0n;
  for (const outcome of outcomes) {
    const sol = BigInt(outcome.solDeltaLamports);
    const tokens = BigInt(outcome.tokenDelta);
    pnl += sol;
    if (sol < 0n) spent += -sol;
    else proceeds += sol;
    if (tokens > 0n) bought += tokens;
    else sold += -tokens;
  }
  return { realizedPnlLamports: pnl.toString(), spentLamports: spent.toString(), proceedsLamports: proceeds.toString(), boughtTokens: bought.toString(), soldTokens: sold.toString(), trades: outcomes.length };
}
