import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { connection } from "../rpc/connection.ts";
import { loadTreasury } from "./treasury.ts";
import { recordFundingEdge } from "../db/fundingEvents.ts";
import { distributionStatus, distributeFunding } from "../integrations/husher.ts";
import { changeNowQuote, changeNowTransactionStatus, createChangeNowTransaction } from "../integrations/changenow.ts";
import { loadFactoryBatches, saveFactoryBatch, type FactoryProfile } from "./factory.ts";

const MIN_RECIPIENT_LAMPORTS = 33_000_000n;

type FundingTransport = {
  getBalance(owner: PublicKey): Promise<bigint>;
  send(from: Keypair, to: PublicKey, lamports: bigint): Promise<string>;
};

type FundingOptions = {
  transport?: FundingTransport;
  treasury?: Keypair;
  recordEdge?: typeof recordFundingEdge;
  distributionFund?: typeof distributeFunding;
  distributionStatus?: typeof distributionStatus;
  changeNowFund?: typeof createChangeNowTransaction;
  changeNowQuote?: typeof changeNowQuote;
  changeNowStatus?: typeof changeNowTransactionStatus;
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

function updateProfile(profile: FactoryProfile, updates: Partial<Pick<FactoryProfile, "fundedSignature" | "fundingOrderId" | "fundingReturnOrderId" | "fundingDepositSignature" | "fundingReturnDepositSignature">>): void {
  const batch = loadFactoryBatches().find((candidate) => candidate.profiles.some((item) => item.address === profile.address && item.fundingAt === profile.fundingAt));
  if (!batch) throw new Error("Factory batch no longer exists.");
  const target = batch.profiles.find((item) => item.address === profile.address)!;
  Object.assign(target, updates);
  saveFactoryBatch(batch);
  Object.assign(profile, updates);
}

function completedStatus(value: unknown): boolean {
  return typeof value === "string" && ["complete", "completed", "finished"].includes(value.toLowerCase());
}

function solLamports(value: unknown): bigint | null {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > 9) return null;
  return BigInt(whole) * 1_000_000_000n + BigInt((fraction + "000000000").slice(0, 9));
}

function quoteRetryAmount(error: unknown): bigint | null {
  const match = /"min":"(\d+(?:\.\d+)?)","unit":"sol"/.exec(error instanceof Error ? error.message : String(error));
  const minimum = match ? solLamports(match[1]) : null;
  return minimum === null ? null : minimum + 500_000n;
}

