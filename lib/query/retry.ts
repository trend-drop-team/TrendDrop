import { ApiError } from "@/lib/api-errors";

const MAX_SERVER_RETRIES = 1;

/**
 * 4xx(429 포함)는 같은 요청을 되풀이해도 결과가 같고, 429는 한도만 더 소모한다(#148, #155).
 * 5xx·네트워크 오류만 일시 장애일 수 있어 1회 재시도한다 — 무한정 두드려 장애 서버를 더 누르지 않는다.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failureCount < MAX_SERVER_RETRIES;
}
