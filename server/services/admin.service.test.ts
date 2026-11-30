import assert from "node:assert/strict";
import { it } from "node:test";

import { getAdminOverview } from "./admin.service.ts";

it("admin output exposes only aggregate counts and allowlisted run metadata", async () => {
  const run = { id: 5, pipeline: "collect" as const, status: "error", startedAt: new Date("2026-11-30T00:00:00Z"),
    finishedAt: null, rawSignalCount: 12, keywordCount: null,
    errorMessage: "postgres://host/private DATABASE_URL", apiCallLog: { token: "private-token" }, email: "private@example.com" };
  const response = await getAdminOverview(async () => ({ counts: { users: 3, keywords: 50, secret: "not-public" },
    latestRuns: { collect: run, popular: { ...run, id: 6, pipeline: "popular", status: "arbitrary private status" } } }));
  assert.deepEqual(response.data.counts, { users: 3, keywords: 50 });
  assert.deepEqual(response.data.latestRuns.collect, { id: 5, pipeline: "collect", status: "error",
    startedAt: "2026-11-30T00:00:00.000Z", finishedAt: null, rawSignalCount: 12, keywordCount: null });
  assert.equal(response.data.latestRuns.popular!.status, "unknown");
  const serialized = JSON.stringify(response);
  for (const value of ["DATABASE_URL", "apiCallLog", "errorMessage", "private-token", "private@example.com", "not-public"]) {
    assert.equal(serialized.includes(value), false, value);
  }
  assert.equal(response.meta.source, "db");
});

it("admin empty state differs from failed database access", async () => {
  const empty = await getAdminOverview(async () => ({ counts: { users: 0, keywords: 0 }, latestRuns: { collect: null, popular: null } }));
  assert.deepEqual(empty.data.latestRuns, { collect: null, popular: null });
  await assert.rejects(getAdminOverview(async () => { throw new Error("database is down"); }), /database is down/);
});
