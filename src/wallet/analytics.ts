import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { connection } from "../rpc/connection.ts";
import { walletAutomationPerformance, type WalletAutomationPerformance } from "../automation/analytics.ts";
import type { AutomationJob } from "../automation/policy.ts";
import { listTradeOutcomes, tradeOutcomeSummary } from "../pnl/store.ts";

export type WalletPortfolio = {
  address: string;
  solLamports: string;
  holdings: { mint: string; amount: string }[];
  performance: WalletAutomationPerformance;
  pnl: ReturnType<typeof tradeOutcomeSummary>;
  source: string;
};

export async function readWalletPortfolio(address: string, jobs: AutomationJob[]): Promise<WalletPortfolio> {
  const owner = new PublicKey(address);
  const performance = walletAutomationPerformance(jobs, address);
  const pnl = tradeOutcomeSummary(listTradeOutcomes().filter((outcome) => outcome.wallet === address));
  if (process.env.WEB_SIMULATION === "1") return { address, solLamports: "0", holdings: [], performance, pnl, source: "simulation" };
  const [lamports, tokenAccounts] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    connection.getTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }, "confirmed"),
  ]);
  const holdings = tokenAccounts.value.map(({ account }) => {
    const data = account.data;
    if (data.length < 72) return null;
    const amount = data.readBigUInt64LE(64);
    if (amount <= 0n) return null;
    return { mint: new PublicKey(data.subarray(0, 32)).toBase58(), amount: amount.toString() };
  }).filter((holding): holding is { mint: string; amount: string } => holding !== null);
  return { address, solLamports: lamports.toString(), holdings, performance, pnl, source: "solana-rpc" };
}
