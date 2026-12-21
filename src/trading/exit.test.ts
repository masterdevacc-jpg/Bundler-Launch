import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import test from "node:test";
import { exitConfigs } from "./exit.ts";

const mint = Keypair.generate().publicKey.toBase58();
const wallets = [Keypair.generate().publicKey.toBase58(), Keypair.generate().publicKey.toBase58()];

test("staggered group exits use separate jobs and randomized 60–240 second starts", () => {
  const configs = exitConfigs(wallets, { mint, percent: 50 }, () => 0.5);
  assert.equal(configs.length, 2);
  configs.forEach((config, index) => {
    assert.equal(config.kind, "autoSell");
    assert.equal(config.sellPercent, 50);
    assert.equal(config.walletAddress, wallets[index]);
    assert.equal(config.startDelaySeconds, 150);
    assert.equal(config.maxActions, 1);
  });
});

test("single-wallet and immediate nuke exits honor wallet and timing", () => {
  const single = exitConfigs(wallets, { mint, percent: 100, walletAddress: wallets[1] });
  assert.equal(single.length, 1);
  assert.equal(single[0].walletAddress, wallets[1]);
  assert.ok(single[0].startDelaySeconds >= 60 && single[0].startDelaySeconds <= 240);
  const nuke = exitConfigs(wallets, { mint, percent: 100, mode: "nuke" });
  assert.equal(nuke.length, 2);
  assert.equal(nuke[0].startDelaySeconds, 0);
  assert.equal(nuke[1].startDelaySeconds, 0);
});
