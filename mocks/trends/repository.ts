/**
 * mock 폴백 소스.
 *
 * DB가 없거나 쿼리가 실패했을 때, API 계층이 내려주는 데이터를 mock(`data.ts`,
 * `timeline.ts`)에서 스펙 형태로 조립한다.
 * 12개 스냅샷을 12개 run으로 취급하므로 runId ↔ snapshot.id가 1:1 대응한다.
 */
import { slugify } from "../../lib/utils/slug.ts";
import type { CategoryRow } from "../../types/api/category.ts";
import type { HeatmapPayload } from "../../types/api/heatmap.ts";
import type { HistoryPoint, KeywordDetail } from "../../types/api/keyword.ts";
import type { TickerRow, TimelineSnapshot, TrendRow } from "../../types/api/trend.ts";
import type { WatchlistRow } from "../../types/api/watchlist.ts";

import { realtimeTrends, dailyTrends, watchItems } from "./data.ts";
import {
  getCategoryHeat,
  getTickerItems,
  snapshots as mockSnapshots,
  type RankedItem,
} from "./timeline.ts";

const detailByKeyword = new Map(realtimeTrends.map((trend) => [trend.keyword, trend]));

// Explicit identities stay unchanged when ranking, array order, and run contents change.
const MOCK_KEYWORD_IDS: Readonly<Record<string, number>> = {
  "제로슈가 아이스티": 1,
  "1박2일 근교여행": 2,
  "여름 쿨톤 메이크업": 3,
  "생산성 데스크 셋업": 4,
  "러닝 입문 챌린지": 5,
  "AI 일정관리 템플릿": 6,
  "린넨 셋업 코디": 7,
  "두바이 초콜릿": 8,
  "물광 선크림": 9,
  "캠핑 감성 조명": 10,
  "필라테스 소도구": 11,
  "제주 오름 트레킹": 12,
  "저속노화 식단": 13,
  "노이즈캔슬링 이어폰": 14,
  "스몰 웨딩 준비": 15,
  "홈트 30일 루틴": 16,
  "여름 원피스 코디": 17,
  "편의점 신상 디저트": 18,
  "미니멀 카드지갑": 19,
  "국내 호캉스 특가": 20,
  "비건 디저트": 21,
  "여름 출근룩": 22,
  "혼자 떠나는 부산": 23,
  "AI 공부 플래너": 24,
};

function mockKeywordId(keyword: string): number {
  const id = MOCK_KEYWORD_IDS[keyword];
  if (!id) throw new Error("mock keyword requires an explicit stable identity");
  return id;
}

export function mockKeywordDetailById(id: number): KeywordDetail | null {
  const keyword = Object.entries(MOCK_KEYWORD_IDS).find(([, value]) => value === id)?.[0];
  return keyword ? mockKeywordDetail(slugify(keyword)) : null;
}

function toTrendRow(item: RankedItem): TrendRow {
  const detail = detailByKeyword.get(item.keyword);

  return {
    keywordId: mockKeywordId(item.keyword),
    rank: item.rank,
    keyword: item.keyword,
    slug: slugify(item.keyword),
    category: item.category,
    previousRank: item.previousRank,
    growth: item.growth,
    velocity: item.velocity,
    score: item.score,
    risingScore: item.score,
    source: detail?.source ?? "Unknown",
    summary: detail?.summary ?? "",
    reason: detail?.reason ?? "",
    spark: item.spark,
  };
}

export function mockTimeline(): TimelineSnapshot[] {
  const latestId = mockSnapshots[mockSnapshots.length - 1]?.id ?? 0;

  return mockSnapshots.map((snapshot) => ({
    runId: snapshot.id,
    clock: snapshot.clock,
    label: snapshot.label,
    isLatest: snapshot.id === latestId,
    rows: snapshot.items.map(toTrendRow),
    ticker: getTickerItems(snapshot.id) as TickerRow[],
  }));
}

