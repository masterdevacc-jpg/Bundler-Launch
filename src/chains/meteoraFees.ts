import BN from "bn.js";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { connection as defaultConnection } from "../rpc/connection.ts";

export type MeteoraFeeClaim = {
  pool: string;
  payerSecret: number[];
  receiver?: string;
};

export type MeteoraFeeClaimClient = {
  partner: {
    claimPartnerTradingFeeToReceiver(params: Parameters<DynamicBondingCurveClient["partner"]["claimPartnerTradingFeeToReceiver"]>[0]): Promise<Transaction>;
  };
};

function keypair(secret: number[]): Keypair {
  if (!Array.isArray(secret) || secret.length !== 64) throw new Error("Meteora fee claim requires a 64-byte payer secret.");
  return Keypair.fromSecretKey(Uint8Array.from(secret));
}

export async function compileMeteoraFeeClaim(connection: Connection, request: MeteoraFeeClaim, client?: MeteoraFeeClaimClient): Promise<{ transaction: string; payer: Keypair }> {
  const payer = keypair(request.payerSecret);
  const pool = new PublicKey(request.pool);
  const receiver = request.receiver ? new PublicKey(request.receiver) : payer.publicKey;
  const claimClient = client ?? new DynamicBondingCurveClient(connection, "confirmed");
  const transaction = await claimClient.partner.claimPartnerTradingFeeToReceiver({
    feeClaimer: payer.publicKey,
    payer: payer.publicKey,
    pool,
    maxBaseAmount: new BN("18446744073709551615"),
    maxQuoteAmount: new BN("18446744073709551615"),
    receiver,
  });
  transaction.feePayer = payer.publicKey;
  transaction.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  transaction.sign(payer);
  return { transaction: transaction.serialize().toString("base64"), payer };
}

export async function submitMeteoraFeeClaim(request: MeteoraFeeClaim, connection: Connection = defaultConnection, client?: MeteoraFeeClaimClient): Promise<string> {
  const { transaction } = await compileMeteoraFeeClaim(connection, request, client);
  const signature = await connection.sendRawTransaction(Buffer.from(transaction, "base64"), { skipPreflight: false });
  await connection.confirmTransaction(signature, "confirmed");
  return signature;
}
