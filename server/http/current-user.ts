import { cookies } from "next/headers";
import { cache } from "react";

import { apiUrl } from "../../lib/api-url.ts";
import { signBackendRequest } from "../../lib/backend-request.ts";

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
