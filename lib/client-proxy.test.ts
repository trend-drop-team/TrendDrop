import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy.ts";
import { signBackendRequest, signClientRequest, verifiedClientIp, verifyBackendRequest } from "./backend-request.ts";

test("프록시 클라이언트 서명은 IP·경로·메서드에 묶이고 SSR 서비스 예산을 부여하지 않는다", () => {
  const previous = process.env.BACKEND_PROXY_SECRET;
  process.env.BACKEND_PROXY_SECRET = "test-proxy-secret-at-least-32-characters";
  try {
    const headers = signClientRequest("GET", "/api/trends?limit=5", "203.0.113.8");
    assert.equal(verifiedClientIp("GET", "/api/trends?limit=5", headers), "203.0.113.8");
    assert.equal(verifiedClientIp("POST", "/api/trends?limit=5", headers), null);
    assert.equal(verifiedClientIp("GET", "/api/trends?limit=6", headers), null);
    assert.equal(verifiedClientIp("GET", "/api/trends?limit=5", { ...headers, "x-trenddrop-client-ip": "203.0.113.9" }), null);
    assert.equal(verifyBackendRequest("GET", "/api/trends?limit=5", headers), false);
    assert.equal(verifiedClientIp("GET", "/api/trends?limit=5", signBackendRequest("GET", "/api/trends?limit=5")), null);
    assert.deepEqual(signClientRequest("GET", "/api/trends", "203.0.113.8, 10.0.0.1"), {});
  } finally {
    if (previous === undefined) delete process.env.BACKEND_PROXY_SECRET; else process.env.BACKEND_PROXY_SECRET = previous;
  }
});

test("Vercel 웹 프록시는 위조 내부 헤더를 지우고 플랫폼 IP만 백엔드에 서명 전달한다", async () => {
  const previousVercel = process.env.VERCEL;
  const previousSecret = process.env.BACKEND_PROXY_SECRET;
  process.env.VERCEL = "1";
  process.env.BACKEND_PROXY_SECRET = "test-proxy-secret-at-least-32-characters";
  try {
    const response = await proxy(new NextRequest("https://frontend.example/api/trends?limit=5", { headers: {
      "x-vercel-forwarded-for": "203.0.113.8", "x-forwarded-for": "1.2.3.4",
      "x-trenddrop-ssr-signature": "spoof", "x-trenddrop-client-ip": "1.2.3.4", "x-trenddrop-client-signature": "spoof",
    } }));
    assert.equal(response.headers.get("x-middleware-request-x-trenddrop-client-ip"), "203.0.113.8");
    assert.equal(response.headers.get("x-middleware-request-x-trenddrop-ssr-signature"), null);
    assert.equal(response.headers.get("x-trenddrop-client-signature"), null, "전달 자격증명은 클라이언트 응답 헤더가 아니다");
    assert.equal(verifiedClientIp("GET", "/api/trends?limit=5", {
      "x-trenddrop-client-ip": response.headers.get("x-middleware-request-x-trenddrop-client-ip")!,
      "x-trenddrop-client-signature": response.headers.get("x-middleware-request-x-trenddrop-client-signature")!,
    }), "203.0.113.8");
    assert.equal((await proxy(new NextRequest("https://frontend.example/api/trends"))).status, 503);
    delete process.env.BACKEND_PROXY_SECRET;
    assert.equal((await proxy(new NextRequest("https://frontend.example/api/trends", { headers: { "x-vercel-forwarded-for": "203.0.113.8" } }))).status, 503);
  } finally {
    if (previousVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = previousVercel;
    if (previousSecret === undefined) delete process.env.BACKEND_PROXY_SECRET; else process.env.BACKEND_PROXY_SECRET = previousSecret;
  }
});

test("로컬 프록시는 임의 forwarded IP와 내부 서비스 서명을 신뢰하지 않는다", async () => {
  const previousVercel = process.env.VERCEL;
  delete process.env.VERCEL;
  try {
    const response = await proxy(new NextRequest("http://localhost:3000/api/trends", { headers: {
      "x-vercel-forwarded-for": "203.0.113.8", "x-trenddrop-ssr-signature": "spoof",
      "x-trenddrop-client-ip": "203.0.113.9", "x-trenddrop-client-signature": "spoof",
    } }));
    assert.equal(response.headers.get("x-middleware-request-x-trenddrop-ssr-signature"), null);
    assert.equal(response.headers.get("x-middleware-request-x-trenddrop-client-ip"), null);
    assert.equal(response.headers.get("x-middleware-request-x-trenddrop-client-signature"), null);
  } finally {
    if (previousVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = previousVercel;
  }
});
