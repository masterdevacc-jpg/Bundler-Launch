import assert from "node:assert/strict";
import test from "node:test";
import { postgresStatus, recordLaunchMirror } from "./postgres.ts";

test("PostgreSQL mirror uses local state until DATABASE_URL is connected", async () => {
  delete process.env.DATABASE_URL;
  assert.equal(postgresStatus().configured, false);
  assert.equal(await recordLaunchMirror({ id: "job", status: "queued", mint: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }), false);
});
