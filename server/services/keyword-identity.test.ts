import assert from "node:assert/strict";
import { it } from "node:test";

import { mockDailyRows, mockKeywordDetail, mockKeywordDetailById, mockTimeline, mockWatchlist } from "../../mocks/trends/repository.ts";
import { dbFindKeywordById } from "../repositories/keyword.repository.ts";
import type { SnapshotRow } from "../repositories/shared.ts";
import { NotFoundError } from "../http/not-found.ts";
import { getKeywordDetail, getKeywordDetailById, getKeywordHistoryById, type KeywordDependencies } from "./keyword.service.ts";
import { buildDailyRows, buildTimeline } from "./trend.service.ts";

it("ID detail and history retain identity after term/slug rename without falling back to a slug", async () => {
  let keyword = { id: 77, term: "old name", slug: "old-name", firstSeenAt: new Date("2026-11-01T00:00:00Z"), category: "테크" };
  const lookedUp: number[] = [];
  const dependencies: KeywordDependencies = {
    isDbConfigured: () => true,
    requireDbUnlessMockAllowed: () => {},
    dbFindKeywordBySlug: async (slug) => slug === keyword.slug ? keyword : null,
    dbFindKeywordById: async (id) => { lookedUp.push(id); return id === keyword.id ? keyword : null; },
    dbKeywordSnapshotHistory: async () => [{ runId: 5, rank: 1, score: 90, growthRate: "+10%", velocity: "fast",
      summary: "summary", reasons: [], sourceLabel: "X", capturedAt: new Date("2026-11-30T01:00:00Z"), runAt: new Date("2026-11-30T01:00:00Z") }],
    dbKeywordContents: async () => [],
    dbKeywordRelatedTerms: async () => [],
    dbHistoryIngredients: async (id) => { assert.equal(id, 77); return { runs: [{ id: 5 }], rows: [{ runId: 5, rank: 1, score: 90 }] }; },
  };
  assert.equal((await getKeywordDetail("old-name", dependencies)).data.keywordId, 77);
  assert.equal((await getKeywordDetailById(77, dependencies)).data.slug, "old-name");
  keyword = { ...keyword, term: "renamed", slug: "new-name" };
  const renamed = await getKeywordDetailById(77, dependencies);
  assert.equal(renamed.data.keywordId, 77);
  assert.equal(renamed.data.keyword, "renamed");
  assert.equal(renamed.data.slug, "new-name");
  assert.equal((await getKeywordDetail("new-name", dependencies)).data.keywordId, 77);
  await assert.rejects(getKeywordDetail("old-name", dependencies), NotFoundError);
  assert.deepEqual((await getKeywordHistoryById(77, 24, dependencies)).data, [{ runId: 5, rank: 1, score: 90 }]);
  await assert.rejects(getKeywordDetailById(999, dependencies), NotFoundError);
  assert.deepEqual(lookedUp, [77, 77, 77, 999]);
});

it("ID repository rejects impossible int4 IDs before opening a database connection", async () => {
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 2_147_483_648]) {
    assert.equal(await dbFindKeywordById(id), null);
  }
});

it("all mock DTOs use explicit stable positive keyword IDs across changing ranks and runs", () => {
  const snapshots = mockTimeline();
  const known = new Map<string, number>();
  for (const row of [...snapshots.flatMap((snapshot) => snapshot.rows), ...mockDailyRows(), ...mockWatchlist()]) {
    assert.equal(Number.isSafeInteger(row.keywordId) && row.keywordId! > 0, true);
    const previous = known.get(row.keyword);
    if (previous !== undefined) assert.equal(row.keywordId, previous);
    known.set(row.keyword, row.keywordId!);
  }
  for (const row of snapshots.at(-1)!.rows) {
    assert.equal(mockKeywordDetail(row.slug)!.keywordId, row.keywordId);
    assert.deepEqual(mockKeywordDetailById(row.keywordId!)!.keyword, row.keyword);
  }
  assert.equal(mockKeywordDetailById(999_999), null);
});

it("database timeline and daily projections retain PK while names and ranking change", () => {
  const runs = [{ id: 1, at: new Date("2026-11-30T00:00:00Z") }, { id: 2, at: new Date("2026-11-30T01:00:00Z") }];
  const base: SnapshotRow = { runId: 1, keywordId: 203, rank: 2, score: 70, risingScore: 50, growthRate: null,
    velocity: null, summary: null, reasons: [], sourceLabel: "X", term: "old", slug: "old", category: "테크" };
  const rows = [base, { ...base, runId: 2, rank: 1, term: "new", slug: "new", score: 90 }];
  const timeline = buildTimeline(runs, rows, 30);
  assert.deepEqual(timeline.map((snapshot) => snapshot.rows[0]!.keywordId), [203, 203]);
  const daily = buildDailyRows([...runs].reverse(), rows, 30);
  assert.equal(daily[0]!.keywordId, 203);
  assert.equal(daily[0]!.keyword, "new");
  assert.equal("runId" in daily[0]!, false);
});
