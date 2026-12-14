import assert from "node:assert/strict";
import { test } from "node:test";
import { apiUrl, backendOrigin } from "./api-url.ts";

test("SSR 정본은 서버 API_ORIGIN을 사용하며 브라우저 요청은 같은 출처 /api를 쓴다", () => {
  const previousOrigin = process.env.API_ORIGIN;
  const previousPublic = process.env.NEXT_PUBLIC_API_URL;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  process.env.API_ORIGIN = "https://backend.example/";
  process.env.NEXT_PUBLIC_API_URL = "https://legacy.example";
  try {
    assert.equal(backendOrigin(), "https://backend.example");
    assert.equal(apiUrl("/api/categories"), "https://backend.example/api/categories");
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    assert.equal(apiUrl("/api/auth/me"), "/api/auth/me");
    assert.throws(() => apiUrl("//evil.example/api/auth/me"));
    process.env.API_ORIGIN = "https://user:secret@backend.example/path";
    assert.throws(() => backendOrigin());
  } finally {
    if (previousOrigin === undefined) delete process.env.API_ORIGIN; else process.env.API_ORIGIN = previousOrigin;
    if (previousPublic === undefined) delete process.env.NEXT_PUBLIC_API_URL; else process.env.NEXT_PUBLIC_API_URL = previousPublic;
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow); else Reflect.deleteProperty(globalThis, "window");
  }
});
