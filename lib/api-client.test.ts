import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { ApiError, ApiNotFoundError, ApiRateLimitedError, fetchApi } from "./api-client";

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
