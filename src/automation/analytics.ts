import { AUTOMATION_KINDS, type AutomationJob, type AutomationKind } from "./policy.ts";
import { tradeOutcomeSummary, type TradeOutcome } from "../pnl/store.ts";

export type AutomationAnalyticsSummary = {
  byKind: Record<AutomationKind, { jobs: number; actions: number }>;
  byWallet: Record<string, number>;
  byMint: Record<string, number>;
  totalActions: number;
  realizedPnlLamports: string;
  byKindPnl: Record<string, string>;
  byWalletPnl: Record<string, string>;
  byMintPnl: Record<string, string>;
  recent: Record<string, unknown>[];
};

export type WalletAutomationPerformance = {
  jobs: number;
  actions: number;
  buys: number;
  sells: number;
  volume: number;
  recent: Record<string, unknown>[];
};

export function automationAnalytics(jobs: AutomationJob[], outcomes: TradeOutcome[] = []): AutomationAnalyticsSummary {
  const byKind = Object.fromEntries(AUTOMATION_KINDS.map((kind) => {
    const matching = jobs.filter((job) => job.config.kind === kind);
    return [kind, { jobs: matching.length, actions: matching.reduce((sum, job) => sum + job.actions, 0) }];
  })) as AutomationAnalyticsSummary["byKind"];
  const aggregate = (key: (job: AutomationJob) => string): Record<string, number> => jobs.reduce<Record<string, number>>((result, job) => {
    const group = key(job);
    result[group] = (result[group] ?? 0) + job.actions;
    return result;
  }, {});
  const pnlBy = (key: (outcome: TradeOutcome) => string): Record<string, string> => {
    const groups = new Set(outcomes.map(key));
    return Object.fromEntries([...groups].map((group) => [group, tradeOutcomeSummary(outcomes.filter((outcome) => key(outcome) === group)).realizedPnlLamports]));
  };
  return {
    byKind,
    realizedPnlLamports: tradeOutcomeSummary(outcomes).realizedPnlLamports,
    byKindPnl: pnlBy((outcome) => outcome.kind),
    byWalletPnl: pnlBy((outcome) => outcome.wallet),
    byMintPnl: pnlBy((outcome) => outcome.mint),
    byWallet: aggregate((job) => job.config.walletAddress ?? "automatic"),
    byMint: aggregate((job) => job.config.mint),
    totalActions: jobs.reduce((sum, job) => sum + job.actions, 0),
    recent: [...jobs]
      .sort((a, b) => (b.lastActionAt ?? b.createdAt) - (a.lastActionAt ?? a.createdAt))
      .slice(0, 20)
      .map((job) => ({ id: job.id, kind: job.config.kind, mint: job.config.mint, walletAddress: job.config.walletAddress, actions: job.actions, status: job.status, lastActionAt: job.lastActionAt ?? null })),
  };
}

export function walletAutomationPerformance(jobs: AutomationJob[], address: string): WalletAutomationPerformance {
  const matching = jobs.filter((job) => job.config.walletAddress === address);
  return {
    jobs: matching.length,
    actions: matching.reduce((sum, job) => sum + job.actions, 0),
    buys: matching.filter((job) => job.config.kind === "autoBuy").reduce((sum, job) => sum + job.actions, 0),
    sells: matching.filter((job) => job.config.kind === "autoSell").reduce((sum, job) => sum + job.actions, 0),
    volume: matching.filter((job) => job.config.kind === "volume").reduce((sum, job) => sum + job.actions, 0),
    recent: matching.filter((job) => job.lastActionAt !== undefined).map((job) => ({ kind: job.config.kind, mint: job.config.mint, actions: job.actions, lastActionAt: job.lastActionAt })),
  };
}
