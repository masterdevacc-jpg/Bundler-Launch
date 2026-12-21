import { PublicKey } from "@solana/web3.js";

export const AUTOMATION_KINDS = ["autoBuy", "autoSell", "volume", "sniperGuard"] as const;
export type AutomationKind = (typeof AUTOMATION_KINDS)[number];

export type AutomationConfig = {
  kind: AutomationKind;
  mint: string;
  amountSol: number;
  sellPercent: number;
  intervalSeconds: number;
  maxActions: number;
  startDelaySeconds: number;
  endAfterMinutes: number;
  slippageBps: number;
  minMarketCap: number | null;
  maxMarketCap: number | null;
  counterTrading: boolean;
  walletAddress: string | null;
  whitelist: string[];
};

export type AutomationJob = {
  id: string;
  status: "active" | "paused" | "complete" | "failed" | "cancelled";
  config: AutomationConfig;
  createdAt: number;
  nextActionAt: number;
  expiresAt: number;
  actions: number;
  errors: number;
  lastError: string | null;
  lastBundleId: string | null;
  lastActionAt?: number;
};

function finiteNumber(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error("Automation numbers must be valid.");
  return parsed;
}

function optionalNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = finiteNumber(value, 0);
  if (parsed < 0) throw new Error("Market-cap limits must be positive.");
  return parsed;
}

export function parseAutomationConfig(value: unknown): AutomationConfig {
  if (!value || typeof value !== "object") throw new Error("Choose the automation settings and try again.");
  const body = value as Record<string, unknown>;
  const kind = body.kind as AutomationKind;
  if (!AUTOMATION_KINDS.includes(kind)) throw new Error("Choose a supported automation type.");
  const mint = typeof body.mint === "string" ? body.mint.trim() : "";
  try { new PublicKey(mint); } catch { throw new Error("Enter a valid token address."); }
  const amountSol = finiteNumber(body.amountSol, kind === "autoSell" || kind === "sniperGuard" ? 0 : 0.01);
  const sellPercent = finiteNumber(body.sellPercent, kind === "volume" ? 25 : 100);
  const intervalSeconds = finiteNumber(body.intervalSeconds, kind === "sniperGuard" ? 60 : 300);
  const maxActions = finiteNumber(body.maxActions, kind === "sniperGuard" ? 100 : 1);
  const startDelaySeconds = finiteNumber(body.startDelaySeconds, 0);
  const endAfterMinutes = finiteNumber(body.endAfterMinutes, 1_440);
  const slippageBps = finiteNumber(body.slippageBps, 100);
  const minMarketCap = optionalNumber(body.minMarketCap);
  const maxMarketCap = optionalNumber(body.maxMarketCap);
  const walletAddress = typeof body.walletAddress === "string" && body.walletAddress.trim() ? body.walletAddress.trim() : null;
  const whitelist = Array.isArray(body.whitelist) ? body.whitelist.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean) : [];
  if ((kind === "autoBuy" || kind === "volume") && (amountSol <= 0 || amountSol > 1_000)) throw new Error("Buy amount must be between 0 and 1,000 SOL.");
  if ((kind === "autoSell" || kind === "volume") && (sellPercent <= 0 || sellPercent > 100)) throw new Error("Sell percent must be between 1 and 100.");
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 60 || intervalSeconds > 86_400) throw new Error("Automation intervals must be between 60 seconds and one day.");
  if (!Number.isInteger(maxActions) || maxActions < 1 || maxActions > 1_000) throw new Error("Repeat count must be between 1 and 1,000.");
  if (!Number.isInteger(startDelaySeconds) || startDelaySeconds < 0 || startDelaySeconds > 604_800) throw new Error("Start delay must be between zero and seven days.");
  if (!Number.isInteger(endAfterMinutes) || endAfterMinutes < 1 || endAfterMinutes > 43_200) throw new Error("End time must be between one minute and thirty days.");
  if (!Number.isInteger(slippageBps) || slippageBps < 10 || slippageBps > 5_000) throw new Error("Slippage must be between 0.1% and 50%.");
  if (minMarketCap !== null && maxMarketCap !== null && minMarketCap > maxMarketCap) throw new Error("Minimum market cap must not exceed maximum market cap.");
  if (walletAddress) { try { new PublicKey(walletAddress); } catch { throw new Error("Wallet selection is invalid."); } }
  for (const address of whitelist) { try { new PublicKey(address); } catch { throw new Error("Wallet whitelist is invalid."); } }
  return { kind, mint, amountSol, sellPercent, intervalSeconds, maxActions, startDelaySeconds, endAfterMinutes, slippageBps, minMarketCap, maxMarketCap, counterTrading: body.counterTrading === true, walletAddress, whitelist };
}

export function newAutomationJob(id: string, config: AutomationConfig, now = Date.now()): AutomationJob {
  return {
    id,
    status: "active",
    config,
    createdAt: now,
    nextActionAt: now + config.startDelaySeconds * 1_000,
    expiresAt: now + config.endAfterMinutes * 60_000,
    actions: 0,
    errors: 0,
    lastError: null,
    lastBundleId: null,
  };
}
