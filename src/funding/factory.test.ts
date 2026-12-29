import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { fundFactoryBatch } from "./factoryFunding.ts";
import { getFactoryProfile, saveFactoryBatch, exportFactoryWallet, factoryUsage } from "./factory.ts";
import { createFactoryBatch, factoryProfiles, factoryReadiness, factoryStatus, fundingForActions, listFactoryMarketplaceWallets, loadFactoryBatches, loadFactoryWarmActions } from "./factory.ts";
import { FACTORY_FUNDING_GAP_MS } from "./factory.ts";

function isolate(t: test.TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bundler-factory-"));
  const previous = Object.fromEntries(["FACTORY_STATE", "FACTORY_WALLETS", "FACTORY_ACTIONS_STATE", "WARM_STATE", "WALLET_KEY_FILE", "WEB_SIMULATION"].map((name) => [name, process.env[name]]));
  process.env.FACTORY_STATE = join(directory, "factory.json");
  process.env.FACTORY_WALLETS = join(directory, "wallets.json");
  process.env.FACTORY_ACTIONS_STATE = join(directory, "actions.json");
  process.env.WARM_STATE = join(directory, "warm.json");
  process.env.WALLET_KEY_FILE = join(directory, "master.key");
  process.env.WEB_SIMULATION = "1";
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  return directory;
}

test("factory profiles mix 100 wallets across tiers and cohorts with 30-minute funding gaps", () => {
  const now = Date.now();
  const profiles = factoryProfiles(100, now);
  assert.equal(profiles.length, 100);
  assert.equal(profiles.filter((profile) => profile.cohort === "readySoon").length, 34);
  assert.equal(profiles.filter((profile) => profile.cohort === "established").length, 33);
  assert.equal(profiles.filter((profile) => profile.cohort === "vintage").length, 33);
  assert.equal(profiles.filter((profile) => profile.tier === "fundingOnly").length, 34);
  assert.equal(profiles.filter((profile) => profile.tier === "active").length, 33);
  assert.equal(profiles.filter((profile) => profile.tier === "holder").length, 33);
  assert.equal(profiles[1].fundingAt - profiles[0].fundingAt, FACTORY_FUNDING_GAP_MS);
  assert.equal(profiles[99].fundingAt - profiles[0].fundingAt, 99 * FACTORY_FUNDING_GAP_MS);
});

test("factory creates 100 encrypted wallets with minimum viable funding and resumes the same batch", (t) => {
  isolate(t);
  const batch = createFactoryBatch();
  assert.equal(batch.profiles.length, 100);
  assert.equal(createFactoryBatch().id, batch.id);
  assert.equal(loadFactoryBatches().length, 1);
  const stored = JSON.parse(readFileSync(process.env.FACTORY_WALLETS!, "utf8")) as Record<string, unknown>[];
  assert.equal(stored.length, 100);
  assert.equal((stored[0].secret as Record<string, unknown>).algorithm, "aes-256-gcm");
  const status = factoryStatus();
  assert.equal(status.wallets, 100);
  assert.equal(status.ready, 0);
  assert.equal(status.fundingGapMinutes, 30);
  const actions = loadFactoryWarmActions();
  for (const profile of batch.profiles) {
    if (profile.tier === "fundingOnly") {
      assert.equal(actions[profile.address].length, 0);
      assert.equal(profile.fundingLamports, "2000000");
    } else {
      assert.ok(actions[profile.address].length >= 3 && actions[profile.address].length <= 10);
      assert.ok(BigInt(profile.fundingLamports) >= fundingForActions(actions[profile.address]));
    }
  }
});

test("minimum viable funding uses unique hops and resumes each 30-minute cohort", async (t) => {
  isolate(t);
  const batch = createFactoryBatch(3);
  const treasury = Keypair.generate();
  const sends: { from: string; to: string; amount: bigint }[] = [];
  const edges: unknown[] = [];
  const transport = {
    getBalance: async () => 0n,
    send: async (from: Keypair, to: PublicKey, amount: bigint) => {
      sends.push({ from: from.publicKey.toBase58(), to: to.toBase58(), amount });
      return `signature-${sends.length}`;
    },
  };
  const firstTime = batch.profiles[0].fundingAt;
  const first = await fundFactoryBatch(firstTime, { treasury, transport, recordEdge: (edge) => { edges.push(edge); } });
  assert.deepEqual(first, { funded: 1, remaining: 2 });
  const second = await fundFactoryBatch(firstTime + FACTORY_FUNDING_GAP_MS, { treasury, transport, recordEdge: (edge) => { edges.push(edge); } });
  assert.deepEqual(second, { funded: 1, remaining: 1 });
  const third = await fundFactoryBatch(firstTime + 2 * FACTORY_FUNDING_GAP_MS, { treasury, transport, recordEdge: (edge) => { edges.push(edge); } });
  assert.deepEqual(third, { funded: 1, remaining: 0 });
  assert.equal(sends.length, 6);
  assert.equal(edges.length, 6);
  const hopFunders = new Set(sends.filter((_, index) => index % 2 === 0).map((send) => send.to));
  assert.equal(hopFunders.size, 3);
  for (const profile of batch.profiles) assert.ok(getFactoryProfile(profile.address)?.fundedSignature);
});

test("ready factory wallets can be exported repeatedly with usage history", (t) => {
  isolate(t);
  const batch = createFactoryBatch(1);
  batch.profiles[0].fundedSignature = "funded";
  batch.profiles[0].fundingAt = Date.now() - 2 * 86_400_000;
  saveFactoryBatch(batch);
  const first = exportFactoryWallet(batch.profiles[0].address, "launch-one");
  assert.equal(first.secret.length, 64);
  const second = exportFactoryWallet(batch.profiles[0].address, "launch-two");
  assert.deepEqual(second, first);
  assert.equal(factoryUsage(batch.profiles[0].address).length, 2);
  assert.equal(listFactoryMarketplaceWallets().length, 1);
});

test("funding-only inventory matures after one day and reusable cohort rules remain closed", (t) => {
  const now = Date.now();
  const [profile] = factoryProfiles(1, now);
  const full = { ...profile, address: "wallet", fundingLamports: "2000000", fundedSignature: "funded", fundingOrderId: null, fundingDepositSignature: null };
  assert.equal(factoryReadiness(full, now).ready, false);
  assert.equal(factoryReadiness(full, now + 86_400_000).ready, true);
  assert.equal(listFactoryMarketplaceWallets(now + 86_400_000).length, 0);
});
