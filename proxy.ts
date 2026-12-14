import { isIP } from "node:net";
import { NextResponse, type NextRequest } from "next/server";

import { signClientRequest } from "./lib/backend-request";
import { trendPath, validKeywordId } from "./lib/keyword-url";
import { backendOrigin } from "./lib/api-url";
import { IdentityLookupError, PublicKeywordIdentityCache } from "./lib/public-keyword-identity";

const publicIdentities = new PublicKeywordIdentityCache();

/** 전송 계층만 담당한다. 인증·권한·레이트리밋은 백엔드가 처리한다.
 * Vercel이 덮어쓴 클라이언트 IP만 서명하여 외부 rewrite 뒤에도 사용자별 한도를 유지한다. */
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/trend/")) return trendProxy(request);
  if (request.nextUrl.pathname === "/admin" || request.nextUrl.pathname.startsWith("/admin/")) return adminProxy(request);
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

async function trendProxy(request: NextRequest) {
  if (!["GET", "HEAD"].includes(request.method)) return NextResponse.next();
  const segments = request.nextUrl.pathname.split("/").filter(Boolean);
  // `id` was a valid legacy slug: its image URL must be considered before the ID namespace.
  const metadataSuffix = (index: number) => segments.length === index ||
    (segments.length === index + 1 && /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(segments[index]!));
  const legacyImage = segments[2] === "opengraph-image" && metadataSuffix(3);
  const canonical = segments[1] === "id" && !legacyImage &&
    (segments.length === 3 || (segments[3] === "opengraph-image" && metadataSuffix(4)));
  if (!canonical && segments.length !== 2 && !legacyImage) return new NextResponse("Not found", { status: 404 });
  try {
    let path: string;
    if (canonical) {
      const id = segments[2]!;
      if (!/^[1-9]\d*$/.test(id) || !validKeywordId(Number(id))) return new NextResponse("Not found", { status: 404 });
      path = `/api/keyword-identity/id/${id}`;
    } else {
      // Decode once only. Re-encode for API URL construction, preserving numeric legacy slugs.
      path = `/api/keyword-identity/slug/${encodeURIComponent(decodeURIComponent(segments[1]!))}`;
    }
    const identity = await publicIdentities.get(backendOrigin(), path);
    if (canonical) return NextResponse.next();
    const destination = request.nextUrl.clone();
    destination.pathname = trendPath(identity.slug, identity.keywordId) + (legacyImage ? `/${segments.slice(2).join("/")}` : "");
    return NextResponse.redirect(destination, 301);
  } catch (error) {
    if (error instanceof URIError) return new NextResponse("Invalid URL", { status: 400 });
    if (error instanceof IdentityLookupError && error.status === 404) return new NextResponse("Not found", { status: 404 });
    return new NextResponse("Service unavailable", { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
  }
}

async function adminProxy(request: NextRequest) {
  try {
    const { apiUrl } = await import("./lib/api-url");
    const response = await fetch(apiUrl("/api/auth/permissions"), {
      headers: { cookie: request.headers.get("cookie") ?? "" }, cache: "no-store", signal: AbortSignal.timeout(5_000),
    });
    const payload = response.ok ? await response.json() as { data?: { canViewDocs?: boolean } } : null;
    if (payload?.data?.canViewDocs === true) return NextResponse.next();
    return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return new NextResponse("Service unavailable", { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}

export const config = { matcher: ["/api/:path*", "/trend/:path*", "/admin/:path*"] };
