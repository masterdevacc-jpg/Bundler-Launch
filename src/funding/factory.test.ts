import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import { fundFactoryBatch } from "./factoryFunding.ts";
import { getFactoryProfile, saveFactoryBatch, exportFactoryWallet, factoryUsage } from "./factory.ts";
import type { HusherDistribution } from "../integrations/husher.ts";
import { createFactoryBatch, factoryProfiles, factoryReadiness, factoryStatus, fundingForActions, listFactoryMarketplaceWallets, loadFactoryBatches, loadFactoryWarmActions } from "./factory.ts";
import { FACTORY_FUNDING_GAP_MS } from "./factory.ts";

function isolate(t: test.TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bundler-factory-"));
  const previous = Object.fromEntries(["FACTORY_STATE", "FACTORY_WALLETS", "FACTORY_ACTIONS_STATE", "WARM_STATE", "WALLET_KEY_FILE", "WEB_SIMULATION", "FUNDING_PROVIDER"].map((name) => [name, process.env[name]]));
  process.env.FACTORY_STATE = join(directory, "factory.json");
  process.env.FACTORY_WALLETS = join(directory, "wallets.json");
  process.env.FACTORY_ACTIONS_STATE = join(directory, "actions.json");
  process.env.WARM_STATE = join(directory, "warm.json");
  process.env.WALLET_KEY_FILE = join(directory, "master.key");
  process.env.WEB_SIMULATION = "1";
  process.env.FUNDING_PROVIDER = "multi";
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

test("factory creates 20 encrypted wallets with minimum viable funding and resumes the same batch", (t) => {
  isolate(t);
  const batch = createFactoryBatch();
  assert.equal(batch.profiles.length, 20);
  assert.equal(createFactoryBatch().id, batch.id);
  assert.equal(loadFactoryBatches().length, 1);
  const stored = JSON.parse(readFileSync(process.env.FACTORY_WALLETS!, "utf8")) as Record<string, unknown>[];
  assert.equal(stored.length, 20);
  assert.equal((stored[0].secret as Record<string, unknown>).algorithm, "aes-256-gcm");
  const status = factoryStatus();
  assert.equal(status.wallets, 20);
  assert.equal(status.ready, 0);
  assert.equal(status.fundingGapMinutes, 30);
  const actions = loadFactoryWarmActions();
  for (const profile of batch.profiles) {
    if (profile.tier === "fundingOnly") {
      assert.equal(actions[profile.address].length, 0);
      assert.equal(profile.fundingLamports, "2000000");
    } else {
      assert.ok(actions[profile.address].length >= 3 && actions[profile.address].length <= 13);
      const swaps = actions[profile.address].filter((action) => action.type === "swap");
      const expectedSwaps = profile.persona === "Organic Trader" ? 1 : profile.persona === "Memecoin Degen" ? 4 : 2;
      assert.equal(swaps.length, expectedSwaps);
      assert.equal(swaps[swaps.length - 1].direction, "buy");
      assert.ok(BigInt(profile.fundingLamports) >= fundingForActions(actions[profile.address]));
    }
  }
});

test("scheduled multi-exchange funding resumes each recipient with one deposit", async (t) => {
  isolate(t);
  const batch = createFactoryBatch(3);
  const treasury = Keypair.generate();
  const sends: { from: string; to: string; amount: bigint }[] = [];
  const edges: unknown[] = [];
  let statusCalls = 0;
  let orderRequest: HusherDistribution | null = null;
  const depositAddress = Keypair.generate().publicKey.toBase58();
  const transport = {
    getBalance: async () => 0n,
    send: async (from: Keypair, to: PublicKey, amount: bigint) => {
      sends.push({ from: from.publicKey.toBase58(), to: to.toBase58(), amount });
      return `signature-${sends.length}`;
    },
  };
  const distributionFund = async (request: HusherDistribution) => {
    orderRequest = request;
    return { data: { multiExchangeOrderId: "multi-order" } };
  };
  const distributionStatus = async () => {
    statusCalls++;
    return { data: {
      sendAddress: depositAddress,
      recipients: batch.profiles.map((profile, index) => ({
        recipientAddress: profile.address,
        status: index < statusCalls - 1 ? "Complete" : "Scheduled",
        hashOut: `out-${index}`,
      })),
    } };
  };
  const options = { treasury, transport, distributionFund, distributionStatus, recordEdge: (edge: unknown) => { edges.push(edge); } };
  const first = await fundFactoryBatch(batch.profiles[0].fundingAt, options);
  assert.deepEqual(first, { funded: 0, remaining: 3 });
  const second = await fundFactoryBatch(batch.profiles[0].fundingAt, options);
  assert.deepEqual(second, { funded: 1, remaining: 2 });
  const third = await fundFactoryBatch(batch.profiles[1].fundingAt, options);
  assert.deepEqual(third, { funded: 1, remaining: 1 });
  const fourth = await fundFactoryBatch(batch.profiles[2].fundingAt, options);
  assert.deepEqual(fourth, { funded: 1, remaining: 0 });
  assert.ok(orderRequest);
  const createdRequest = orderRequest as HusherDistribution;
  assert.equal(createdRequest.recipients.length, 3);
  assert.deepEqual(createdRequest.recipients.map((recipient) => recipient.timeDelay), [0, 30, 60]);
  assert.ok(Math.abs(createdRequest.recipients.reduce((sum, recipient) => sum + recipient.percent, 0) - 100) < 0.00001);
  assert.ok(createdRequest.totalAmount >= 0.099);
  assert.equal(sends.length, 1);
  assert.equal(edges.length, 1);
  assert.equal(sends[0].to, depositAddress);
  for (const profile of batch.profiles) assert.ok(getFactoryProfile(profile.address)?.fundedSignature);
});

test("ChangeNOW funding uses locked SOL orders and resumes legacy recipients separately", async (t) => {
  isolate(t);
  process.env.FUNDING_PROVIDER = "changenow";
  const batch = createFactoryBatch(3);
  batch.profiles[0].fundingOrderId = "legacy-usdt-order";
  batch.profiles[0].fundingDepositSignature = "legacy-usdt-deposit";
  saveFactoryBatch(batch);
  const treasury = Keypair.generate();
  const sends: { from: string; to: string; amount: bigint }[] = [];
  const edges: unknown[] = [];
  const statusCalls = new Map<string, number>();
  const depositAddresses = new Map<string, string>();
  let orders = 0;
  const transport = {
    getBalance: async () => 0n,
    send: async (from: Keypair, to: PublicKey, amount: bigint) => {
      sends.push({ from: from.publicKey.toBase58(), to: to.toBase58(), amount });
      return `signature-${sends.length}`;
    },
  };
  const changeNowQuote = async () => ({ quote: { provider: "changenow", rateId: "locked-rate", toAmount: "0.077984" } });
  const changeNowFund = async (order: { address: string; flow?: string; rateId?: string }) => {
    assert.equal(order.flow, "fixed-rate");
    assert.equal(order.rateId, "locked-rate");
    orders++;
    const id = `order-${orders}`;
    depositAddresses.set(id, Keypair.generate().publicKey.toBase58());
    return { id };
  };
  const changeNowStatus = async (orderId: string) => {
    const calls = (statusCalls.get(orderId) ?? 0) + 1;
    statusCalls.set(orderId, calls);
    return { status: calls === 1 ? "waiting" : "finished", payinAddress: depositAddresses.get(orderId), payoutHash: `out-${orderId}` };
  };
  for (const [index, profile] of batch.profiles.entries()) {
    const due = profile.fundingAt;
    const options = { treasury, transport, changeNowQuote, changeNowFund, changeNowStatus, recordEdge: (edge: unknown) => { edges.push(edge); } };
    const created = await fundFactoryBatch(due, options);
    assert.deepEqual(created, { funded: 0, remaining: 3 - index });
    const completed = await fundFactoryBatch(due, options);
    assert.deepEqual(completed, { funded: 1, remaining: 2 - index });
    assert.ok(getFactoryProfile(profile.address)?.fundedSignature);
  }
  assert.equal(orders, 3);
  assert.equal(sends.length, 3);
  assert.equal(edges.length, 3);
  assert.equal(new Set(sends.map((send) => send.to)).size, 3);
  for (const send of sends) {
    assert.equal(send.from, treasury.publicKey.toBase58());
    assert.equal(send.amount, 88_000_000n);
    assert.ok(!batch.profiles.some((profile) => profile.address === send.to));
  }
});

test("ChangeNOW funding retries a moving minimum with the quoted deposit amount", async (t) => {
  isolate(t);
  process.env.FUNDING_PROVIDER = "changenow";
  const batch = createFactoryBatch(1);
  const treasury = Keypair.generate();
  const depositAddress = Keypair.generate().publicKey;
  const sends: bigint[] = [];
  let quotes = 0;
  const transport = {
    getBalance: async () => 0n,
    send: async (_from: Keypair, _to: PublicKey, amount: bigint) => {
      sends.push(amount);
      return "deposit-signature";
    },
  };
  const changeNowQuote = async (order: { fromAmount: number }) => {
    quotes++;
    if (quotes === 1) throw new Error('ChangeNOW quote failed: {"min":"0.0882","unit":"sol"}');
    assert.equal(order.fromAmount, 0.0887);
    return { quote: { provider: "changenow", rateId: "locked-rate", toAmount: "0.078" } };
  };
  const changeNowFund = async (order: { fromAmount: number }) => {
    assert.equal(order.fromAmount, 0.0887);
    return { id: "moving-minimum-order" };
  };
  const changeNowStatus = async () => ({ status: "waiting", payinAddress: depositAddress.toBase58(), expectedAmountFrom: "0.0887" });
  const result = await fundFactoryBatch(batch.profiles[0].fundingAt, { treasury, transport, changeNowQuote, changeNowFund, changeNowStatus, recordEdge: () => {} });
  assert.deepEqual(result, { funded: 0, remaining: 1 });
  assert.deepEqual(sends, [88_700_000n]);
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
  isolate(t);
  const now = Date.now();
  const [profile] = factoryProfiles(1, now);
  const full = { ...profile, address: "wallet", fundingLamports: "2000000", fundedSignature: "funded", fundingOrderId: null, fundingReturnOrderId: null, fundingDepositSignature: null, fundingReturnDepositSignature: null };
  assert.equal(factoryReadiness(full, now).ready, false);
  assert.equal(factoryReadiness(full, now + 86_400_000).ready, true);
  assert.equal(listFactoryMarketplaceWallets(now + 86_400_000).length, 0);
});
