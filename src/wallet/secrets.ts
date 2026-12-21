import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type StoredWalletRecord = { secret: number[]; [key: string]: unknown };
type EncryptedSecret = { version: 1; algorithm: "aes-256-gcm"; iv: string; tag: string; data: string };
type StoredRecord = { secret: unknown; [key: string]: unknown };

function keyPath(): string {
  return process.env.WALLET_KEY_FILE?.trim() || "state/wallet-master.key";
}

function masterKey(): Buffer {
  const configured = process.env.WALLET_MASTER_KEY?.trim();
  if (configured) {
    if (/^[0-9a-f]{64}$/i.test(configured)) return Buffer.from(configured, "hex");
    const base64 = Buffer.from(configured, "base64");
    if (base64.length === 32) return base64;
    if (Buffer.byteLength(configured) === 32) return Buffer.from(configured);
    throw new Error("WALLET_MASTER_KEY must contain exactly 32 bytes.");
  }
  if (existsSync(keyPath())) {
    const key = Buffer.from(readFileSync(keyPath(), "utf8").trim(), "base64");
    if (key.length !== 32) throw new Error("Stored wallet master key is invalid.");
    return key;
  }
  const key = randomBytes(32);
  mkdirSync(dirname(keyPath()), { recursive: true });
  writeFileSync(keyPath(), key.toString("base64"), { mode: 0o600 });
  return key;
}

export function encryptSecret(secret: number[]): EncryptedSecret {
  if (secret.length !== 64) throw new Error("Wallet secret keys must contain 64 bytes.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const data = Buffer.concat([cipher.update(Uint8Array.from(secret)), cipher.final()]);
  return { version: 1, algorithm: "aes-256-gcm", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

export function decryptSecret(value: unknown): number[] {
  if (Array.isArray(value)) {
    if (value.length !== 64) throw new Error("Wallet secret keys must contain 64 bytes.");
    return value as number[];
  }
  if (!value || typeof value !== "object") throw new Error("Encrypted wallet secret is invalid.");
  const box = value as Partial<EncryptedSecret>;
  if (box.version !== 1 || box.algorithm !== "aes-256-gcm" || !box.iv || !box.tag || !box.data) throw new Error("Encrypted wallet secret is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", masterKey(), Buffer.from(box.iv, "base64"));
  decipher.setAuthTag(Buffer.from(box.tag, "base64"));
  const secret = Buffer.concat([decipher.update(Buffer.from(box.data, "base64")), decipher.final()]);
  if (secret.length !== 64) throw new Error("Decrypted wallet secret is invalid.");
  return Array.from(secret);
}

export function readWalletRecords(path: string): StoredWalletRecord[] {
  const records = JSON.parse(readFileSync(path, "utf8")) as StoredRecord[];
  let migrated = false;
  const decoded = records.map((record) => {
    if (Array.isArray(record.secret)) migrated = true;
    return { ...record, secret: decryptSecret(record.secret) };
  });
  if (migrated) writeWalletRecords(path, decoded);
  return decoded;
}

export function writeWalletRecords(path: string, records: StoredWalletRecord[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const encrypted = records.map((record) => ({ ...record, secret: encryptSecret(record.secret) }));
  writeFileSync(path, JSON.stringify(encrypted, null, 2));
}
