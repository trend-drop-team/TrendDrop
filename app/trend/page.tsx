import { notFound, redirect } from "next/navigation";

import RateLimitedNotice from "@/app/rate-limited-notice";
import { ApiRateLimitedError, fetchApi } from "@/lib/api-client";
import { trendPath } from "@/lib/keyword-url";
import type { ApiResult } from "@/types/api/common";
import type { TrendRow } from "@/types/api/trend";

// 빌드 타임 프리렌더 금지 — 프리렌더로 돌리면 빌드가 백엔드 가동 여부에 묶인다.
// 데이터 캐시는 fetchApi가 맡는다.
export const dynamic = "force-dynamic";

async function loadTopTrend() {
  try {
    return (await fetchApi<ApiResult<TrendRow[]>>("/api/trends?limit=1")).data[0];
  } catch (error) {
    if (error instanceof ApiRateLimitedError) return error;
    throw error;
  }
}

/**
 * slug 없는 `/trend`는 현재 1위 키워드 상세로 넘긴다.
 * 상세 화면 자체는 `/trend/[slug]`가 담당한다.
 */
export default async function TrendIndexPage() {
  const top = await loadTopTrend();
  // 이 경로는 곧바로 상세로 넘기기만 해서 보여줄 캐시가 없다.
  if (top instanceof ApiRateLimitedError) {
    return <RateLimitedNotice cacheKey={null} retryAfterSeconds={top.retryAfterSeconds} />;
  }

  if (!top) notFound();

  redirect(trendPath(top.slug, top.keywordId));
}
