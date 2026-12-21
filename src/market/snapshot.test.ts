import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import test from "node:test";
import { readMarketSnapshot } from "./snapshot.ts";

test("market snapshot parses token and pool metrics", async (t) => {
  const previousKey = process.env.SOLANA_TRACKER_API_KEY;
  const previousFetch = globalThis.fetch;
  process.env.SOLANA_TRACKER_API_KEY = "market-test";
  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({
      token: { price: "0.001", marketCap: 100000, holders: 42, supply: 1000000000, ath: 0.002 },
      pools: [{ liquidity: { usd: 25000 } }],
      bondingCurve: { progress: 75 },
    }),
  }) as Response) as typeof fetch;
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.SOLANA_TRACKER_API_KEY;
    else process.env.SOLANA_TRACKER_API_KEY = previousKey;
  });
  const snapshot = await readMarketSnapshot(Keypair.generate().publicKey.toBase58());
  assert.equal(snapshot.priceUsd, 0.001);
  assert.equal(snapshot.marketCapUsd, 100000);
  assert.equal(snapshot.liquidityUsd, 25000);
  assert.equal(snapshot.holders, 42);
  assert.equal(snapshot.totalSupply, 1000000000);
  assert.equal(snapshot.athUsd, 0.002);
  assert.equal(snapshot.bondingCurvePct, 75);
});
