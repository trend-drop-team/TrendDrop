import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy.ts";
import { decodeSlugParam, keywordApiPath, trendPath, validKeywordId } from "./keyword-url.ts";

test("ID URL은 숫자 legacy slug와 충돌하지 않고 구 DTO는 기존 주소를 보존한다", () => {
  assert.equal(trendPath("123", 7), "/trend/id/7");
  assert.equal(trendPath("123"), "/trend/123");
  assert.equal(keywordApiPath("123"), "/api/keywords/123");
  assert.equal(keywordApiPath("changed", 7), "/api/keywords/id/7");
  assert.equal(trendPath("a b/c", Number.NaN), "/trend/a%20b%2Fc");
  assert.equal(validKeywordId(2_147_483_647), true);
  assert.equal(validKeywordId(2_147_483_648), false);
});

test("인코딩 상태가 다른 라우트 slug도 같은 API 경로 하나로 모인다 (#165)", () => {
  const slug = "여름-쿨톤-메이크업";
  const encoded = encodeURIComponent(slug);
  assert.equal(keywordApiPath(decodeSlugParam(encoded)), `/api/keywords/${encoded}`);
  assert.equal(keywordApiPath(decodeSlugParam(slug)), `/api/keywords/${encoded}`);
  assert.equal(decodeSlugParam("%E0%A4%A"), "%E0%A4%A", "잘못된 인코딩은 던지지 않는다");
});

test("legacy 텍스트·숫자·id 이미지 주소는 query를 유지한 정확한301이며 없는ID는 prestream404다", async () => {
  const originalFetch = globalThis.fetch;
  const originalOrigin = process.env.API_ORIGIN;
  process.env.API_ORIGIN = "https://backend.example";
  const seen: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input); seen.push(url);
    if (url.endsWith("/id/999")) return Response.json({ error: "not found" }, { status: 404 });
    return Response.json({ data: { keywordId: 7, slug: "changed" } });
  };
  try {
    for (const legacy of ["old-text", "123", "%ED%95%9C%EA%B8%80"]) {
      const response = await proxy(new NextRequest(`https://web.example/trend/${legacy}?back=%2Fexplore`));
      assert.equal(response.status, 301);
      assert.equal(response.headers.get("location"), "https://web.example/trend/id/7?back=%2Fexplore");
    }
    assert.ok(seen.some(url => url.endsWith("/api/keyword-identity/slug/123")), "숫자는 기존 slug 조회로 해석한다");
    const image = await proxy(new NextRequest("https://web.example/trend/id/opengraph-image?x=1"));
    assert.equal(image.status, 301);
    assert.equal(image.headers.get("location"), "https://web.example/trend/id/7/opengraph-image?x=1");
    assert.equal(seen.at(-1), "https://backend.example/api/keyword-identity/slug/id", "id는 기존 slug 의미다");
    const repeated = await proxy(new NextRequest("https://web.example/trend/old-text?another=1"));
    assert.equal(repeated.status, 301);
    assert.equal(seen.filter(url => url.endsWith("/slug/old-text")).length, 1, "같은identity의60초memo는query가달라도재사용한다");
    const beforeUnknown = seen.length;
    assert.equal((await proxy(new NextRequest("https://web.example/trend/id/2147483648"))).status, 404);
    assert.equal((await proxy(new NextRequest("https://web.example/trend/id/7/bot/arbitrary"))).status, 404);
    assert.equal((await proxy(new NextRequest("https://web.example/trend/old-text/opengraph-image/a/b"))).status, 404);
    assert.equal(seen.length, beforeUnknown, "지원하지 않는 경로는 백엔드 조회를 하지 않는다");
    assert.equal((await proxy(new NextRequest("https://web.example/trend/id/999"))).status, 404);
    assert.equal((await proxy(new NextRequest("https://web.example/trend/id/0"))).status, 404);
    const ok = await proxy(new NextRequest("https://web.example/trend/id/7"));
    assert.equal(ok.headers.get("x-middleware-next"), "1");
    assert.equal((await proxy(new NextRequest("https://web.example/trend/123", { method: "POST" }))).headers.get("location"), null);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalOrigin === undefined) delete process.env.API_ORIGIN; else process.env.API_ORIGIN = originalOrigin;
  }
});

test("관리자 웹 경계는 backend권한 없이는404이며 쿠키 권한 조회를 공유 캐시하지 않는다", async () => {
  const originalFetch = globalThis.fetch;
  let allowed = false;
  globalThis.fetch = async (_input, init) => {
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).get("cookie"), "td-session=signed");
    return Response.json({ data: { canViewDocs: allowed } });
  };
  try {
    const request = () => new NextRequest("https://web.example/admin", { headers: { cookie: "td-session=signed" } });
    assert.equal((await proxy(request())).status, 404);
    allowed = true;
    assert.equal((await proxy(request())).headers.get("x-middleware-next"), "1");
  } finally { globalThis.fetch = originalFetch; }
});
