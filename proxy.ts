import { isIP } from "node:net";
import { NextResponse, type NextRequest } from "next/server";

import { signClientRequest } from "./lib/backend-request";

/** 전송 계층만 담당한다. 인증·권한·레이트리밋은 백엔드가 처리한다.
 * Vercel이 덮어쓴 클라이언트 IP만 서명하여 외부 rewrite 뒤에도 사용자별 한도를 유지한다. */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) {
    if (name.startsWith("x-trenddrop-") || name.startsWith("x-td-proxy-")) headers.delete(name);
  }
  if (process.env.VERCEL) {
    const ip = request.headers.get("x-vercel-forwarded-for")?.trim();
    const path = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    const signed = ip && isIP(ip) ? signClientRequest(request.method, path, ip) : {};
    if (!signed["x-trenddrop-client-signature"]) {
      return NextResponse.json({ error: "Service unavailable" }, {
        status: 503,
        headers: { "Cache-Control": "private, no-store", "Retry-After": "60" },
      });
    }
    for (const [name, value] of Object.entries(signed)) headers.set(name, value);
  }
  // Request overrides reach the configured external rewrite; they are never response headers.
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/api/:path*" };
