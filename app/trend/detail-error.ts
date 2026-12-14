import { ApiNotFoundError, ApiRateLimitedError } from "@/lib/api-errors";

export type DetailErrorKind = "not-found" | "rate-limited" | "unexpected";

/** 상세 조회 실패를 화면 처리 기준으로 나눈다 — 본문과 메타데이터가 같은 기준을 쓰게 하려고 한곳에 둔다. */
export function classifyDetailError(error: unknown): DetailErrorKind {
  if (error instanceof ApiNotFoundError) return "not-found";
  if (error instanceof ApiRateLimitedError) return "rate-limited";
  return "unexpected";
}