export function mockDailyRows(): TrendRow[] {
  const byKeyword = new Map(
    mockSnapshots[mockSnapshots.length - 1]?.items.map((item) => [item.keyword, item]) ?? [],
  );

  return dailyTrends.map((trend) => {
    const ranked = byKeyword.get(trend.keyword);

    return {
      keywordId: mockKeywordId(trend.keyword),
      rank: trend.rank,
      keyword: trend.keyword,
      slug: slugify(trend.keyword),
      category: trend.category,
      previousRank: trend.previousRank ?? null,
      growth: trend.growth,
      velocity: trend.velocity,
      score: ranked?.score ?? 0,
      risingScore: ranked?.score ?? 0,
      source: trend.source,
      summary: trend.summary,
      reason: trend.reason,
      spark: trend.spark ?? ranked?.spark ?? [],
    };
  });
}

export function mockCategories(): CategoryRow[] {
  const names = [...new Set(realtimeTrends.map((trend) => trend.category))];

  return [
    { name: "전체", slug: "all", sortOrder: 0 },
    ...names.map((name, index) => ({ name, slug: slugify(name), sortOrder: index + 1 })),
  ];
}

export function mockHeatmap(): HeatmapPayload {
  const latestId = mockSnapshots[mockSnapshots.length - 1]?.id ?? 0;

  const columns = mockSnapshots.map((snapshot) => ({
    runId: snapshot.id,
    clock: snapshot.clock,
    label: snapshot.label,
    isLatest: snapshot.id === latestId,
  }));

  const heatByColumn = mockSnapshots.map(
    (snapshot) => new Map(getCategoryHeat(snapshot.id).map((row) => [row.category, row.heat])),
  );

  // 행 순서 = 최신 시점 heat 내림차순 (getCategoryHeat가 이미 desc 정렬)
  const categories = getCategoryHeat(latestId).map((row) => row.category);
  const matrix = categories.map((category) =>
    heatByColumn.map((column) => column.get(category) ?? 0),
  );

  return { columns, categories, matrix };
}

export function mockHistory(slug: string): HistoryPoint[] {
  return mockSnapshots.map((snapshot) => {
    const item = snapshot.items.find((entry) => slugify(entry.keyword) === slug);
    return {
      runId: snapshot.id,
      rank: item ? item.rank : null,
      score: item ? item.score : 0,
    };
  });
}

/**
 * 상세 페이지 mock. 기존 `app/trend/page.tsx`에 하드코딩돼 있던 단일 키워드 상세를
 * 모든 키워드에 대해 생성할 수 있게 옮긴 것이다.
 */
export function mockKeywordDetail(slug: string): KeywordDetail | null {
  const latest = mockSnapshots[mockSnapshots.length - 1];
  const item = latest?.items.find((entry) => slugify(entry.keyword) === slug);
  if (!item) return null;

  const detail = detailByKeyword.get(item.keyword);
  const history = mockHistory(slug).slice(-7);

  const channels = (detail?.source ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  return {
    keywordId: mockKeywordId(item.keyword),
    rank: item.rank,
    keyword: item.keyword,
    slug,
    category: item.category,
    growth: item.growth,
    velocity: item.velocity,
    score: item.score,
    detectedAgo: "2시간 전",
    updatedAgo: "방금 전",
    summary: detail?.summary ?? "",
    reasons: channels.map((channel) => ({
      source: channel,
      text: detail?.reason ?? "SNS에서 저장·공유가 빠르게 늘고 있습니다.",
    })),
    issue: null,
    series: item.spark,
    days: mockSnapshots.slice(-history.length).map((snapshot) => snapshot.clock),
    related: [],
    keywords: [],
    channels,
    timeline: [],
  };
}

/** 워치리스트 mock — 로그인 이전 상태에서 패널이 비어 보이지 않도록 예비 키워드를 보여준다. */
export function mockWatchlist(): WatchlistRow[] {
  return watchItems.map((item, index) => ({
    id: index + 1,
    keywordId: mockKeywordId(item.keyword),
    keyword: item.keyword,
    slug: slugify(item.keyword),
    category: item.meta.split("·")[0]?.trim() ?? "기타",
    score: Number.parseInt(item.score, 10) || null,
    addedAt: "1970-01-01T00:00:00.000Z",
  }));
}
