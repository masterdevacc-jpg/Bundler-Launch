import assert from "node:assert/strict";
import test from "node:test";
import { withFailover } from "./failover.ts";

test("RPC failover uses standby only after a primary failure", async () => {
  const calls: string[] = [];
  const primary = {
    request: async (value: string) => { calls.push(`primary:${value}`); throw new Error("primary offline"); },
    immediate: (value: string) => `primary:${value}`,
  };
  const standby = {
    request: async (value: string) => { calls.push(`standby:${value}`); return `ok:${value}`; },
    immediate: (value: string) => `standby:${value}`,
  };
  const connection = withFailover(primary, standby);
  assert.equal(await connection.request("slot"), "ok:slot");
  assert.deepEqual(calls, ["primary:slot", "standby:slot"]);
  assert.equal(connection.immediate("sync"), "primary:sync");
});

test("successful primary calls do not duplicate on standby", async () => {
  let standbyCalls = 0;
  const primary = { request: async () => "primary-ok" };
  const standby = { request: async () => { standbyCalls++; return "standby-ok"; } };
  assert.equal(await withFailover(primary, standby).request(), "primary-ok");
  assert.equal(standbyCalls, 0);
});
