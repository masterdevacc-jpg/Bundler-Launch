import assert from "node:assert/strict";
import test from "node:test";
import { migrationFailure, nextDelayBlocks, resolveMigrationConfig } from "./policy.ts";

const safeReading = {
  bundlerPct: 5,
  snipersPct: 1,
  insidersPct: 0,
  topHolderPct: 15,
  rotationPct: 0,
  launchTool: null,
  note: "test reading",
};

test("migration defaults to hold with no delay", () => {
  const config = resolveMigrationConfig({});
  assert.deepEqual(config, { mode: "hold", minDelayBlocks: 60, maxDelayBlocks: 240 });
  assert.equal(nextDelayBlocks(config), 0);
});

test("same-block rotation and direct transfers are disabled", () => {
  for (const mode of ["sameBlock", "transfer"]) {
    assert.throws(() => resolveMigrationConfig({ mode }), /disabled because it creates rotation or insider-distribution fingerprints/);
  }
});

test("unsupported migration modes and invalid delay ranges are rejected", () => {
  assert.throws(() => resolveMigrationConfig({ mode: "unknown" }), /Unsupported migration mode/);
  assert.throws(() => resolveMigrationConfig({ mode: "staggered", minDelayBlocks: 59 }), /at least 60/);
  assert.throws(() => resolveMigrationConfig({ mode: "staggered", minDelayBlocks: 60.5 }), /at least 60/);
  assert.throws(() => resolveMigrationConfig({ mode: "staggered", minDelayBlocks: 100, maxDelayBlocks: 99 }), /between minDelayBlocks and 500/);
  assert.throws(() => resolveMigrationConfig({ mode: "staggered", maxDelayBlocks: 501 }), /between minDelayBlocks and 500/);
});

test("staggered delays always remain between 60 and 240 blocks", () => {
  const config = resolveMigrationConfig({ mode: "staggered" });
  for (let i = 0; i < 1_000; i++) {
    const delay = nextDelayBlocks(config);
    assert.ok(Number.isInteger(delay));
    assert.ok(delay >= 60 && delay <= 240, `delay was ${delay}`);
  }
});

test("a safe complete detector reading does not halt migration", () => {
  assert.equal(migrationFailure(safeReading), null);
});

test("every missing required detector percentage halts migration", () => {
  for (const field of ["bundlerPct", "snipersPct", "insidersPct", "topHolderPct"] as const) {
    assert.match(
      migrationFailure({ ...safeReading, [field]: null }) ?? "",
      /detector unavailable; do not continue blind/,
      field,
    );
  }
});

test("insider, rotation, launch-tool, top-holder, and bundler signals halt migration", () => {
  assert.match(migrationFailure({ ...safeReading, insidersPct: 0.01 }) ?? "", /insiders non-zero/);
  assert.match(migrationFailure({ ...safeReading, rotationPct: 0.01 }) ?? "", /same-block rotation detected/);
  assert.match(migrationFailure({ ...safeReading, launchTool: "bundle-tool" }) ?? "", /launch-tool fingerprint detected/);
  assert.match(migrationFailure({ ...safeReading, topHolderPct: 15.01 }) ?? "", /top-holder concentration above 15%/);
  assert.match(migrationFailure({ ...safeReading, bundlerPct: 5.01 }) ?? "", /bundler above 5%/);
});
