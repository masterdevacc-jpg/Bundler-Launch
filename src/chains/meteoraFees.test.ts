import assert from "node:assert/strict";
import { Connection, Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import test from "node:test";
import { compileMeteoraFeeClaim, submitMeteoraFeeClaim, type MeteoraFeeClaimClient } from "./meteoraFees.ts";

test("Meteora fee claims compile, submit, and confirm through the official SDK", async () => {
  const connection = {
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 }),
    sendRawTransaction: async () => "meteora-fee-claim-signature",
    confirmTransaction: async () => ({ value: { err: null } }),
  } as unknown as Connection;
  const request = { pool: Keypair.generate().publicKey.toBase58(), payerSecret: Array.from(Keypair.generate().secretKey) };
  const client: MeteoraFeeClaimClient = {
    partner: {
      claimPartnerTradingFeeToReceiver: async (params) => new Transaction().add(SystemProgram.transfer({ fromPubkey: params.feeClaimer, toPubkey: params.receiver, lamports: 1 })),
    },
  };
  const compiled = await compileMeteoraFeeClaim(connection, request, client);
  assert.ok(Buffer.from(compiled.transaction, "base64").length > 50);
  assert.equal(await submitMeteoraFeeClaim(request, connection, client), "meteora-fee-claim-signature");
});
