import "dotenv/config";
import { PublicKey } from "@solana/web3.js";

export type MarketHistoryPoint = { timestamp: number; priceUsd: number };
export type HolderSnapshot = { address: string; percentage: number | null };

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

export async function readMarketHistory(mint: string): Promise<MarketHistoryPoint[]> {
  new PublicKey(mint);
  if (process.env.WEB_SIMULATION === "1") {
    return Array.from({ length: 12 }, (_, index) => ({ timestamp: index * 60_000, priceUsd: 0.001 + Math.sin(index / 2) * 0.0001 }));
  }
  const apiKey = process.env.SOLANA_TRACKER_API_KEY;
  if (!apiKey) throw new Error("Market history requires SOLANA_TRACKER_API_KEY.");
  const response = await fetch(`https://data.solanatracker.io/tokens/${encodeURIComponent(mint)}/price/history`, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Market history returned HTTP ${response.status}.`);
  const data = await response.json() as unknown;
  const root = record(data);
  const rows = Array.isArray(data) ? data : [root.history, root.prices, root.data].find(Array.isArray) ?? [];
  return rows.map((row) => {
    const point = record(row);
    const timestamp = numeric(point.timestamp ?? point.time ?? point.ts);
    const priceUsd = numeric(point.priceUsd ?? point.price ?? point.close ?? point.value);
    return timestamp !== null && priceUsd !== null ? { timestamp, priceUsd } : null;
  }).filter((point): point is MarketHistoryPoint => point !== null);
}

export async function readHolderSnapshots(mint: string): Promise<HolderSnapshot[]> {
  new PublicKey(mint);
  if (process.env.WEB_SIMULATION === "1") return [{ address: "Simulated holder A", percentage: 8 }, { address: "Simulated holder B", percentage: 5 }];
  const apiKey = process.env.DEFADE_API_KEY;
  if (!apiKey) throw new Error("Holder data requires DEFADE_API_KEY.");
  const response = await fetch(`https://api.defade.org/v1/holders/${encodeURIComponent(mint)}`, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Holder data returned HTTP ${response.status}.`);
  const data = record(await response.json());
  const rows = [data.holders, data.topHolders, data.data].find(Array.isArray) ?? [];
  return rows.map((row) => {
    const holder = record(row);
    const address = holder.address ?? holder.owner ?? holder.wallet;
    return typeof address === "string" ? { address, percentage: numeric(holder.percentage ?? holder.pct ?? holder.share) } : null;
  }).filter((holder): holder is HolderSnapshot => holder !== null);
}
