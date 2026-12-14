import { ApiError, ApiRateLimitedError, parseRetryAfter } from "@/lib/api-client";

/** 네트워크 단절·타임아웃·CORS 실패 — 서버가 상태 코드를 돌려주지 못한 경우. */
export class NetworkError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NetworkError";
  }
}

/**
 * 클라이언트용 JSON fetch. 실패를 상태 코드를 담은 에러로 던져 재시도 정책이 구분할 수 있게 한다.
 * 429는 `ApiRateLimitedError`, 그 외 non-2xx는 `ApiError`, 응답을 못 받으면 `NetworkError`.
 * 호출자가 넘긴 `signal`로 중단되면 AbortError를 그대로 던진다(네트워크 오류로 감싸지 않는다).
 */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    const reason = error instanceof Error ? error.message : "unknown error";
    throw new NetworkError(`요청 실패 (${url}): ${reason}`, { cause: error });
  }

  if (response.ok) return (await response.json()) as T;

  const message = `API request failed: ${response.status} (${url})`;
  if (response.status === 429) {
    throw new ApiRateLimitedError(message, parseRetryAfter(response.headers.get("retry-after")));
  }
  throw new ApiError(message, response.status);
}
