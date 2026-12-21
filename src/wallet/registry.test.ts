import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProductWallet, exportProductWallet, importProductWallet, listProductWallets, updateProductWallet } from "./registry.ts";

test("product wallets support create, metadata, export, and import without listing secrets", (t) => {
  const previous = process.env.WALLET_REGISTRY_STATE;
  process.env.WALLET_REGISTRY_STATE = join(mkdtempSync(join(tmpdir(), "bundler-wallets-")), "wallets.json");
  t.after(() => {
    if (previous === undefined) delete process.env.WALLET_REGISTRY_STATE;
    else process.env.WALLET_REGISTRY_STATE = previous;
  });

  const created = createProductWallet("Launch wallet", "Team A");
  assert.equal(created.name, "Launch wallet");
  assert.equal(created.group, "Team A");
  assert.equal("secret" in created, false);
  assert.equal(listProductWallets().length, 1);
  assert.equal("secret" in listProductWallets()[0], false);
  const stored = JSON.parse(readFileSync(process.env.WALLET_REGISTRY_STATE!, "utf8")) as Record<string, unknown>[];
  assert.equal((stored[0].secret as Record<string, unknown>).algorithm, "aes-256-gcm");

  const exported = exportProductWallet(created.address);
  assert.equal(exported.secret.length, 64);
  const renamed = updateProductWallet(created.address, "Renamed wallet");
  assert.equal(renamed.name, "Renamed wallet");
  assert.equal(renamed.group, "Team A");

  assert.throws(() => importProductWallet(exported.secret), /already imported/);
  assert.throws(() => importProductWallet([1, 2, 3]), /64-byte wallet secret/);
});
