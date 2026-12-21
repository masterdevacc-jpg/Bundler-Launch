import assert from "node:assert/strict";
import test from "node:test";
import { assertDetectorReadable, readDetector, type DetectorReading } from "./detector.ts";

function completeReading(overrides: Partial<DetectorReading> = {}): DetectorReading {
  return {
    bundlerPct: 1,
    snipersPct: 1,
    insidersPct: 0,
    topHolderPct: 10,
    freshPct: null,
    devPct: null,
    rugScore: null,
    rotationPct: null,
    launchTool: null,
    source: "test",
    note: "test reading",
    ...overrides,
  };
}

test("assertDetectorReadable accepts a complete reading", () => {
  assert.doesNotThrow(() => assertDetectorReadable(completeReading()));
});

test("assertDetectorReadable fails closed for every required percentage", () => {
  for (const field of ["bundlerPct", "snipersPct", "insidersPct", "topHolderPct"] as const) {
    assert.throws(
      () => assertDetectorReadable(completeReading({ [field]: null })),
      /Detector result is incomplete; fail closed/,
      field,
    );
  }
});

test("readDetector conservatively merges scanner risks and fingerprints", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalTrackerKey = process.env.SOLANA_TRACKER_API_KEY;
  const originalDefadeKey = process.env.DEFADE_API_KEY;
  process.env.SOLANA_TRACKER_API_KEY = "tracker-test-key";
  process.env.DEFADE_API_KEY = "defade-test-key";

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith("https://data.solanatracker.io/tokens/")) {
      return {
        ok: true,
        json: async () => ({
          risk: {
            bundlers: { totalPercentage: "6.5" },
            snipers: { totalPercentage: 1 },
            insiders: { totalPercentage: 0 },
            top10: 10,
            fresh: { totalPercentage: 2 },
            dev: { percentage: 1 },
            score: 3,
          },
        }),
      } as Response;
    }
    if (url.startsWith("https://api.defade.org/v1/bundles-pro/")) {
      return {
        ok: true,
        json: async () => ({
          summary: {
            bundledPct: 12,
            sameBlockRotation: { pct: 2.5 },
            launchPlatform: { label: "pump.fun" },
          },
        }),
      } as Response;
    }
    if (url.startsWith("https://api.defade.org/v1/holders/")) {
      return {
        ok: true,
        json: async () => ({ concentration: { top10: 14 } }),
      } as Response;
    }
    return { ok: false, status: 503, json: async () => ({}) } as Response;
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalTrackerKey === undefined) delete process.env.SOLANA_TRACKER_API_KEY;
    else process.env.SOLANA_TRACKER_API_KEY = originalTrackerKey;
    if (originalDefadeKey === undefined) delete process.env.DEFADE_API_KEY;
    else process.env.DEFADE_API_KEY = originalDefadeKey;
  });

  const reading = await readDetector("test mint/with spaces");
  assert.equal(reading.source, "solana-tracker + defade");
  assert.equal(reading.bundlerPct, 12);
  assert.equal(reading.snipersPct, 1);
  assert.equal(reading.insidersPct, 0);
  assert.equal(reading.topHolderPct, 14);
  assert.equal(reading.rotationPct, 2.5);
  assert.equal(reading.launchTool, "pump.fun");
  assert.match(reading.note, /conservative maximum across sources/);
  assert.doesNotThrow(() => assertDetectorReadable(reading));
});

test("readDetector returns an unreadable result when every source fails", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalTrackerKey = process.env.SOLANA_TRACKER_API_KEY;
  const originalDefadeKey = process.env.DEFADE_API_KEY;
  delete process.env.SOLANA_TRACKER_API_KEY;
  delete process.env.DEFADE_API_KEY;
  globalThis.fetch = (async () => {
    throw new Error("scanner offline");
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalTrackerKey === undefined) delete process.env.SOLANA_TRACKER_API_KEY;
    else process.env.SOLANA_TRACKER_API_KEY = originalTrackerKey;
    if (originalDefadeKey === undefined) delete process.env.DEFADE_API_KEY;
    else process.env.DEFADE_API_KEY = originalDefadeKey;
  });

  const reading = await readDetector("test-mint");
  assert.equal(reading.source, "none");
  assert.equal(reading.bundlerPct, null);
  assert.equal(reading.snipersPct, null);
  assert.equal(reading.insidersPct, null);
  assert.equal(reading.topHolderPct, null);
  assert.match(reading.note, /all scanner sources failed/);
  assert.throws(() => assertDetectorReadable(reading), /fail closed/);
});
