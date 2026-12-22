import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { listTradeOutcomes, recordTradeOutcome, tradeOutcomeSummary } from "./store.ts";

test("realized PnL persists SOL and token deltas", (t) => {
  const previous = process.env.PNL_STATE;
  process.env.PNL_STATE = join(mkdtempSync(join(tmpdir(), "bundler-pnl-")), "outcomes.json");
  t.after(() => {
    if (previous === undefined) delete process.env.PNL_STATE;
    else process.env.PNL_STATE = previous;
  });
  const base = { jobId: "job", wallet: "wallet", mint: "mint", bundleId: "bundle" };
  recordTradeOutcome({ ...base, kind: "autoBuy", side: "buy", solDeltaLamports: "-1000", tokenDelta: "50" });
  recordTradeOutcome({ ...base, kind: "autoSell", side: "sell", solDeltaLamports: "1400", tokenDelta: "-50" });
  const outcomes = listTradeOutcomes();
  assert.equal(outcomes.length, 2);
  const summary = tradeOutcomeSummary(outcomes);
  assert.equal(summary.realizedPnlLamports, "400");
  assert.equal(summary.spentLamports, "1000");
  assert.equal(summary.proceedsLamports, "1400");
  assert.equal(summary.boughtTokens, "50");
  assert.equal(summary.soldTokens, "50");
  assert.equal(summary.trades, 2);
});
