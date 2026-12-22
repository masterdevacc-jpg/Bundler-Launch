import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Keypair } from "@solana/web3.js";
import test from "node:test";

const migratePath = fileURLToPath(new URL("../migrate.ts", import.meta.url));
const tsxCliPath = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));

test("hold mode persists a no-op result without selling or buying", () => {
  const directory = mkdtempSync(join(tmpdir(), "bundler-migration-hold-"));
  mkdirSync(join(directory, "config"));
  const dev = Keypair.generate();
  const mint = Keypair.generate().publicKey.toBase58();
  writeFileSync(join(directory, "config", "launch.json"), JSON.stringify({ buyerCount: 0 }));
  writeFileSync(join(directory, "wallets.json"), JSON.stringify([
    { address: dev.publicKey.toBase58(), secret: Array.from(dev.secretKey) },
  ]));
  const statePath = join(directory, "state", "migration.json");

  const result = spawnSync(process.execPath, [tsxCliPath, migratePath, mint], {
    cwd: directory,
    encoding: "utf8",
    timeout: 15_000,
    env: {
      ...process.env,
      HELIUS_URL: "http://127.0.0.1:9",
      SOLANA_TRACKER_API_KEY: "",
      DEFADE_API_KEY: "",
      MIGRATION_STATE: statePath,
    },
  });

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /hold mode: no migration requested/);
  const state = JSON.parse(readFileSync(statePath, "utf8")) as {
    mint: string;
    bundleIndex: number;
    soldTokens: string;
    boughtTokens: string;
    pendingBuyAmount: string | null;
    haltReason: string;
  };
  assert.equal(state.mint, mint);
  assert.equal(state.bundleIndex, 0);
  assert.equal(state.soldTokens, "0");
  assert.equal(state.boughtTokens, "0");
  assert.equal(state.pendingBuyAmount, null);
  assert.equal(state.haltReason, "hold mode: no migration requested");
});

test("migration submits one trade per bundle and persists staggered recovery state", () => {
  const source = readFileSync(migratePath, "utf8");
  assert.match(source, /submitBundle\(\[trade, tip\]\)/, "a bundle must contain one trade and its tip");
  assert.doesNotMatch(source, /sell A, buy B|sell C, buy D|buildLegTx|replacementCursor/);
  assert.match(source, /const MIN_SELL_BPS = 1_000/);
  assert.match(source, /const MAX_SELL_BPS = 3_500/);
  assert.match(source, /pendingBuyAmount: prior\.pendingBuyAmount \?\? null/);
  assert.match(source, /usedReplacements: prior\.usedReplacements \?\? \[\]/);
  assert.match(source, /await waitBlocks\(timing\.delayBlocks\)/);
  assert.match(source, /await waitBlocks\(remaining\)/, "resumed pending buys must wait their remaining delay");
  assert.match(source, /prior\.mint === mint\.toBase58\(\)/, "state from another mint must not resume");
  assert.match(source, /for \(let attempt = 1; attempt <= 3; attempt\+\+\)[\s\S]*?await tradeTransaction\(/, "each retry must rebuild its transaction");
});
