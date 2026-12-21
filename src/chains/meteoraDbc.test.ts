import assert from "node:assert/strict";
import { Connection, Keypair } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import test from "node:test";
import { MeteoraDbcAdapter } from "./meteoraDbc.ts";

function secret(): number[] {
  return Array.from(Keypair.generate().secretKey);
}

test("Meteora DBC prepares, compiles, submits, and confirms a real SDK transaction", async () => {
  const connection = {
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 }),
    getAccountInfo: async () => ({ data: Buffer.alloc(82), owner: TOKEN_PROGRAM_ID }),
    getEpochInfo: async () => ({ epoch: 0 }),
    sendRawTransaction: async () => "meteora-transaction-signature",
    confirmTransaction: async () => ({ value: { err: null } }),
  } as unknown as Connection;
  const adapter = new MeteoraDbcAdapter(connection);
  const prepared = adapter.prepare({
    chain: "solana",
    pad: "meteora-dbc",
    payload: {
      payerSecret: secret(),
      configSecret: secret(),
      baseMintSecret: secret(),
      name: "Meteora Test",
      symbol: "MTEST",
      uri: "https://example.com/meteora-test.json",
    },
  });
  assert.equal(prepared.adapter, "meteora-dbc");
  const compiled = await adapter.compile(prepared);
  assert.equal(compiled.engine, "meteora-dbc");
  assert.ok(compiled.rawTransaction);
  assert.ok(Buffer.from(compiled.rawTransaction!, "base64").length > 100);
  const submitted = await adapter.submit(compiled);
  assert.equal(submitted.id, "meteora-transaction-signature");
  assert.equal(submitted.pad, "meteora-dbc");
  const confirmed = await adapter.confirm(submitted);
  assert.equal(confirmed.status, "confirmed");
});
