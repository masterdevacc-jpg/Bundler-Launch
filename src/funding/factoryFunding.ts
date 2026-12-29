import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { connection } from "../rpc/connection.ts";
import { loadTreasury } from "./treasury.ts";
import { recordFundingEdge } from "../db/fundingEvents.ts";
import { createPrivateFunding, privateFundingStatus } from "../integrations/husher.ts";
import { loadFactoryBatches, saveFactoryBatch, type FactoryProfile } from "./factory.ts";

type FundingTransport = {
  getBalance(owner: PublicKey): Promise<bigint>;
  send(from: Keypair, to: PublicKey, lamports: bigint): Promise<string>;
};

type FundingOptions = {
  transport?: FundingTransport;
  treasury?: Keypair;
  recordEdge?: typeof recordFundingEdge;
  privateFund?: typeof createPrivateFunding;
  privateStatus?: typeof privateFundingStatus;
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

function updateProfile(profile: FactoryProfile, updates: Partial<Pick<FactoryProfile, "fundedSignature" | "fundingOrderId" | "fundingDepositSignature">>): void {
  const batch = loadFactoryBatches().find((candidate) => candidate.profiles.some((item) => item.address === profile.address && item.fundingAt === profile.fundingAt));
  if (!batch) throw new Error("Factory batch no longer exists.");
  const target = batch.profiles.find((item) => item.address === profile.address)!;
  Object.assign(target, updates);
  saveFactoryBatch(batch);
  Object.assign(profile, updates);
}

function completedStatus(value: unknown): boolean {
  return typeof value === "string" && ["complete", "completed"].includes(value.toLowerCase());
}

export async function fundFactoryBatch(now = Date.now(), options: FundingOptions = {}): Promise<{ funded: number; remaining: number }> {
  const transport = options.transport ?? defaultTransport();
  const treasury = options.treasury ?? loadTreasury();
  const record = options.recordEdge ?? recordFundingEdge;
  const privateFund = options.privateFund ?? createPrivateFunding;
  const privateStatus = options.privateStatus ?? privateFundingStatus;
  const profiles = loadFactoryBatches().flatMap((batch) => batch.profiles).sort((a, b) => a.fundingAt - b.fundingAt);
  let funded = 0;
  for (const profile of profiles) {
    if (profile.fundedSignature) continue;
    if (profile.fundingAt > now) break;
    const owner = new PublicKey(profile.address);
    const required = BigInt(profile.fundingLamports);
    if (await transport.getBalance(owner) >= required) {
      updateProfile(profile, { fundedSignature: "already-funded" });
      funded++;
      continue;
    }

    let orderId = profile.fundingOrderId;
    if (!orderId) {
      const created = await privateFund({
        send: "SOL", sendNetwork: "SOL", receive: "SOL", receiveNetwork: "SOL",
        amount: Number(required) / 1_000_000_000,
        receiveAddress: profile.address,
      });
      if (typeof created.data !== "string" || !created.data) throw new Error("Husher Private returned no order id.");
      orderId = created.data;
      updateProfile(profile, { fundingOrderId: orderId });
    }

    const status = await privateStatus(orderId);
    const data = status.data && typeof status.data === "object" ? status.data as Record<string, unknown> : {};
    if (completedStatus(data.status)) {
      const hashOut = Array.isArray(data.hashOut) && typeof data.hashOut[0] === "string" ? data.hashOut[0] : orderId;
      updateProfile(profile, { fundedSignature: hashOut });
      funded++;
      continue;
    }
    if (typeof data.status === "string" && data.status.toLowerCase() === "failed") throw new Error(`Husher Private order failed: ${orderId}`);

    if (!profile.fundingDepositSignature) {
      if (typeof data.sendAddress !== "string" || !data.sendAddress) continue;
      const depositAddress = new PublicKey(data.sendAddress);
      const signature = await transport.send(treasury, depositAddress, required);
      record({ source: treasury.publicKey.toBase58(), destination: depositAddress.toBase58(), lamports: required, signature, hop: "husher-private" });
      updateProfile(profile, { fundingDepositSignature: signature });
    }
  }
  const remaining = loadFactoryBatches().flatMap((batch) => batch.profiles).filter((profile) => !profile.fundedSignature).length;
  return { funded, remaining };
}
