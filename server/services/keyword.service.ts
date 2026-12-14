import { isDbConfigured } from "../../db/index.ts";
import { requireDbUnlessMockAllowed } from "../../lib/env.ts";
import { axisLabels, kstHourKey, nowIso, relativeTime } from "../../lib/utils/date.ts";
import { mockHistory, mockKeywordDetail, mockKeywordDetailById } from "../../mocks/trends/repository.ts";
import { NotFoundError } from "../http/not-found.ts";
import {
  dbFindKeywordBySlug,
  dbFindKeywordById,
  dbKeywordIdentityById,
  dbKeywordIdentityBySlug,
  dbHistoryIngredients,
  dbKeywordContents,
  dbKeywordRelatedTerms,
  dbKeywordSnapshotHistory,
} from "../repositories/keyword.repository.ts";
import { parseReasons } from "../repositories/shared.ts";
import type { ApiResult } from "../../types/api/common.ts";
import type { HistoryPoint, KeywordDetail, KeywordIdentity } from "../../types/api/keyword.ts";

const defaultDependencies = {
  isDbConfigured, requireDbUnlessMockAllowed, dbFindKeywordBySlug, dbFindKeywordById,
  dbHistoryIngredients, dbKeywordContents, dbKeywordRelatedTerms, dbKeywordSnapshotHistory,
};
export type KeywordDependencies = typeof defaultDependencies;
type Selector = { slug: string } | { id: number };

function findKeyword(selector: Selector, dependencies: KeywordDependencies) {
  return "id" in selector ? dependencies.dbFindKeywordById(selector.id) : dependencies.dbFindKeywordBySlug(selector.slug);
}

function findMockDetail(selector: Selector) {
  return "id" in selector ? mockKeywordDetailById(selector.id) : mockKeywordDetail(selector.slug);
}

const identityDependencies = { isDbConfigured, requireDbUnlessMockAllowed, dbKeywordIdentityById, dbKeywordIdentityBySlug };
type IdentityDependencies = typeof identityDependencies;

export function getKeywordIdentityById(id: number, dependencies: IdentityDependencies = identityDependencies): Promise<ApiResult<KeywordIdentity>> {
  return readKeywordIdentity({ id }, dependencies);
}

export function getKeywordIdentityBySlug(slug: string, dependencies: IdentityDependencies = identityDependencies): Promise<ApiResult<KeywordIdentity>> {
  return readKeywordIdentity({ slug }, dependencies);
}

async function readKeywordIdentity(selector: Selector, dependencies: IdentityDependencies): Promise<ApiResult<KeywordIdentity>> {
  dependencies.requireDbUnlessMockAllowed();
  if (!dependencies.isDbConfigured()) {
    const detail = findMockDetail(selector);
    if (!detail?.keywordId) throw new NotFoundError("keyword not found");
    return { data: { keywordId: detail.keywordId, slug: detail.slug }, meta: { source: "mock", updatedAt: nowIso() } };
  }
  const identity = await ("id" in selector ? dependencies.dbKeywordIdentityById(selector.id) : dependencies.dbKeywordIdentityBySlug(selector.slug));
  if (!identity) throw new NotFoundError("keyword not found");
  return { data: identity, meta: { source: "db", updatedAt: nowIso() } };
}

/** Legacy slugs retain their original meaning, even when they consist only of digits. */
export function getKeywordDetail(slug: string, dependencies: KeywordDependencies = defaultDependencies): Promise<ApiResult<KeywordDetail>> {
  return readKeywordDetail({ slug }, dependencies);
}

export function getKeywordDetailById(id: number, dependencies: KeywordDependencies = defaultDependencies): Promise<ApiResult<KeywordDetail>> {
  return readKeywordDetail({ id }, dependencies);
}

