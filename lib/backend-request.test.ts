import assert from "node:assert/strict";
import { test } from "node:test";
import { signBackendRequest, verifyBackendRequest } from "./backend-request.ts";

test("SSR 자격증명은 경로·쿼리·메서드에 묶이고 위조·중복 헤더는 거부한다", () => {
  const previous = process.env.BACKEND_PROXY_SECRET;
  process.env.BACKEND_PROXY_SECRET = "test-proxy-secret-at-least-32-characters";
  try {
    const headers = signBackendRequest("GET", "/api/trends?limit=5");
    assert.equal(verifyBackendRequest("GET", "/api/trends?limit=5", headers), true);
    assert.deepEqual(signBackendRequest("GET", "/api/trends?limit=5"), headers, "캐시 키는 요청 시각에 따라 바뀌지 않는다");
    assert.equal(verifyBackendRequest("POST", "/api/trends?limit=5", headers), false);
    assert.equal(verifyBackendRequest("GET", "/api/trends?limit=6", headers), false);
    assert.equal(verifyBackendRequest("GET", "/api/auth/me", headers), false);
    assert.equal(verifyBackendRequest("GET", "/api/trends?limit=5", { "x-trenddrop-ssr-signature": "0".repeat(64) }), false);
    assert.equal(verifyBackendRequest("GET", "/api/trends?limit=5", { "x-trenddrop-ssr-signature": [headers["x-trenddrop-ssr-signature"]!] }), false);
    delete process.env.BACKEND_PROXY_SECRET;
    assert.deepEqual(signBackendRequest("GET", "/api/trends"), {});
    assert.equal(verifyBackendRequest("GET", "/api/trends?limit=5", headers), false);
    process.env.BACKEND_PROXY_SECRET = "short";
    assert.deepEqual(signBackendRequest("GET", "/api/trends"), {});
  } finally {
    if (previous === undefined) delete process.env.BACKEND_PROXY_SECRET;
    else process.env.BACKEND_PROXY_SECRET = previous;
  }
});
