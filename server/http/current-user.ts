import { cookies } from "next/headers";
import { cache } from "react";

import { apiUrl } from "../../lib/api-url.ts";
import { signBackendRequest } from "../../lib/backend-request.ts";

/** 개인 응답은 쿠키를 전달하고 공유 캐시에서 제외한다. 실패를 빈 정상 데이터로 바꾸지 않는다. */
export async function fetchCurrentUserData<T>(path: string): Promise<{ data: T } | null> {
  const session = (await cookies()).get("td-session")?.value;
  if (!session) return null;
  const response = await fetch(apiUrl(path), {
    headers: { ...signBackendRequest("GET", path), cookie: `td-session=${session}` },
    cache: "no-store", signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error("관리자 데이터를 불러오지 못했습니다");
  return response.json() as Promise<{ data: T }>;
}

/** 권한 정본은 백엔드다. Next는 세션을 해독하거나 DB에 접근하지 않는다. */
export const currentUserCanViewDocs = cache(async function currentUserCanViewDocs(): Promise<boolean> {
  const session = (await cookies()).get("td-session")?.value;
  if (!session) return false;
  const path = "/api/auth/permissions";
  try {
    const response = await fetch(apiUrl(path), {
      headers: { ...signBackendRequest("GET", path), cookie: `td-session=${session}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return false;
    const result = await response.json() as { data?: { canViewDocs?: unknown } };
    return result.data?.canViewDocs === true;
  } catch {
    return false;
  }
});
