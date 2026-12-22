import { existsSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { readWalletRecords, writeWalletRecords } from "./secrets.ts";
import { recordWalletMirror } from "../db/postgres.ts";

type WalletRecord = {
  address: string;
  secret: number[];
  name: string;
  group: string;
  createdAt: string;
};

export type PublicWallet = Omit<WalletRecord, "secret"> & { source: "product" };

function registryPath(): string {
  return process.env.WALLET_REGISTRY_STATE?.trim() || "state/product-wallets.json";
}

function load(): WalletRecord[] {
  if (!existsSync(registryPath())) return [];
  return readWalletRecords(registryPath()) as WalletRecord[];
}

function save(wallets: WalletRecord[]): void {
  writeWalletRecords(registryPath(), wallets);
  for (const wallet of wallets) void recordWalletMirror(publicWallet(wallet)).catch(() => false);
}

function publicWallet(wallet: WalletRecord): PublicWallet {
  return { address: wallet.address, name: wallet.name, group: wallet.group, createdAt: wallet.createdAt, source: "product" };
}

function cleanMetadata(name: unknown, group: unknown, fallback: string): { name: string; group: string } {
  const cleanName = typeof name === "string" && name.trim() ? name.trim() : fallback;
  const cleanGroup = typeof group === "string" && group.trim() ? group.trim() : "Default";
  if (cleanName.length > 40 || cleanGroup.length > 40) throw new Error("Wallet names and groups must be 40 characters or fewer.");
  return { name: cleanName, group: cleanGroup };
}

export function listProductWallets(): PublicWallet[] {
  return load().map(publicWallet);
}

export function createProductWallet(name?: unknown, group?: unknown): PublicWallet {
  const wallets = load();
  const metadata = cleanMetadata(name, group, `Wallet ${wallets.length + 1}`);
  const keypair = Keypair.generate();
  const wallet: WalletRecord = { address: keypair.publicKey.toBase58(), secret: Array.from(keypair.secretKey), ...metadata, createdAt: new Date().toISOString() };
  wallets.push(wallet);
  save(wallets);
  return publicWallet(wallet);
}

export function importProductWallet(secret: unknown, name?: unknown, group?: unknown): PublicWallet {
  let bytes: Uint8Array;
  try {
    const values = typeof secret === "string" ? JSON.parse(secret) : secret;
    if (!Array.isArray(values)) throw new Error();
    bytes = Uint8Array.from(values as number[]);
    if (bytes.length !== 64) throw new Error();
  } catch {
    throw new Error("Paste a valid 64-byte wallet secret key.");
  }
  const keypair = Keypair.fromSecretKey(bytes);
  const wallets = load();
  if (wallets.some((wallet) => wallet.address === keypair.publicKey.toBase58())) throw new Error("That wallet is already imported.");
  const metadata = cleanMetadata(name, group, `Imported wallet ${wallets.length + 1}`);
  const wallet: WalletRecord = { address: keypair.publicKey.toBase58(), secret: Array.from(keypair.secretKey), ...metadata, createdAt: new Date().toISOString() };
  wallets.push(wallet);
  save(wallets);
  return publicWallet(wallet);
}

export function exportProductWallet(address: string): { address: string; secret: number[] } {
  const wallet = load().find((candidate) => candidate.address === address);
  if (!wallet) throw new Error("Wallet not found.");
  return { address: wallet.address, secret: wallet.secret };
}

export function claimProductWallet(address: string): { address: string; secret: number[] } {
  const wallets = load();
  const index = wallets.findIndex((candidate) => candidate.address === address);
  if (index < 0) throw new Error("Wallet not found.");
  const [wallet] = wallets.splice(index, 1);
  save(wallets);
  return { address: wallet.address, secret: wallet.secret };
}

export function updateProductWallet(address: string, name?: unknown, group?: unknown): PublicWallet {
  const wallets = load();
  const wallet = wallets.find((candidate) => candidate.address === address);
  if (!wallet) throw new Error("Wallet not found.");
  Object.assign(wallet, cleanMetadata(name ?? wallet.name, group ?? wallet.group, wallet.name));
  save(wallets);
  return publicWallet(wallet);
}
