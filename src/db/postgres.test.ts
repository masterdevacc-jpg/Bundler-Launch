import assert from "node:assert/strict";
import test from "node:test";
import { postgresStatus, recordFundingEventMirror, recordLaunchMirror, recordPnlMirror, recordScoreMirror, recordWalletMirror } from "./postgres.ts";

test("PostgreSQL mirror uses local state until DATABASE_URL is connected", async () => {
  delete process.env.DATABASE_URL;
  assert.equal(postgresStatus().configured, false);
  assert.equal(await recordLaunchMirror({ id: "job", status: "queued", mint: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }), false);
  assert.equal(await recordWalletMirror({ address: "wallet" }), false);
  assert.equal(await recordFundingEventMirror({ source: "a", destination: "b" }), false);
  assert.equal(await recordScoreMirror("mint", { scorePct: 0 }), false);
  assert.equal(await recordPnlMirror("wallet", "mint", { pnl: 0 }), false);
});
