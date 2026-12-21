import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import test from "node:test";
import { newAutomationJob, parseAutomationConfig } from "../automation/policy.ts";
import { readWalletPortfolio } from "./analytics.ts";

test("wallet portfolio combines holdings shape with automation performance", async (t) => {
  const previous = process.env.WEB_SIMULATION;
  process.env.WEB_SIMULATION = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.WEB_SIMULATION;
    else process.env.WEB_SIMULATION = previous;
  });
  const wallet = Keypair.generate().publicKey.toBase58();
  const mint = Keypair.generate().publicKey.toBase58();
  const job = newAutomationJob("buy", parseAutomationConfig({ kind: "autoBuy", mint, walletAddress: wallet }));
  job.actions = 1;
  job.lastActionAt = 10;
  const portfolio = await readWalletPortfolio(wallet, [job]);
  assert.equal(portfolio.solLamports, "0");
  assert.deepEqual(portfolio.holdings, []);
  assert.equal(portfolio.performance.jobs, 1);
  assert.equal(portfolio.performance.actions, 1);
});
