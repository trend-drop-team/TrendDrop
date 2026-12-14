import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { ApiError } from "@/lib/api-client";

import { authMeQuery } from "./auth";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function respondWith(status: number, body: unknown) {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("로그인돼 있으면 사용자 정보를 돌려준다", async () => {
  respondWith(200, { data: { name: "테스터", email: "tester@example.com" } });
  assert.deepEqual(await authMeQuery("http://api.test").queryFn(), { name: "테스터", email: "tester@example.com" });
});

test("401은 오류가 아니라 비로그인(null)이다", async () => {
  respondWith(401, { error: "unauthorized" });
  assert.equal(await authMeQuery("http://api.test").queryFn(), null);
});

test("5xx는 비로그인으로 덮지 않고 던진다 — 직전 표시를 유지하고 재시도 정책에 맡긴다", async () => {
  respondWith(503, { error: "down" });
  await assert.rejects(authMeQuery("http://api.test").queryFn(), (error) => error instanceof ApiError && error.status === 503);
});

test("인증 API 주소가 없으면 쿼리를 실행하지 않는다", () => {
  assert.equal(authMeQuery(undefined).enabled, false);
});

test("비로그인 결과는 바로 낡은 것으로 보고, 로그인 결과만 캐시한다", () => {
  const { staleTime } = authMeQuery("http://api.test");
  assert.equal(staleTime({ state: { data: null } }), 0);
  assert.ok(staleTime({ state: { data: { email: "tester@example.com" } } }) > 0);
});