async function readKeywordDetail(selector: Selector, dependencies: KeywordDependencies): Promise<ApiResult<KeywordDetail>> {
  dependencies.requireDbUnlessMockAllowed();

  if (!dependencies.isDbConfigured()) {
    const detail = findMockDetail(selector);
    if (!detail) throw new NotFoundError("keyword not found");
    return { data: detail, meta: { source: "mock", updatedAt: nowIso() } };
  }

  const keyword = await findKeyword(selector, dependencies);
  if (!keyword) throw new NotFoundError("keyword not found");

  const history = await dependencies.dbKeywordSnapshotHistory(keyword.id);
  const latest = history[0];
  if (!latest) throw new NotFoundError("snapshot not found");

  // history는 최신 → 과거 순이므로 차트용으로 뒤집는다.
  // 같은 시간 버킷에 랭킹 run이 여러 번 돌면(#91) 같은 시각이 두 번 찍힌다 — 시간당 최신 run 하나만 남긴다(#125).
  const seenHours = new Set<string>();
  const chronological = history
    .filter((row) => {
      const key = kstHourKey(row.runAt);
      if (seenHours.has(key)) return false;
      seenHours.add(key);
      return true;
    })
    .reverse();
  const now = latest.runAt;

  const [contents, relatedTerms] = await Promise.all([
    dependencies.dbKeywordContents(keyword.id),
    dependencies.dbKeywordRelatedTerms(keyword.id),
  ]);

  const reasons = parseReasons(latest.reasons);
  const channels = [
    ...new Set([
      ...reasons.map((reason) => reason.source),
      ...(latest.sourceLabel ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ]),
  ];

  const data: KeywordDetail = {
    keywordId: keyword.id,
    rank: latest.rank ?? 0,
    keyword: keyword.term,
    slug: keyword.slug,
    category: keyword.category ?? "기타",
    growth: latest.growthRate ?? "-",
    velocity: latest.velocity ?? "-",
    score: latest.score ?? 0,
    detectedAgo: relativeTime(keyword.firstSeenAt, now),
    updatedAgo: relativeTime(latest.capturedAt, now),
    summary: latest.summary ?? "",
    reasons,
    issue: reasons[0]?.issue ?? null,
    // 점수는 이미 0~100이다. 최소~최대로 늘리면 91 → 88 같은 작은 하락이 0까지 떨어진 것처럼 보여서(#125) 그대로 쓴다.
    series: chronological.map((row) => Math.max(0, Math.min(100, Math.round(row.score ?? 0)))),
    days: axisLabels(chronological.map((row) => row.runAt), now),
    related: contents.map((content) => ({
      platform: content.kind === "news" ? "news" : (content.source ?? content.kind),
      title: content.title,
      metric: content.metricLabel ?? "",
      kind: content.kind,
      url: content.url,
      thumbnailUrl: content.thumbnailUrl,
      // 4.1절 excerpt 컬럼이 스키마에 추가되기 전까지는 채울 데이터가 없다.
      excerpt: null,
      publisher: content.kind === "news" ? content.source : null,
      publishedAt: content.publishedAt ? content.publishedAt.toISOString() : null,
    })),
    keywords: relatedTerms,
    channels,
    // 4.2절 trend_events 테이블이 추가되기 전까지는 빈 배열 — 화면이 합성 데이터로 대체한다.
    timeline: [],
  };

  return { data, meta: { source: "db", updatedAt: nowIso() } };
}

export function getKeywordHistory(slug: string, windowHours: number, dependencies: KeywordDependencies = defaultDependencies): Promise<ApiResult<HistoryPoint[]>> {
  return readKeywordHistory({ slug }, windowHours, dependencies);
}

export function getKeywordHistoryById(id: number, windowHours: number, dependencies: KeywordDependencies = defaultDependencies): Promise<ApiResult<HistoryPoint[]>> {
  return readKeywordHistory({ id }, windowHours, dependencies);
}

async function readKeywordHistory(selector: Selector, windowHours: number, dependencies: KeywordDependencies): Promise<ApiResult<HistoryPoint[]>> {
  dependencies.requireDbUnlessMockAllowed();

  if (!dependencies.isDbConfigured()) {
    const detail = findMockDetail(selector);
    if (!detail) throw new NotFoundError("keyword not found");
    const points = mockHistory(detail.slug);
    if (points.every((point) => point.rank === null)) {
      throw new NotFoundError("keyword not found");
    }
    return { data: points, meta: { source: "mock", updatedAt: nowIso(), windowHours } };
  }

  const keyword = await findKeyword(selector, dependencies);
  if (!keyword) throw new NotFoundError("keyword not found");

  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000);
  const { runs, rows } = await dependencies.dbHistoryIngredients(keyword.id, since);
  const byRun = new Map(rows.map((row) => [row.runId, row]));

  // 해당 시점에 순위권 밖이면 rank: null — 이탈 구간을 차트에서 끊어 그리기 위함.
  // 창 안에 run이 없으면(방금 진입한 키워드 등) 빈 배열 — 정상 상태이지 에러가 아니다.
  const data: HistoryPoint[] = runs.map((run) => {
    const row = byRun.get(run.id);
    return { runId: run.id, rank: row?.rank ?? null, score: row?.score ?? 0 };
  });

  return { data, meta: { source: "db", updatedAt: nowIso(), windowHours } };
}
