import assert from "node:assert/strict";
import { test } from "node:test";
import { IdentityLookupError, PublicKeywordIdentityCache } from "./public-keyword-identity";

test("공개identity memo는 동시요청을 합치고60초만 보관하며 origin을 분리하고 용량을 제한한다", async () => {
  let now = 0;
  let calls = 0;
  const request: typeof fetch = async (_url, init) => {
    calls += 1;
    assert.equal(new Headers(init?.headers).get("cookie"), null);
    await Promise.resolve();
    return Response.json({ data: { keywordId: 1, slug: "keyword" } });
  };
  const memo = new PublicKeywordIdentityCache(request, () => now, 2);
  const path = "/api/keyword-identity/id/1";
  const [first, second] = await Promise.all([memo.get("https://a.example", path), memo.get("https://a.example", path)]);
  assert.equal(calls, 1);
  first.slug = "mutated";
  assert.equal(second.slug, "keyword");
  now = 59_999;
  assert.equal((await memo.get("https://a.example", path)).slug, "keyword");
  assert.equal(calls, 1);
  now = 60_000;
  await memo.get("https://a.example", path);
  assert.equal(calls, 2);
  await memo.get("https://b.example", path);
  assert.equal(calls, 3);
  await memo.get("https://c.example", path);
  await memo.get("https://a.example", path);
  assert.equal(calls, 5, "세번째 origin이 들어오면 가장 오래된 항목을 밀어낸다");
});

test("identity404·장애·잘못된응답은 캐시하지 않으며 조회대상은 public identity만 허용한다", async () => {
  for (const response of [Response.json({}, { status: 404 }), Response.json({}, { status: 500 }), Response.json({ data: { keywordId: 0, slug: "bad" } })]) {
    let calls = 0;
    const memo = new PublicKeywordIdentityCache(async () => { calls += 1; return response.clone(); });
    for (let i = 0; i < 2; i += 1) await assert.rejects(memo.get("https://api.example", "/api/keyword-identity/id/1"), IdentityLookupError);
    assert.equal(calls, 2);
    await assert.rejects(memo.get("https://api.example", "/api/auth/permissions"), IdentityLookupError);
    assert.equal(calls, 2);
  }
});
