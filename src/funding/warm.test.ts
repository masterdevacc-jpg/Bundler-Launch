import assert from "node:assert/strict";
import test from "node:test";
import { planWallet } from "./warm.ts";
import { personaTokenMint, planPersonaWallet } from "./warmPlanning.ts";

const DAY_MS = 86_400_000;

test("trader personas use distinct token routes and retain one mint per wallet", () => {
  for (const persona of ["Organic Trader", "Memecoin Degen", "DeFi Farmer"] as const) {
    assert.notEqual(personaTokenMint(persona, "a"), personaTokenMint(persona, "b"));
    const actions = planPersonaWallet(persona, "b");
    const swaps = actions.filter((action) => action.type === "swap");
    assert.ok(swaps.length > 0);
    assert.ok(swaps.every((action) => action.mint === personaTokenMint(persona, "b")));
  }
});

test("proprietary warmer schedules varied persistent activity within safe bounds", () => {
  for (let sample = 0; sample < 200; sample++) {
    const before = Date.now();
    const actions = planWallet();
    const after = Date.now();
    assert.ok(actions.length >= 3 && actions.length <= 10, `action count ${actions.length}`);
    const firstBatch = Math.max(1, Math.ceil(actions.length / 3));
    assert.equal(actions.filter((action) => action.type === "swap").length, 1);
    assert.equal(new Set(actions.map((action) => action.id)).size, actions.length);
    actions.forEach((action, index) => {
      if (index < firstBatch) assert.ok(action.dueTs >= before && action.dueTs <= after);
      else {
        assert.ok(action.dueTs >= before, "later activity is not scheduled in the past");
        assert.ok(action.dueTs <= after + 14 * DAY_MS, "later activity stays within the randomized four-to-fourteen-day window");
      }
      if (action.type === "swap") assert.ok(action.amount >= 2_000_000 && action.amount <= 8_000_000);
      if (action.type === "dust") assert.ok(action.amount >= 1_000 && action.amount <= 50_000);
      if (action.type === "sol-transfer") {
        assert.ok(action.amount >= 200_000 && action.amount <= 2_000_000);
        assert.ok(action.to);
      }
    });
  }
});
