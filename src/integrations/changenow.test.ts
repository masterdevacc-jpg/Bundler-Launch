import assert from "node:assert/strict";
import test from "node:test";
import { changeNowQuote, changeNowTransactionStatus, createChangeNowTransaction } from "./changenow.ts";

const order = { fromCurrency: "sol", fromNetwork: "sol", toCurrency: "sol", toNetwork: "sol", fromAmount: 0.033, address: "recipient", flow: "fixed-rate" as const, rateId: "locked-rate" };

test("ChangeNOW uses anonymous quote, create, and status endpoints", async (t) => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/v3/transactions/") && !String(url).includes("/v3/transactions?")) {
      return { ok: true, json: async () => ({ id: "order-id", status: "finished", payoutHash: "payout-hash" }) } as Response;
    }
    if (String(url).includes("/v3/transactions")) {
      return { ok: true, json: async () => ({ id: "order-id", payinAddress: "deposit-address" }) } as Response;
    }
    return {
      ok: true,
      json: async () => ({ quote: { minAmount: "0.00525", provider: "changenow" } }),
    } as Response;
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  await changeNowQuote(order);
  const created = await createChangeNowTransaction(order);
  assert.equal(created.payinAddress, "deposit-address");
  const status = await changeNowTransactionStatus("order-id");
  assert.equal(status.status, "finished");
  assert.equal(calls.length, 3);
  assert.ok(calls[0].url.includes("/v3/exchange/estimate?"));
  assert.equal(calls[1].url, "https://vip-api.changenow.io/v3/transactions");
  const body = JSON.parse(String(calls[1].init?.body));
  assert.equal(body.source, "llms");
  assert.equal(body.flow, "fixed-rate");
  assert.equal(body.rateId, "locked-rate");
  assert.ok(calls[0].url.includes("flow=fixed-rate"));
  assert.equal(calls[2].url, "https://vip-api.changenow.io/v3/transactions/order-id");
});
