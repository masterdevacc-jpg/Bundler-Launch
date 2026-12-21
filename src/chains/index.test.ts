import assert from "node:assert/strict";
import test from "node:test";
import { chainCapabilities, compile, confirm, prepare, submit } from "./index.ts";

test("Pump.fun uses the preserved launch engine through the unified adapter", async () => {
  const request = { chain: "solana", pad: "pumpfun", payload: { targetSupplyPct: 15 } } as const;
  const prepared = prepare(request);
  assert.equal(prepared.adapter, "solana-pumpfun");
  const compiled = compile(prepared);
  assert.equal(compiled.engine, "existing-pumpfun-ladder");
  const submitted = await submit(compiled);
  assert.deepEqual(await confirm(submitted.id), { id: submitted.id, status: "confirmed" });
});

test("Meteora and Uniswap expose exact connection requirements", () => {
  const capabilities = chainCapabilities();
  assert.equal(capabilities.find((item) => item.pad === "pumpfun")?.ready, true);
  assert.equal(capabilities.find((item) => item.pad === "meteora-dbc")?.ready, false);
  assert.equal(capabilities.find((item) => item.pad === "uniswap-v4")?.ready, false);
  assert.throws(() => prepare({ chain: "solana", pad: "meteora-dbc", payload: {} }), /verified Meteora DBC/);
  assert.throws(() => prepare({ chain: "evm", pad: "uniswap-v4", payload: {} }), /Ethereum RPC credential/);
});
