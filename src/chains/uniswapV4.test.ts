import assert from "node:assert/strict";
import { Wallet, type Provider } from "ethers";
import test from "node:test";
import { UniswapV4Adapter } from "./uniswapV4.ts";

test("Uniswap V4 ABI-encodes, signs, broadcasts, and confirms a contract transaction", async () => {
  const provider = {
    getNetwork: async () => ({ chainId: 11155111n }),
    estimateGas: async () => 250000n,
    getTransactionCount: async () => 7,
    broadcastTransaction: async () => ({ hash: "0xuniswap-transaction-hash" }),
    getTransactionReceipt: async () => ({ status: 1 }),
  } as unknown as Provider;
  const adapter = new UniswapV4Adapter(provider);
  const wallet = Wallet.createRandom();
  const prepared = adapter.prepare({
    chain: "evm",
    pad: "uniswap-v4",
    payload: {
      abi: ["function createToken(string name,string symbol,string uri)"],
      functionName: "createToken",
      args: ["EVM Test", "ETEST", "https://example.com/evm-test.json"],
      to: Wallet.createRandom().address,
      privateKey: wallet.privateKey,
    },
  });
  const compiled = await adapter.compile(prepared);
  assert.equal(compiled.engine, "uniswap-v4");
  assert.match(compiled.rawTransaction ?? "", /^0x/);
  const submitted = await adapter.submit(compiled);
  assert.equal(submitted.id, "0xuniswap-transaction-hash");
  const confirmed = await adapter.confirm(submitted);
  assert.equal(confirmed.status, "confirmed");
});
