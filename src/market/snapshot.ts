import "dotenv/config";
import { PublicKey } from "@solana/web3.js";

export type MarketSnapshot = {
  mint: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  athUsd: number | null;
  holders: number | null;
  totalSupply: number | null;
  bondingCurvePct: number | null;
  source: string;
};

function numeric(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

export async function readMarketSnapshot(mint: string): Promise<MarketSnapshot> {
  new PublicKey(mint);
  if (process.env.WEB_SIMULATION === "1") {
    return { mint, priceUsd: 0.001, marketCapUsd: 100_000, liquidityUsd: 25_000, athUsd: 0.0012, holders: 10, totalSupply: 1_000_000_000, bondingCurvePct: 50, source: "simulation" };
  }
  const apiKey = process.env.SOLANA_TRACKER_API_KEY;
  if (!apiKey) throw new Error("Market data requires SOLANA_TRACKER_API_KEY.");
  const response = await fetch(`https://data.solanatracker.io/tokens/${encodeURIComponent(mint)}`, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Market data returned HTTP ${response.status}.`);
  const data = await response.json() as Record<string, unknown>;
  const token = record(data.token);
  const pool = record(Array.isArray(data.pools) ? data.pools[0] : data.pool);
  const poolPrice = record(pool.price);
  const poolLiquidity = record(pool.liquidity);
  const poolMarketCap = record(pool.marketCap);
  const curve = record(data.bondingCurve);
  return {
    mint,
    priceUsd: numeric(data.price ?? token.price ?? poolPrice.usd ?? pool.priceUsd),
    marketCapUsd: numeric(data.marketCap ?? data.market_cap ?? token.marketCap ?? token.market_cap ?? poolMarketCap.usd),
    liquidityUsd: numeric(data.liquidity ?? poolLiquidity.usd ?? pool.liquidityUsd),
    athUsd: numeric(data.ath ?? data.athUsd ?? token.ath ?? token.athUsd),
    holders: numeric(data.holders ?? token.holders),
    totalSupply: numeric(data.supply ?? token.supply),
    bondingCurvePct: numeric(data.bondingCurveProgress ?? curve.progress ?? curve.percentage),
    source: "solana-tracker",
  };
}
