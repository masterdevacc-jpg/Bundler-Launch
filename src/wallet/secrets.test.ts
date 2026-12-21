import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@solana/web3.js";
import test from "node:test";
import { readWalletRecords, writeWalletRecords } from "./secrets.ts";

test("wallet files migrate plaintext secrets to AES-256-GCM and remain readable", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "bundler-secret-storage-"));
  const path = join(directory, "wallets.json");
  const previousKeyFile = process.env.WALLET_KEY_FILE;
  process.env.WALLET_KEY_FILE = join(directory, "master.key");
  t.after(() => {
    if (previousKeyFile === undefined) delete process.env.WALLET_KEY_FILE;
    else process.env.WALLET_KEY_FILE = previousKeyFile;
  });
  const wallet = { address: Keypair.generate().publicKey.toBase58(), secret: Array.from(Keypair.generate().secretKey) };
  writeFileSync(path, JSON.stringify([wallet]));
  const loaded = readWalletRecords(path);
  assert.deepEqual(loaded[0].secret, wallet.secret);
  const stored = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>[];
  assert.equal(Array.isArray(stored[0].secret), false);
  assert.equal((stored[0].secret as Record<string, unknown>).algorithm, "aes-256-gcm");
  assert.deepEqual(readWalletRecords(path)[0].secret, wallet.secret);
});

test("new wallet records are encrypted before hitting disk", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "bundler-secret-write-"));
  const path = join(directory, "nested", "wallets.json");
  const previousKeyFile = process.env.WALLET_KEY_FILE;
  process.env.WALLET_KEY_FILE = join(directory, "master.key");
  t.after(() => {
    if (previousKeyFile === undefined) delete process.env.WALLET_KEY_FILE;
    else process.env.WALLET_KEY_FILE = previousKeyFile;
  });
  const secret = Array.from(Keypair.generate().secretKey);
  writeWalletRecords(path, [{ address: "wallet", secret }]);
  const raw = readFileSync(path, "utf8");
  assert.ok(!raw.includes(`"secret": [`));
  assert.deepEqual(readWalletRecords(path)[0].secret, secret);
});
