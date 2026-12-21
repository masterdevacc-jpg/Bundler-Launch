import assert from "node:assert/strict";
import test from "node:test";
import {
  createCollection,
  createPrivateFunding,
  distributeFunding,
  executeCollection,
  husherStatus,
  listAgedWallets,
  privateFundingStatus,
} from "./husher.ts";

const asset = { send: "USDT", sendNetwork: "BSC", receive: "SOL", receiveNetwork: "SOL" } as const;

function authorize(t: test.TestContext): void {
  const previous = {
    key: process.env.HUSHER_API_KEY,
    approved: process.env.HUSHER_PARTNER_APPROVED,
    base: process.env.HUSHER_BASE_URL,
  };
  process.env.HUSHER_API_KEY = "husher-test-key";
  process.env.HUSHER_PARTNER_APPROVED = "true";
  process.env.HUSHER_BASE_URL = "https://husher.test";
  t.after(() => {
    for (const [name, value] of [["HUSHER_API_KEY", previous.key], ["HUSHER_PARTNER_APPROVED", previous.approved], ["HUSHER_BASE_URL", previous.base]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

test("Husher status fails closed until credentials and partner approval exist", () => {
  delete process.env.HUSHER_API_KEY;
  delete process.env.HUSHER_PARTNER_APPROVED;
  const status = husherStatus();
  assert.equal(status.configured, false);
  assert.equal(status.partnerApproved, false);
  assert.equal(status.services.privateFunding, false);
  assert.equal(status.services.distribution, false);
  assert.equal(status.services.collection, false);
  assert.equal(status.services.agedWalletMarketplace, false);
});

test("private funding and status use the documented private-exchange endpoints", async (t) => {
  authorize(t);
  const originalFetch = globalThis.fetch;
  const requests: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init });
    return { ok: true, json: async () => ({ success: true, data: "order-id" }) } as Response;
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  await createPrivateFunding({ ...asset, amount: 25, receiveAddress: "destination" });
  await privateFundingStatus("order-id");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://husher.test/api/v1/exchange/private/create");
  assert.equal(requests[0].init?.method, "POST");
  assert.equal((requests[0].init?.headers as Record<string, string>)["x-api-key"], "husher-test-key");
  assert.equal(JSON.parse(String(requests[0].init?.body)).receiveAddress, "destination");
  assert.equal(requests[1].url, "https://husher.test/api/v1/exchange/private/order/order-id");
});

test("distribution enforces complete allocations and uses private recipients", async (t) => {
  authorize(t);
  const originalFetch = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return { ok: true, json: async () => ({ success: true }) } as Response;
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  await assert.rejects(() => distributeFunding({
    ...asset,
    totalAmount: 100,
    recipients: [{ address: "one", percent: 50 }],
  }), /percentages must total 100/);
  await distributeFunding({
    ...asset,
    totalAmount: 100,
    recipients: [{ address: "one", percent: 40 }, { address: "two", percent: 60, timeDelay: 5 }],
  });
  assert.equal(bodies.length, 1);
  const recipients = bodies[0].recipients as Record<string, unknown>[];
  assert.equal(recipients[0].provider, "husher");
  assert.equal(recipients[0].timeDelay, 0);
  assert.equal(recipients[1].timeDelay, 5);
});

test("collection uses manual Batch & Collect and can be executed later", async (t) => {
  authorize(t);
  const originalFetch = globalThis.fetch;
  const requests: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init });
    return { ok: true, json: async () => ({ success: true }) } as Response;
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  await createCollection({ ...asset, addressCount: 8, receiveAddress: "treasury" });
  await executeCollection("BATCH-test");
  assert.equal(requests[0].url, "https://husher.test/api/v1/batch-order/create");
  const body = JSON.parse(String(requests[0].init?.body));
  assert.equal(body.addressCount, 8);
  assert.equal(body.autoProcess, false);
  assert.equal(requests[1].url, "https://husher.test/api/v1/batch-order/BATCH-test/execute");
  await assert.rejects(() => listAgedWallets(), /not available in the public partner API/);
});