export async function fundFactoryBatch(now = Date.now(), options: FundingOptions = {}): Promise<{ funded: number; remaining: number }> {
  const transport = options.transport ?? defaultTransport();
  const treasury = options.treasury ?? loadTreasury();
  const record = options.recordEdge ?? recordFundingEdge;
  const distributionFund = options.distributionFund ?? distributeFunding;
  const distributionStatusFn = options.distributionStatus ?? distributionStatus;
  const changeNowFund = options.changeNowFund ?? createChangeNowTransaction;
  const changeNowStatus = options.changeNowStatus ?? changeNowTransactionStatus;
  const profiles = loadFactoryBatches().flatMap((batch) => batch.profiles).filter((profile) => !profile.fundedSignature).sort((a, b) => a.fundingAt - b.fundingAt);
  let funded = 0;
  for (const profile of profiles) {
    if (profile.fundingAt <= now && await transport.getBalance(new PublicKey(profile.address)) >= BigInt(profile.fundingLamports)) {
      updateProfile(profile, { fundedSignature: "already-funded" });
      funded++;
    }
  }
  const pending = profiles.filter((profile) => !profile.fundedSignature);
  if (pending.length === 0) return { funded, remaining: 0 };

  if ((process.env.FUNDING_PROVIDER?.trim() || "changenow") === "changenow") {
    const changeNowQuoteFn = options.changeNowQuote ?? changeNowQuote;
    const required = 88_000_000n;
    for (const profile of pending) {
      if (profile.fundingAt > now) break;
      let orderId = profile.fundingReturnOrderId;
      if (!orderId) {
        let orderAmount = required;
        const quoteOrder = (fromAmount: bigint) => changeNowQuoteFn({
          fromCurrency: "sol", fromNetwork: "sol", toCurrency: "sol", toNetwork: "sol",
          fromAmount: Number(fromAmount) / 1_000_000_000,
          address: profile.address,
          flow: "fixed-rate",
        });
        let quoteResponse;
        try {
          quoteResponse = await quoteOrder(orderAmount);
        } catch (error) {
          const retryAmount = quoteRetryAmount(error);
          if (retryAmount === null) throw error;
          orderAmount = retryAmount;
          quoteResponse = await quoteOrder(orderAmount);
        }
        const quote = quoteResponse.quote && typeof quoteResponse.quote === "object" ? quoteResponse.quote as Record<string, unknown> : {};
        if (quote.provider !== "changenow" || typeof quote.rateId !== "string" || !quote.rateId) throw new Error("ChangeNOW returned no locked SOL quote.");
        if (Number(quote.toAmount) * 1_000_000_000 < Number(BigInt(profile.fundingLamports))) throw new Error("ChangeNOW SOL quote does not cover the wallet's funding plan.");
        const created = await changeNowFund({
          fromCurrency: "sol", fromNetwork: "sol", toCurrency: "sol", toNetwork: "sol",
          fromAmount: Number(orderAmount) / 1_000_000_000,
          address: profile.address,
          flow: "fixed-rate",
          rateId: quote.rateId,
        });
        if (typeof created.id !== "string" || !created.id) throw new Error("ChangeNOW returned no order id.");
        orderId = created.id;
        updateProfile(profile, { fundingReturnOrderId: orderId });
      }
      const status = await changeNowStatus(orderId);
      if (completedStatus(status.status)) {
        updateProfile(profile, { fundedSignature: typeof status.payoutHash === "string" ? status.payoutHash : orderId });
        funded++;
        continue;
      }
      if (typeof status.status === "string" && ["failed", "expired", "rejected", "refunded"].includes(status.status.toLowerCase())) throw new Error(`ChangeNOW order failed: ${orderId}`);
      if (!profile.fundingReturnDepositSignature && typeof status.payinAddress === "string" && status.payinAddress) {
        const depositAddress = new PublicKey(status.payinAddress);
        const depositAmount = solLamports(status.expectedAmountFrom) ?? required;
        const signature = await transport.send(treasury, depositAddress, depositAmount);
        record({ source: treasury.publicKey.toBase58(), destination: depositAddress.toBase58(), lamports: depositAmount, signature, hop: "changenow-sol" });
        updateProfile(profile, { fundingReturnDepositSignature: signature });
      }
    }
    const remaining = loadFactoryBatches().flatMap((batch) => batch.profiles).filter((profile) => !profile.fundedSignature).length;
    return { funded, remaining };
  }

  let orderId = pending[0].fundingOrderId;
  if (!orderId) {
    const amounts = pending.map((profile) => BigInt(profile.fundingLamports) > MIN_RECIPIENT_LAMPORTS ? BigInt(profile.fundingLamports) : MIN_RECIPIENT_LAMPORTS);
    const totalLamports = amounts.reduce((sum, amount) => sum + amount, 0n);
    let allocated = 0;
    const recipients = pending.map((profile, index) => {
      const percent = index === pending.length - 1 ? 100 - allocated : Number((Number(amounts[index]) / Number(totalLamports) * 100).toFixed(6));
      allocated += percent;
      return {
        address: profile.address,
        percent,
        timeDelay: Math.max(0, Math.ceil((profile.fundingAt - now) / 60_000)),
      };
    });
    const created = await distributionFund({
      send: "SOL", sendNetwork: "SOL", receive: "SOL", receiveNetwork: "SOL",
      totalAmount: Number(totalLamports) / 1_000_000_000,
      externalUserId: process.env.HUSHER_EXTERNAL_USER_ID?.trim() || "bundler-factory",
      recipients,
    });
    const data = created.data && typeof created.data === "object" ? created.data as Record<string, unknown> : {};
    orderId = typeof data.multiExchangeOrderId === "string" ? data.multiExchangeOrderId : typeof data.orderId === "string" ? data.orderId : null;
    if (!orderId) throw new Error("Husher multi-exchange returned no order id.");
    for (const profile of pending) updateProfile(profile, { fundingOrderId: orderId });
  }

  const status = await distributionStatusFn(orderId);
  const data = status.data && typeof status.data === "object" ? status.data as Record<string, unknown> : {};
  const recipients = Array.isArray(data.recipients) ? data.recipients as Record<string, unknown>[] : [];
  for (const recipient of recipients) {
    const address = recipient.recipientAddress;
    const profile = pending.find((item) => item.address === address);
    if (profile && completedStatus(recipient.status)) {
      updateProfile(profile, { fundedSignature: typeof recipient.hashOut === "string" ? recipient.hashOut : orderId });
      funded++;
    }
  }

  const totalLamports = pending.reduce((sum, profile) => sum + (BigInt(profile.fundingLamports) > MIN_RECIPIENT_LAMPORTS ? BigInt(profile.fundingLamports) : MIN_RECIPIENT_LAMPORTS), 0n);
  const deposited = pending.every((profile) => Boolean(profile.fundingDepositSignature));
  if (!deposited && typeof data.sendAddress === "string" && data.sendAddress) {
    const depositAddress = new PublicKey(data.sendAddress);
    const signature = await transport.send(treasury, depositAddress, totalLamports);
    record({ source: treasury.publicKey.toBase58(), destination: depositAddress.toBase58(), lamports: totalLamports, signature, hop: "husher-multi-exchange" });
    for (const profile of pending) updateProfile(profile, { fundingDepositSignature: signature });
  }
  const remaining = loadFactoryBatches().flatMap((batch) => batch.profiles).filter((profile) => !profile.fundedSignature).length;
  return { funded, remaining };
}
