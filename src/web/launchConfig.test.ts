import assert from "node:assert/strict";
import test from "node:test";
import { buildLaunchConfig, parseSimpleLaunchInput } from "./launchConfig.ts";

const input = { name: "Community Coin", symbol: "COMM", ownership: 15, style: "balanced", chain: "solana", pad: "pumpfun" } as const;

test("simple launch input is normalized and validated", () => {
  assert.deepEqual(parseSimpleLaunchInput({ ...input, name: " Community Coin ", symbol: "comm" }), input);
  assert.throws(() => parseSimpleLaunchInput({ ...input, name: "" }), /token name/);
  assert.throws(() => parseSimpleLaunchInput({ ...input, symbol: "BAD!" }), /ticker/);
  assert.throws(() => parseSimpleLaunchInput({ ...input, ownership: 0 }), /Ownership/);
  assert.throws(() => parseSimpleLaunchInput({ ...input, ownership: 61 }), /Ownership/);
  assert.throws(() => parseSimpleLaunchInput({ ...input, style: "unknown" }), /launch style/);
});

test("UI styles map to private timing defaults without same-block migration", () => {
  const base = {
    buyerCount: 8,
    metadataUri: "https://shared.example/metadata.json",
    ladderBlockOrder: [1, 1, 2, 2],
    targetSupplyPct: 15,
    maxTotalSol: 6.2,
  };
  const balanced = buildLaunchConfig(base, input, "C:\\bundle-root");
  assert.equal(balanced.name, input.name);
  assert.equal(balanced.symbol, input.symbol);
  assert.equal(balanced.targetSupplyPct, 15);
  assert.equal(balanced.ladderBlocks, 16);
  assert.equal(balanced.walletsPerBlock, 1);
  assert.equal(balanced.block0Buyers, 0);
  assert.equal(balanced.migrationMode, "hold");
  assert.equal(balanced.maxTotalSol, 6.2);
  assert.equal("metadataUri" in balanced, false);
  assert.equal("ladderBlockOrder" in balanced, false);
  assert.match(String(balanced.imagePath), /assets[\\/]test\.png$/);

  const fastest = buildLaunchConfig(base, { ...input, style: "fastest" }, "C:\\bundle-root");
  assert.equal(fastest.ladderBlocks, 2);
  assert.equal(fastest.walletsPerBlock, 3);
  assert.equal(fastest.migrationMode, "hold");

  const safest = buildLaunchConfig(base, { ...input, style: "safest" }, "C:\\bundle-root");
  assert.equal(safest.ladderBlocks, 36);
  assert.equal(safest.walletsPerBlock, 1);
});
