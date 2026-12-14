/**
 * API 오류 타입. 브라우저에서도 쓰이므로 서버 전용 모듈(lib/backend-request.ts의 node:crypto·node:net)을
 * 끌어오지 않도록 lib/api-client.ts와 분리해 둔다.
 */

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/**
 * 대상이 없다 — 장애가 아니라 정상적인 답이다.
 * 화면은 이걸 잡아 `notFound()`로 보낸다(에러 바운더리로 새지 않게).
 */
export class ApiNotFoundError extends ApiError {
  constructor(message = "not found") {
    super(message, 404);
    this.name = "ApiNotFoundError";
  }
}

/**
 * 백엔드 레이트리밋(429) — 장애가 아니라 일시적 제한이다.
 * 화면은 이걸 잡아 서버 장애 문구 대신 "잠시 후 다시" 안내를 보여준다.
 */
export class ApiRateLimitedError extends ApiError {
  readonly retryAfterSeconds: number | null;

  constructor(message: string, retryAfterSeconds: number | null) {
    super(message, 429);
    this.name = "ApiRateLimitedError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** `Retry-After`가 0 이상 정수 초일 때만 쓴다. HTTP-date 형식은 시계 차이 때문에 믿지 않고 null로 둔다. */
export function parseRetryAfter(value: string | null): number | null {
  const raw = value?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}
