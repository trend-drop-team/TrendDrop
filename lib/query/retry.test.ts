import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiError, ApiRateLimitedError } from "@/lib/api-client";

import { NetworkError } from "./fetch-json";
import { shouldRetry } from "./retry";

test("429는 재시도하지 않는다", () => {
  assert.equal(shouldRetry(0, new ApiRateLimitedError("limited", 5)), false);
});

test("404 같은 4xx는 재시도하지 않는다", () => {
  assert.equal(shouldRetry(0, new ApiError("nf", 404)), false);
});

test("5xx는 첫 실패에만 재시도한다", () => {
  const error = new ApiError("boom", 500);
  assert.equal(shouldRetry(0, error), true);
  assert.equal(shouldRetry(1, error), false);
  assert.equal(shouldRetry(2, error), false);
});

test("네트워크 오류는 1회만 재시도한다", () => {
  const error = new NetworkError("offline");
  assert.equal(shouldRetry(0, error), true);
  assert.equal(shouldRetry(1, error), false);
  assert.equal(shouldRetry(0, new TypeError("fetch failed")), true);
});
