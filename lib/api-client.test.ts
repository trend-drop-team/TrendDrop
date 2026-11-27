import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, fetchApi } from "./api-client.ts";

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
