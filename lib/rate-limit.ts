import { NextResponse } from "next/server";

import {
  checkRateLimit,
  clientIp,
  HEAVY_READ_RATE_LIMIT,
  READ_RATE_LIMIT,
  READ_RATE_LIMIT_WINDOW_MS,
  type RateLimitResult,
} from "./rate-limit-core";

export {
  checkRateLimit,
  clientIp,
  HEAVY_READ_RATE_LIMIT,
  READ_RATE_LIMIT,
  READ_RATE_LIMIT_WINDOW_MS,
  type RateLimitResult,
};

/**
 * DB를 직접 조회하는 공개 GET 라우트 공용 레이트리밋(#118). 라우트별로 흩어진 동일한
 * checkRateLimit 호출/429 응답 조립을 한 곳으로 모은다. 허용되면 null, 초과하면 429
 * NextResponse를 돌려준다.
 *
 * Next Route Handler 전용 — NextResponse를 쓰므로 Express 백엔드(backend/server.ts)는
 * 대신 lib/rate-limit-core.ts를 직접 import한다.
 */
export function enforceReadRateLimit(request: Request, routeKey: string): NextResponse | null {
  const result = checkRateLimit(`read:${routeKey}:${clientIp(request)}`, READ_RATE_LIMIT, READ_RATE_LIMIT_WINDOW_MS);
  if (result.allowed) return null;

  return NextResponse.json(
    { error: "too many requests" },
    { status: 429, headers: { "retry-after": String(result.retryAfterSeconds) } }
  );
}
