import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import { readWalletRecords, writeWalletRecords } from "../wallet/secrets.ts";
import { DAY_MS, planPersonaWallet, walletWarmActions, type TraderPersona, type WarmAction } from "./warmPlanning.ts";

export const FACTORY_BATCH_SIZE = 20;
export const FACTORY_FUNDING_GAP_MS = 30 * 60 * 1_000;
const LAUNCH_RESERVE_LAMPORTS = 2_000_000;
const ACTION_FEE_LAMPORTS = 5_000;

export type FactoryCohort = "readySoon" | "established" | "vintage";
export type FactoryTier = "fundingOnly" | "active" | "holder";
export type { TraderPersona } from "./warmPlanning.ts";

export type FactoryProfile = {
  address: string;
  cohort: FactoryCohort;
  tier: FactoryTier;
  persona: TraderPersona;
  fundingAt: number;
  fundingLamports: string;
  fundedSignature: string | null;
  fundingOrderId: string | null;
  fundingReturnOrderId: string | null;
  fundingDepositSignature: string | null;
  fundingReturnDepositSignature: string | null;
};

export type FactoryBatch = {
  id: string;
  createdAt: number;
  profiles: FactoryProfile[];
};

function planPath(): string {
  return process.env.FACTORY_STATE?.trim() || "state/wallet-factory.json";
}

function walletsPath(): string {
  return process.env.FACTORY_WALLETS?.trim() || "state/factory-wallets.json";
}

export function loadFactoryBatches(): FactoryBatch[] {
  if (!existsSync(planPath())) return [];
  return JSON.parse(readFileSync(planPath(), "utf8")) as FactoryBatch[];
}

function saveFactoryBatches(batches: FactoryBatch[]): void {
  mkdirSync(dirname(planPath()), { recursive: true });
  writeFileSync(planPath(), JSON.stringify(batches, null, 2));
}

export function saveFactoryBatch(batch: FactoryBatch): void {
  const batches = loadFactoryBatches();
  const index = batches.findIndex((candidate) => candidate.id === batch.id);
  if (index < 0) batches.push(batch);
  else batches[index] = batch;
  saveFactoryBatches(batches);
}

export function factoryProfiles(count = FACTORY_BATCH_SIZE, now = Date.now()): Pick<FactoryProfile, "cohort" | "tier" | "persona" | "fundingAt">[] {
  if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error("Factory batch size must be between 1 and 500.");
  const cohorts: FactoryCohort[] = ["readySoon", "established", "vintage"];
  const tiers: FactoryTier[] = ["active", "active", "holder"];
  return Array.from({ length: count }, (_, index) => {
    const tier = tiers[index % tiers.length];
    const personas: TraderPersona[] = tier === "fundingOnly" ? ["Organic Trader"] : tier === "active" ? ["Organic Trader", "Memecoin Degen"] : ["Memecoin Degen", "DeFi Farmer"];
    return {
      cohort: cohorts[index % cohorts.length],
      tier,
      persona: personas[index % personas.length],
      fundingAt: now + index * FACTORY_FUNDING_GAP_MS,
    };
  });
}

export function fundingForActions(actions: WarmAction[]): bigint {
  return actions.reduce((sum, action) => sum + BigInt(action.amount) + BigInt(ACTION_FEE_LAMPORTS), BigInt(LAUNCH_RESERVE_LAMPORTS));
}

export function createFactoryBatch(count = FACTORY_BATCH_SIZE): FactoryBatch {
  const existing = loadFactoryBatches();
  if (existing.length > 0) return existing[existing.length - 1];
  const now = Date.now();
  const profiles = factoryProfiles(count, now);
  const keypairs = profiles.map(() => Keypair.generate());
  const plannedActions = profiles.map((profile, index) => planPersonaWallet(profile.persona, keypairs[index].publicKey.toBase58()));
  const batch: FactoryBatch = {
    id: randomUUID(),
    createdAt: now,
    profiles: profiles.map((profile, index) => ({
      ...profile,
      address: keypairs[index].publicKey.toBase58(),
      fundingLamports: fundingForActions(plannedActions[index]).toString(),
      fundedSignature: null,
      fundingOrderId: null,
      fundingReturnOrderId: null,
      fundingDepositSignature: null,
      fundingReturnDepositSignature: null,
    })),
  };
  writeWalletRecords(walletsPath(), [
    ...readOptionalFactoryWallets(),
    ...keypairs.map((keypair, index) => ({ address: batch.profiles[index].address, secret: Array.from(keypair.secretKey) })),
  ]);
  saveFactoryBatch(batch);
  const warmActions: Record<string, WarmAction[]> = {};
  batch.profiles.forEach((profile, index) => { warmActions[profile.address] = plannedActions[index]; });
  saveFactoryWarmActions(warmActions);
  return batch;
}

function readOptionalFactoryWallets(): { address: string; secret: number[] }[] {
  if (!existsSync(walletsPath())) return [];
  return readWalletRecords(walletsPath()) as { address: string; secret: number[] }[];
}

function saveFactoryWarmActions(actions: Record<string, WarmAction[]>): void {
  const path = process.env.FACTORY_ACTIONS_STATE?.trim() || "state/factory-actions.json";
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(actions, null, 2));
}

export function loadFactoryWarmActions(): Record<string, WarmAction[]> {
  const path = process.env.FACTORY_ACTIONS_STATE?.trim() || "state/factory-actions.json";
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, WarmAction[]>;
}

