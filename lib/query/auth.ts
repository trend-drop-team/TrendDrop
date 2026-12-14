import { ApiError } from "@/lib/api-client";
import { AUTH_STALE_TIME } from "@/lib/query/config";
import { fetchJson } from "@/lib/query/fetch-json";
import { queryKeys } from "@/lib/query/keys";

export type AuthUser = { name?: string | null; email: string };

/** 인증 API 주소. 비어 있으면 로그인 기능이 없는 배포이므로 호출하지 않는다. */
export function authApiBase(): string | undefined {
  return process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
}

/** 헤더와 로그인 화면이 같은 키로 공유하는 로그인 상태 쿼리. 로그인 안 됨은 null. */
export function authMeQuery(apiBase: string | undefined) {
  return {
    queryKey: queryKeys.authMe,
    queryFn: async (): Promise<AuthUser | null> => {
      try {
        const payload = await fetchJson<{ data?: AuthUser }>(`${apiBase}/api/auth/me`, { credentials: "include" });
        return payload.data ?? null;
      } catch (error) {
        // 401은 장애가 아니라 "로그인 안 됨"이라는 정상 응답이다.
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    // 비로그인 결과는 캐시에 오래 두지 않는다 — 로그인 직후 이동에서 낡은 "로그인 전"이 남지 않게.
    staleTime: (query: { state: { data: AuthUser | null | undefined } }) => (query.state.data ? AUTH_STALE_TIME : 0),
    refetchOnWindowFocus: true,
    enabled: Boolean(apiBase),
  };
}
