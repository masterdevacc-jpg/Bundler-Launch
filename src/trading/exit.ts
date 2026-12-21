import { PublicKey } from "@solana/web3.js";
import { parseAutomationConfig, type AutomationConfig } from "../automation/policy.ts";

export type ExitRequest = {
  mint: string;
  percent: number;
  walletAddress?: string;
  mode?: "staggered" | "nuke";
};

export function exitConfigs(addresses: string[], request: ExitRequest, random: () => number = Math.random): AutomationConfig[] {
  new PublicKey(request.mint);
  if (!Number.isFinite(request.percent) || request.percent <= 0 || request.percent > 100) throw new Error("Exit percent must be between 1 and 100.");
  const selected = request.walletAddress ? addresses.filter((address) => address === request.walletAddress) : addresses;
  if (selected.length === 0) throw new Error("No matching engine wallets are available for this exit.");
  const mode = request.mode ?? "staggered";
  return selected.map((walletAddress) => {
    const startDelaySeconds = mode === "nuke" ? 0 : 60 + Math.floor(random() * 181);
    return parseAutomationConfig({
      kind: "autoSell",
      mint: request.mint,
      sellPercent: request.percent,
      walletAddress,
      maxActions: 1,
      intervalSeconds: 60,
      startDelaySeconds,
    });
  });
}
