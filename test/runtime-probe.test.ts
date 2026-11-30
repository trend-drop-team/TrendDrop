import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error JavaScript CLI is intentionally dependency-free.
import { probeRuntime } from "../scripts/probe-runtime.mjs";

test("운영 probe는 HTTPS origin 또는 HTTP loopback만 허용하고 세션/표본 설정을 검증한다", async () => {
  for (const origin of ["http://api.example", "https://user:secret@api.example", "https://api.example/path", "https://api.example/?token=secret", "file:///tmp"]) {
    await assert.rejects(probeRuntime({ origin, sessionCookie: "td-session=secret" }));
  }
  for (const samples of [0, 6, 1.5]) await assert.rejects(probeRuntime({ origin: "https://api.example", sessionCookie: "td-session=secret", samples }));
  await assert.rejects(probeRuntime({ origin: "https://api.example", sessionCookie: "bad\r\nheader" }));
});

test("운영 probe는 인증 실패 응답 원문을 읽거나 비밀값을 보고하지 않는다", async () => {
  const secret = "session-secret-never-print";
  for (const status of [401, 403]) {
    let calls = 0;
    const report = await probeRuntime({ origin: "http://127.0.0.1:4000", sessionCookie: `td-session=${secret}`, fetcher: async (_url: string, init: RequestInit) => {
      calls += 1;
      assert.equal(new Headers(init.headers).get("cookie"), `td-session=${secret}`);
      assert.equal(init.redirect, "error");
      return { ok: false, status, json: () => { throw new Error("must not read raw auth response"); } };
    } });
    assert.equal(report.ok, false);
    assert.equal(report.samples[0].status, status);
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(report).includes(secret), false);
  }
});

test("운영 probe는200이어도 필수 런타임UUID·IP가 없거나 잘못되면 검증 실패다", async () => {
  for (const payload of [{}, { data: {} },
    { data: { instanceId: "not-a-runtime-uuid", requestIp: "203.0.113.8" } },
    { data: { instanceId: "12345678-1234-1234-1234-123456789abc", requestIp: "invalid-ip" } }]) {
    const report = await probeRuntime({ origin: "https://api.example", sessionCookie: "td-session=secret", fetcher: async () => Response.json(payload) });
    assert.equal(report.ok, false);
    assert.equal(report.samples[0].reason, "invalid response");
    assert.deepEqual(report.observedProcessIds, []);
    assert.equal(JSON.stringify(report).includes("not-a-runtime-uuid"), false);
  }
});

test("운영 probe는 허용된 IP·UUID·홉값만 제한하여 출력하며 프로세스 표본을 동시인스턴스로 단정하지 않는다", async () => {
  const secret = "cookie-secret-never-print";
  const report = await probeRuntime({ origin: "https://api.example", sessionCookie: `td-session=${secret}`, samples: 3, fetcher: async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.example/api/admin/runtime");
    assert.equal(init.cache, "no-store");
    return Response.json({ data: {
      instanceId: "12345678-1234-1234-1234-123456789abc", trustProxy: 1,
      clientIpKey: "2001:db8::/56", requestIp: "203.0.113.8", remoteAddress: "127.0.0.1",
      proxyChain: ["203.0.113.8", secret], forwardedFor: `203.0.113.8, ${secret}`,
      vercelForwardedFor: "203.0.113.8", cookie: secret, token: secret, errorMessage: secret,
    } });
  } });
  assert.equal(report.ok, true);
  assert.equal(report.samples.length, 3);
  assert.equal(report.observedProcessIds.length, 1);
  assert.deepEqual(report.samples[0].data.proxyChain, ["203.0.113.8"]);
  assert.equal(report.samples[0].data.clientIpKey, "2001:db8::/56");
  assert.equal(JSON.stringify(report).includes(secret), false);
  assert.match(report.note, /동시 인스턴스 수를 증명하지 않습니다/);
  const failed = await probeRuntime({ origin: "https://api.example", sessionCookie: secret, fetcher: async () => { throw new Error(secret); } });
  assert.equal(JSON.stringify(failed).includes(secret), false);
});
