import assert from "node:assert/strict";
import { test } from "node:test";

import * as apiClient from "../../lib/api-client.ts";
import { ApiError, ApiNotFoundError, ApiRateLimitedError } from "../../lib/api-errors.ts";
import { classifyDetailError } from "./detail-error.ts";

test("404는 not-found", () => {
  assert.equal(classifyDetailError(new ApiNotFoundError()), "not-found");
});

test("429는 rate-limited", () => {
  assert.equal(classifyDetailError(new ApiRateLimitedError("busy", 30)), "rate-limited");
});

test("그 밖의 API 오류·일반 오류는 unexpected", () => {
  assert.equal(classifyDetailError(new ApiError("down", 503)), "unexpected");
  assert.equal(classifyDetailError(new Error("boom")), "unexpected");
  assert.equal(classifyDetailError("not an error"), "unexpected");
});

test("api-client가 다시 내보낸 오류도 같은 클래스로 판정한다", () => {
  assert.equal(classifyDetailError(new apiClient.ApiNotFoundError()), "not-found");
  assert.equal(classifyDetailError(new apiClient.ApiRateLimitedError("busy", null)), "rate-limited");
});
