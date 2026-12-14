import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { ApiError, ApiRateLimitedError } from "@/lib/api-client";

import { fetchJson, NetworkError } from "./fetch-json";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function stubFetch(handler: () => Promise<Response>) {
  globalThis.fetch = handler as typeof fetch;
}

test("200이면 JSON을 반환한다", async () => {
  stubFetch(async () => Response.json({ data: [1, 2] }));
  assert.deepEqual(await fetchJson("https://x.test/a"), { data: [1, 2] });
});

test("429는 Retry-After를 담은 ApiRateLimitedError를 던진다", async () => {
  stubFetch(async () => new Response("{}", { status: 429, headers: { "retry-after": "7" } }));
  await assert.rejects(fetchJson("https://x.test/a"), (error: unknown) => {
    assert.ok(error instanceof ApiRateLimitedError);
    assert.equal(error.status, 429);
    assert.equal(error.retryAfterSeconds, 7);
    return true;
  });
});

test("429에 Retry-After가 숫자가 아니면 null이다", async () => {
  stubFetch(async () => new Response("{}", { status: 429, headers: { "retry-after": "soon" } }));
  await assert.rejects(fetchJson("https://x.test/a"), (error: unknown) => {
    assert.ok(error instanceof ApiRateLimitedError);
    assert.equal(error.retryAfterSeconds, null);
    return true;
  });
});

test("그 외 non-2xx는 상태 코드를 담은 ApiError를 던진다", async () => {
  stubFetch(async () => new Response("{}", { status: 503 }));
  await assert.rejects(fetchJson("https://x.test/a"), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.ok(!(error instanceof ApiRateLimitedError));
    assert.equal(error.status, 503);
    return true;
  });
});

test("응답을 못 받으면 NetworkError로 감싼다", async () => {
  stubFetch(async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(fetchJson("https://x.test/a"), NetworkError);
});

test("호출자가 중단하면 AbortError를 그대로 던진다", async () => {
  const controller = new AbortController();
  controller.abort();
  stubFetch(async () => {
    throw new DOMException("aborted", "AbortError");
  });
  await assert.rejects(fetchJson("https://x.test/a", { signal: controller.signal }), (error: unknown) => {
    return error instanceof DOMException && error.name === "AbortError";
  });
});