export function loadFactoryKeypairs(): Keypair[] {
  return readOptionalFactoryWallets().map((wallet) => Keypair.fromSecretKey(Uint8Array.from(wallet.secret)));
}

export function listFactoryPublicWallets(): Record<string, unknown>[] {
  return loadFactoryBatches().flatMap((batch) => batch.profiles).map((profile) => ({
    address: profile.address,
    name: profile.persona,
    group: "Factory",
    source: "factory",
    cohort: profile.cohort,
    tier: profile.tier,
  }));
}

export function getFactoryProfile(address: string): FactoryProfile | null {
  return loadFactoryBatches().flatMap((batch) => batch.profiles).find((profile) => profile.address === address) ?? null;
}

export function factoryReadiness(profile: FactoryProfile, now = Date.now()): { ready: boolean; ageDays: number; completedActions: number; reason: string } {
  const actions = walletWarmActions(profile.address);
  const completedActions = actions.filter((action) => action.done && action.signature).length;
  const ageDays = Math.max(0, Math.floor((now - profile.fundingAt) / DAY_MS));
  if (now < profile.fundingAt) return { ready: false, ageDays, completedActions, reason: "Funding is scheduled for a later timestamp." };
  if (profile.fundedSignature === null && process.env.WEB_SIMULATION !== "1") return { ready: false, ageDays, completedActions, reason: "Minimum viable funding has not landed." };
  if (profile.tier === "fundingOnly") {
    const ready = now >= profile.fundingAt + DAY_MS;
    return { ready, ageDays, completedActions, reason: ready ? "Funding age requirement met." : "Tier 0 requires one day of funding age." };
  }
  const requiredAgeDays = profile.cohort === "readySoon" ? 3 : profile.cohort === "established" ? 4 : 30;
  const lastSwap = [...actions].reverse().find((action) => action.type === "swap");
  const hasRetainedBuy = Boolean(lastSwap?.done && lastSwap.signature && lastSwap.direction !== "sell");
  const ready = completedActions >= 3 && ageDays >= requiredAgeDays && (profile.tier === "active" || hasRetainedBuy);
  return { ready, ageDays, completedActions, reason: ready ? "Warm activity and age requirements met." : `Requires three completed actions, ${requiredAgeDays} days of age${profile.tier === "holder" ? ", and a retained token purchase" : ""}.` };
}

export function factoryStatus(now = Date.now()): Record<string, unknown> {
  const profiles = loadFactoryBatches().flatMap((batch) => batch.profiles);
  const readiness = profiles.map((profile) => ({ profile, result: factoryReadiness(profile, now) }));
  const count = (cohort: FactoryCohort, tier: FactoryTier): number => profiles.filter((profile) => profile.cohort === cohort && profile.tier === tier).length;
  return {
    wallets: profiles.length,
    ready: readiness.filter((item) => item.result.ready).length,
    fundingOnly: count("readySoon", "fundingOnly") + count("established", "fundingOnly") + count("vintage", "fundingOnly"),
    active: count("readySoon", "active") + count("established", "active") + count("vintage", "active"),
    holder: count("readySoon", "holder") + count("established", "holder") + count("vintage", "holder"),
    cohorts: {
      readySoon: profiles.filter((profile) => profile.cohort === "readySoon").length,
      established: profiles.filter((profile) => profile.cohort === "established").length,
      vintage: profiles.filter((profile) => profile.cohort === "vintage").length,
    },
    fundingGapMinutes: 30,
    targetBatchSize: FACTORY_BATCH_SIZE,
  };
}

export function listFactoryMarketplaceWallets(now = Date.now()): Record<string, unknown>[] {
  return loadFactoryBatches().flatMap((batch) => batch.profiles).flatMap((profile) => {
    const readiness = factoryReadiness(profile, now);
    const usageCount = factoryUsage(profile.address).length;
    return readiness.ready ? [{ address: profile.address, name: profile.persona, group: "Factory", source: "factory", cohort: profile.cohort, tier: profile.tier, persona: profile.persona, ageDays: readiness.ageDays, completedActions: readiness.completedActions, usageCount }] : [];
  });
}

function usagePath(): string {
  return process.env.FACTORY_USAGE_STATE?.trim() || "state/factory-usage.json";
}

export function factoryUsage(address?: string): { address: string; launchId: string; timestamp: number }[] {
  if (!existsSync(usagePath())) return [];
  const usage = JSON.parse(readFileSync(usagePath(), "utf8")) as { address: string; launchId: string; timestamp: number }[];
  return address ? usage.filter((item) => item.address === address) : usage;
}

export function exportFactoryWallet(address: string, launchId = "partner-export"): { address: string; secret: number[] } {
  const profile = getFactoryProfile(address);
  if (!profile || !factoryReadiness(profile).ready) throw new Error("This factory wallet is not ready for export.");
  const wallet = readOptionalFactoryWallets().find((candidate) => candidate.address === address);
  if (!wallet) throw new Error("Factory wallet not found.");
  const usage = factoryUsage();
  usage.push({ address, launchId, timestamp: Date.now() });
  mkdirSync(dirname(usagePath()), { recursive: true });
  writeFileSync(usagePath(), JSON.stringify(usage, null, 2));
  return { address: wallet.address, secret: wallet.secret };
}
