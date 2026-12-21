import assert from "node:assert/strict";
import test from "node:test";
import { chainCapabilities, compile, confirm, prepare, submit } from "./index.ts";

test("Pump.fun uses the preserved launch engine through the unified adapter", async () => {
  const request = { chain: "solana", pad: "pumpfun", payload: { targetSupplyPct: 15 } } as const;
  const prepared = prepare(request);
  assert.equal(prepared.adapter, "solana-pumpfun");
  const compiled = await compile(prepared);
  assert.equal(compiled.engine, "existing-pumpfun-ladder");
  const submitted = await submit(compiled);
  assert.deepEqual(await confirm(submitted), { ...submitted, status: "confirmed" });
});

test("Meteora and Uniswap are enabled through real transaction adapters", () => {
  const capabilities = chainCapabilities();
  assert.equal(capabilities.find((item) => item.pad === "pumpfun")?.ready, true);
  assert.equal(capabilities.find((item) => item.pad === "meteora-dbc")?.ready, true);
  assert.equal(capabilities.find((item) => item.pad === "uniswap-v4")?.ready, true);
});
