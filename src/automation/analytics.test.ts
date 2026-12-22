import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import test from "node:test";
import { parseAutomationConfig, newAutomationJob } from "./policy.ts";
import { automationAnalytics, walletAutomationPerformance } from "./analytics.ts";

const mint = Keypair.generate().publicKey.toBase58();
const wallet = Keypair.generate().publicKey.toBase58();

test("analytics derives strategy, wallet, token, recent activity, and performance", () => {
  const buy = newAutomationJob("buy", parseAutomationConfig({ kind: "autoBuy", mint, walletAddress: wallet, maxActions: 2 }));
  buy.actions = 2;
  buy.lastActionAt = 20;
  const sell = newAutomationJob("sell", parseAutomationConfig({ kind: "autoSell", mint, sellPercent: 50 }));
  sell.actions = 1;
  sell.lastActionAt = 10;
  const summary = automationAnalytics([buy, sell], [{ id: "outcome", jobId: "buy", wallet, mint, kind: "autoBuy", side: "buy", solDeltaLamports: "-1000", tokenDelta: "1", bundleId: "bundle", timestamp: 20 }]);
  assert.equal(summary.totalActions, 3);
  assert.deepEqual(summary.byKind.autoBuy, { jobs: 1, actions: 2 });
  assert.equal(summary.byWallet[wallet], 2);
  assert.equal(summary.byMint[mint], 3);
  assert.equal(summary.realizedPnlLamports, "-1000");
  assert.equal(summary.byKindPnl.autoBuy, "-1000");
  assert.equal(summary.recent[0].id, "buy");
  const performance = walletAutomationPerformance([buy, sell], wallet);
  assert.equal(performance.jobs, 1);
  assert.equal(performance.buys, 2);
  assert.equal(performance.sells, 0);
  assert.equal(performance.recent.length, 1);
});
