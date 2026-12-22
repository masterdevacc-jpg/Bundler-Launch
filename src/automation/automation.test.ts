import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@solana/web3.js";
import test from "node:test";
import { parseAutomationConfig } from "./policy.ts";
import { createAutomation, getAutomation, listAutomations, mutateAutomation } from "./store.ts";
import { runDueAutomations } from "./engine.ts";

const mint = Keypair.generate().publicKey.toBase58();

function isolated(t: test.TestContext): void {
  const previousState = process.env.AUTOMATION_STATE;
  const previousSimulation = process.env.WEB_SIMULATION;
  const previousPnlState = process.env.PNL_STATE;
  const directory = mkdtempSync(join(tmpdir(), "bundler-automation-"));
  process.env.AUTOMATION_STATE = join(directory, "automations.json");
  process.env.PNL_STATE = join(directory, "pnl.json");
  process.env.WEB_SIMULATION = "1";
  t.after(() => {
    if (previousState === undefined) delete process.env.AUTOMATION_STATE;
    else process.env.AUTOMATION_STATE = previousState;
    if (previousSimulation === undefined) delete process.env.WEB_SIMULATION;
    else process.env.WEB_SIMULATION = previousSimulation;
    if (previousPnlState === undefined) delete process.env.PNL_STATE;
    else process.env.PNL_STATE = previousPnlState;
  });
}

test("automation validation applies safe presets and rejects unsafe controls", () => {
  const buy = parseAutomationConfig({ kind: "autoBuy", mint });
  assert.equal(buy.amountSol, 0.01);
  assert.equal(buy.intervalSeconds, 300);
  assert.equal(buy.maxActions, 1);
  assert.equal(buy.sellPercent, 100);
  assert.equal(buy.slippageBps, 100);
  assert.equal(buy.counterTrading, false);
  assert.throws(() => parseAutomationConfig({ kind: "autoBuy", mint, amountSol: -1 }), /Buy amount/);
  assert.throws(() => parseAutomationConfig({ kind: "autoSell", mint, sellPercent: 101 }), /Sell percent/);
  assert.throws(() => parseAutomationConfig({ kind: "volume", mint, intervalSeconds: 59 }), /intervals/);
  assert.throws(() => parseAutomationConfig({ kind: "volume", mint, maxActions: 0 }), /Repeat count/);
  assert.throws(() => parseAutomationConfig({ kind: "autoBuy", mint, minMarketCap: 20, maxMarketCap: 10 }), /Minimum market cap/);
  assert.throws(() => parseAutomationConfig({ kind: "autoBuy", mint, slippageBps: 5001 }), /Slippage/);
});

test("DCA jobs honor delayed starts, repeat limits, and persistent completion", async (t) => {
  isolated(t);
  const now = Date.now();
  const config = parseAutomationConfig({ kind: "autoBuy", mint, maxActions: 2, intervalSeconds: 60, startDelaySeconds: 60 });
  const job = createAutomation(config, now);
  await runDueAutomations(now + 59_000);
  assert.equal(getAutomation(job.id)?.actions, 0);
  await runDueAutomations(now + 60_000);
  assert.equal(getAutomation(job.id)?.actions, 1);
  assert.equal(getAutomation(job.id)?.status, "active");
  await runDueAutomations(now + 120_000);
  const finished = getAutomation(job.id);
  assert.equal(finished?.actions, 2);
  assert.equal(finished?.status, "complete");
  assert.equal(finished?.lastBundleId, "simulated");
  assert.equal(listAutomations().length, 1);
});

test("volume jobs alternate through persistent repeat state and honor controls", async (t) => {
  isolated(t);
  const now = Date.now();
  const config = parseAutomationConfig({ kind: "volume", mint, maxActions: 2, intervalSeconds: 60, counterTrading: true });
  const job = createAutomation(config, now);
  const paused = mutateAutomation(job.id, "pause", now);
  assert.equal(paused.status, "paused");
  await runDueAutomations(now);
  assert.equal(getAutomation(job.id)?.actions, 0);
  mutateAutomation(job.id, "resume", now);
  await runDueAutomations(now);
  assert.equal(getAutomation(job.id)?.actions, 1);
  mutateAutomation(job.id, "cancel", now);
  await runDueAutomations(now + 60_000);
  assert.equal(getAutomation(job.id)?.status, "cancelled");
  assert.equal(getAutomation(job.id)?.actions, 1);
});

test("expired jobs finish without executing", async (t) => {
  isolated(t);
  const now = Date.now();
  const job = createAutomation(parseAutomationConfig({ kind: "sniperGuard", mint, endAfterMinutes: 1 }), now);
  await runDueAutomations(now + 60_000);
  assert.equal(getAutomation(job.id)?.status, "complete");
  assert.equal(getAutomation(job.id)?.actions, 0);
});
