import assert from "node:assert/strict";
import test from "node:test";
import { resolveMigrationConfig } from "./policy.ts";
import { ensurePendingBuyTiming, remainingPendingBuyBlocks } from "./recovery.ts";

const config = resolveMigrationConfig({ mode: "staggered" });

test("pending buy timing starts within 60–240 blocks and survives restarts", () => {
  const initial = ensurePendingBuyTiming({ pendingBuySlot: null, pendingBuyDelayBlocks: null }, config, 1_000);
  assert.ok(initial.delayBlocks >= 60 && initial.delayBlocks <= 240);
  const timing = { pendingBuySlot: initial.slot, pendingBuyDelayBlocks: initial.delayBlocks };
  const resumed = ensurePendingBuyTiming(timing, config, 1_050);
  assert.deepEqual(resumed, initial);
  assert.equal(remainingPendingBuyBlocks(timing, 1_050), initial.delayBlocks - 50);
  assert.equal(remainingPendingBuyBlocks(timing, initial.slot + initial.delayBlocks), 0);
});

test("legacy pending buys receive a fresh delay instead of executing immediately", () => {
  const resumed = ensurePendingBuyTiming({ pendingBuySlot: null, pendingBuyDelayBlocks: null }, config, 5_000);
  assert.ok(resumed.delayBlocks >= 60 && resumed.delayBlocks <= 240);
  assert.equal(resumed.slot, 5_000);
});
