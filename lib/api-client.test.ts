import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { ApiError, ApiNotFoundError, ApiRateLimitedError, fetchApi } from "./api-client.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function stubFetch(status: number, headers: Record<string, string> = {}, body: unknown = { error: "x" }) {
  globalThis.fetch = async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
}

test("429 + Retry-After 정수 초 → ApiRateLimitedError, retryAfterSeconds 반영 (#148)", async () => {
  stubFetch(429, { "Retry-After": "30" });
  await assert.rejects(fetchApi("/api/x"), (error: unknown) => {
    assert.ok(error instanceof ApiRateLimitedError);
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterSeconds, 30);
    assert.equal(error.name, "ApiRateLimitedError");
    return true;
  });
});

test("429 + Retry-After 없음 → retryAfterSeconds null", async () => {
  stubFetch(429);
  await assert.rejects(fetchApi("/api/x"), (error: unknown) => {
    assert.ok(error instanceof ApiRateLimitedError);
    assert.equal(error.retryAfterSeconds, null);
    return true;
  });
});

test("429 + Retry-After가 HTTP-date → retryAfterSeconds null", async () => {
  stubFetch(429, { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" });
  await assert.rejects(fetchApi("/api/x"), (error: unknown) => {
    assert.ok(error instanceof ApiRateLimitedError);
    assert.equal(error.retryAfterSeconds, null);
    return true;
  });
});

test("429도 ApiError이므로 기존 호출부와 호환된다", async () => {
  stubFetch(429, { "Retry-After": "5" });
  await assert.rejects(fetchApi("/api/x"), (error: unknown) => error instanceof ApiError);
});

test("500은 ApiRateLimitedError가 아닌 일반 ApiError", async () => {
  stubFetch(500);
  await assert.rejects(fetchApi("/api/x"), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.ok(!(error instanceof ApiRateLimitedError));
    assert.equal(error.status, 500);
    return true;
  });
});

test("404는 ApiNotFoundError", async () => {
  stubFetch(404);
  await assert.rejects(fetchApi("/api/x"), (error: unknown) => error instanceof ApiNotFoundError);
});


test("운영 SSR 자격증명이 없거나 짧으면 사용자 IP 예산으로 폴백하지 않고 요청 전에503 처리한다", async () => {
  const previousSecret = process.env.BACKEND_PROXY_SECRET;
  const previousMode = process.env.NODE_ENV;
  const env = process.env as Record<string, string | undefined>;
  const originalFetch = globalThis.fetch;
  let called = false;
  env.NODE_ENV = "production";
  globalThis.fetch = async () => { called = true; throw new Error("unexpected network request"); };
  try {
    for (const secret of [undefined, "short"]) {
      if (secret === undefined) delete process.env.BACKEND_PROXY_SECRET;
      else process.env.BACKEND_PROXY_SECRET = secret;
      await assert.rejects(fetchApi("/api/categories"), error => error instanceof ApiError && error.status === 503);
    }
    assert.equal(called, false);
  } finally {
    if (previousSecret === undefined) delete process.env.BACKEND_PROXY_SECRET; else process.env.BACKEND_PROXY_SECRET = previousSecret;
    if (previousMode === undefined) delete env.NODE_ENV; else env.NODE_ENV = previousMode;
    globalThis.fetch = originalFetch;
  }
});
