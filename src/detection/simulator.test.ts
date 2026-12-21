import assert from "node:assert/strict";
import test from "node:test";
import type { DetectorReading } from "../detector.ts";
import { scoreDetection } from "./simulator.ts";

function reading(overrides: Partial<DetectorReading> = {}): DetectorReading {
  return {
    bundlerPct: 0,
    snipersPct: 0,
    insidersPct: 0,
    topHolderPct: 0,
    freshPct: 0,
    devPct: 0,
    rugScore: 0,
    rotationPct: 0,
    launchTool: null,
    source: "test",
    note: "test",
    ...overrides,
  };
}

test("known-clean launch scores zero", () => {
  const result = scoreDetection(reading());
  assert.equal(result.scorePct, 0);
  assert.equal(result.status, "clean");
  assert.deepEqual(result.reasons, []);
});

test("simulator reports the real scanner percentage and named risks", () => {
  const result = scoreDetection(reading({ bundlerPct: 15, snipersPct: 5.69, topHolderPct: 15 }));
  assert.equal(result.scorePct, 15);
  assert.equal(result.status, "review");
  assert.ok(result.reasons.includes("Bundled holdings detected"));
  assert.ok(result.reasons.includes("Sniper holdings detected"));
  const launchTool = scoreDetection(reading({ launchTool: "bundler" }));
  assert.equal(launchTool.scorePct, 100);
});

test("simulator fails closed on incomplete readings", () => {
  assert.throws(() => scoreDetection(reading({ bundlerPct: null })), /fail closed/);
});
