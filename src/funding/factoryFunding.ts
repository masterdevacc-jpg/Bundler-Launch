import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { connection } from "../rpc/connection.ts";
import { loadTreasury } from "./treasury.ts";
import { recordFundingEdge } from "../db/fundingEvents.ts";
import { loadFactoryBatches, saveFactoryBatch, type FactoryProfile } from "./factory.ts";

type FundingTransport = {
  getBalance(owner: PublicKey): Promise<bigint>;
  send(from: Keypair, to: PublicKey, lamports: bigint): Promise<string>;
};

type FundingOptions = {
  transport?: FundingTransport;
  treasury?: Keypair;
  recordEdge?: typeof recordFundingEdge;
};

function defaultTransport(): FundingTransport {
  return {
    async getBalance(owner) { return BigInt(await connection.getBalance(owner, "confirmed")); },
    async send(from, to, lamports) {
      const transaction = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: Number(lamports) }));
      return sendAndConfirmTransaction(connection, transaction, [from], { commitment: "confirmed" });
    },
  };
}

function updateProfile(profile: FactoryProfile, signature: string): void {
  const batch = loadFactoryBatches().find((candidate) => candidate.profiles.some((item) => item.address === profile.address && item.fundingAt === profile.fundingAt));
  if (!batch) throw new Error("Factory batch no longer exists.");
  const target = batch.profiles.find((item) => item.address === profile.address)!;
  target.fundedSignature = signature;
  saveFactoryBatch(batch);
}

export async function fundFactoryBatch(now = Date.now(), options: FundingOptions = {}): Promise<{ funded: number; remaining: number }> {
  const transport = options.transport ?? defaultTransport();
  const treasury = options.treasury ?? loadTreasury();
  const record = options.recordEdge ?? recordFundingEdge;
  const profiles = loadFactoryBatches().flatMap((batch) => batch.profiles).sort((a, b) => a.fundingAt - b.fundingAt);
  let funded = 0;
  for (const profile of profiles) {
    if (profile.fundedSignature) continue;
    if (profile.fundingAt > now) break;
    const owner = new PublicKey(profile.address);
    const required = BigInt(profile.fundingLamports);
    if (await transport.getBalance(owner) < required) {
      const hop = Keypair.generate();
      const treasurySignature = await transport.send(treasury, hop.publicKey, required + 5_000n);
      record({ source: treasury.publicKey.toBase58(), destination: hop.publicKey.toBase58(), lamports: required + 5_000n, signature: treasurySignature, hop: hop.publicKey.toBase58() });
      const walletSignature = await transport.send(hop, owner, required);
      record({ source: hop.publicKey.toBase58(), destination: owner.toBase58(), lamports: required, signature: walletSignature, hop: hop.publicKey.toBase58() });
      updateProfile(profile, walletSignature);
    } else {
      updateProfile(profile, "already-funded");
    }
    funded++;
  }
  const remaining = loadFactoryBatches().flatMap((batch) => batch.profiles).filter((profile) => !profile.fundedSignature).length;
  return { funded, remaining };
}
