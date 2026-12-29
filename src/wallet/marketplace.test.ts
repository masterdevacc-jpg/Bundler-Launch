import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createProductWallet, listProductWallets } from "./registry.ts";
import { listMarketplaceWallets, purchaseMarketplaceWallet } from "./marketplace.ts";

test("aged-wallet marketplace lists and sells only matured warm wallets", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "bundler-marketplace-"));
  const previous = { registry: process.env.WALLET_REGISTRY_STATE, warm: process.env.WARM_STATE, key: process.env.WALLET_KEY_FILE };
  process.env.WALLET_REGISTRY_STATE = join(directory, "wallets.json");
  process.env.WARM_STATE = join(directory, "warm.json");
  process.env.WALLET_KEY_FILE = join(directory, "master.key");
  t.after(() => {
    for (const [name, value] of [["WALLET_REGISTRY_STATE", previous.registry], ["WARM_STATE", previous.warm], ["WALLET_KEY_FILE", previous.key]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const wallet = createProductWallet("Aged wallet", "Inventory");
  assert.equal(listMarketplaceWallets().length, 0);
  const old = Date.now() - 5 * 86_400_000;
  writeFileSync(process.env.WARM_STATE!, JSON.stringify({
    [wallet.address]: Array.from({ length: 3 }, (_, index) => ({ id: `action-${index}`, type: "dust", dueTs: old, amount: 1000, done: true, signature: `signature-${index}` })),
  }));
  const inventory = listMarketplaceWallets();
  assert.equal(inventory.length, 1);
  assert.equal(inventory[0].ageDays, 5);
  assert.equal(inventory[0].completedActions, 3);
  const purchased = purchaseMarketplaceWallet(wallet.address);
  assert.equal(purchased.secret.length, 64);
  assert.equal(listMarketplaceWallets().length, 1);
  assert.equal(listProductWallets().length, 1);
  const reused = purchaseMarketplaceWallet(wallet.address);
  assert.deepEqual(reused, purchased);
});
