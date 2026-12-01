import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";

import { MemoryRateLimitStore, RedisRateLimitStore, RATE_POLICY, configuredRateLimitStore, type RateLimitStore } from "../backend/rate-limit.ts";
import { createApp } from "../backend/server.ts";
import { createSession } from "../server/http/auth.ts";
import { signBackendRequest, signClientRequest } from "../lib/backend-request.ts";

const input = (overrides = {}) => ({ subject: "read:user:1", resource: "GET:/api/trends", minuteLimit: 120,
  burstLimit: 10, now: 0, ...overrides });

describe("rolling read quotas", () => {
  it("allows home, many detail pages and explore with generous per-user room", async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 90; i++) {
      assert.equal((await store.consume(input({ resource: `/api/keywords/${i % 15}`, now: i * 600 }))).allowed, true);
    }
  });

  it("allows a shared anonymous NAT 1200 distinct reads/minute, then gives an accurate retry", async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < RATE_POLICY.anonymousIpPerMinute; i++) {
      assert.equal((await store.consume(input({ subject: "read:ip:nat", resource: `detail:${i}`,
        minuteLimit: RATE_POLICY.anonymousIpPerMinute, burstLimit: RATE_POLICY.anonymousBurst }))).allowed, true);
    }
    assert.deepEqual(await store.consume(input({ subject: "read:ip:nat", minuteLimit: 1200, burstLimit: 50 })),
      { allowed: false, retryAfterSeconds: 60 });
    assert.equal((await store.consume(input({ subject: "read:ip:nat", now: 60_000, minuteLimit: 1200, burstLimit: 50 }))).allowed, true);
  });

  it("isolates authenticated people on the same network", async () => {
    const store = new MemoryRateLimitStore();
    for (let person = 1; person <= 20; person++) {
      for (let request = 0; request < 30; request++) {
        assert.equal((await store.consume(input({ subject: `read:user:${person}`, resource: `detail:${request}` }))).allowed, true);
      }
    }
  });

  it("blocks duplicate bursts for exactly 60 seconds, across paths, without extending the ban", async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 10; i++) assert.equal((await store.consume(input({ now: i * 150 }))).allowed, true);
    assert.deepEqual(await store.consume(input({ now: 1500 })), { allowed: false, retryAfterSeconds: 60 });
    assert.deepEqual(await store.consume(input({ resource: "another-route", now: 31_500 })), { allowed: false, retryAfterSeconds: 30 });
    assert.equal((await store.consume(input({ now: 61_500 }))).allowed, true);
  });

  it("uses rolling burst windows across fixed-window boundaries and permits the exact expiry", async () => {
    const store = new MemoryRateLimitStore();
    for (let i = 0; i < 10; i++) await store.consume(input({ now: 59_000 + i * 50 }));
    assert.equal((await store.consume(input({ now: 60_001 }))).allowed, false);
    const second = new MemoryRateLimitStore();
    for (let i = 0; i < 10; i++) await second.consume(input());
    assert.equal((await second.consume(input({ now: 2000 }))).allowed, true);
  });

  it("bounds memory without evicting active counters and permits expired capacity", async () => {
    const store = new MemoryRateLimitStore(2);
    await store.consume(input());
    await assert.rejects(store.consume(input({ subject: "another" })), /capacity/);
    assert.equal((await store.consume(input({ subject: "another", now: 60_000 }))).allowed, true);
  });
});

describe("Redis REST adapter", () => {
  it("two independent clients share atomic counters and cooldowns through one store", async () => {
    const remote = new MemoryRateLimitStore();
    const commands: unknown[][] = [];
    // Transport simulation verifies independent clients address identical Redis keys. Actual Lua execution is an operator check.
    const transport: typeof fetch = async (_url, options) => {
      assert.equal(new Headers(options?.headers).get("authorization"), "Bearer private-token");
      const command = JSON.parse(String(options?.body)) as unknown[];
      commands.push(command);
      assert.equal(command[0], "EVAL");
      assert.equal(command[2], 3);
      const result = await remote.consume(input({ subject: String(command[4]), resource: String(command[5]),
        minuteLimit: Number(command[6]), burstLimit: Number(command[7]) }));
      return Response.json({ result: [Number(result.allowed), result.retryAfterSeconds * 1000] });
    };
    const first = new RedisRateLimitStore("https://redis.example", "private-token", transport);
    const second = new RedisRateLimitStore("https://redis.example", "private-token", transport);
    for (let i = 0; i < 10; i++) assert.equal((await (i % 2 ? first : second).consume(input())).allowed, true);
    assert.equal((await second.consume(input())).allowed, false);
    assert.equal((await first.consume(input({ resource: "other" }))).allowed, false);
    assert.equal(commands[0]![3], commands[1]![3]);
    assert.notEqual(commands[0]![10], commands[1]![10]);
    assert.equal(String(commands[0]![3]).includes("user:1"), false);
  });

  it("rejects malformed store data and transport failures", async () => {
    const malformed = new RedisRateLimitStore("https://redis.example", "secret", async () => Response.json({ result: [0, -1] }));
    await assert.rejects(malformed.consume(input()), /invalid/);
    const failed = new RedisRateLimitStore("https://redis.example", "secret", async () => new Response("oops", { status: 503 }));
    await assert.rejects(failed.consume(input()), /unavailable/);
    assert.throws(() => new RedisRateLimitStore("http://redis.example", "secret"), /HTTPS/);
  });
});

describe("HTTP rate-limit and proxy boundary", () => {
  let base: string;
  let seen: Parameters<RateLimitStore["consume"]>[0][];
  let unavailable = false;
  const store: RateLimitStore = { async consume(value) {
    seen.push(value);
    if (unavailable) throw new Error("Redis secret should never leak");
    return { allowed: true, retryAfterSeconds: 0 };
  } };
  const app = createApp({ rateLimitStore: store, getCategories: async () => ({ data: [], meta: { source: "mock", updatedAt: "now" } }) });
  const server = app.listen(0, "127.0.0.1");
  before(async () => {
    seen = [];
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => { server.closeAllConnections(); server.close(); });

  it("does not trust user-provided XFF or user IDs on direct local connections", async () => {
    await fetch(`${base}/api/categories`, { headers: { "x-forwarded-for": "1.2.3.4", "x-user-id": "7" } });
    await fetch(`${base}/api/categories`, { headers: { "x-forwarded-for": "5.6.7.8", "x-real-ip": "5.6.7.8" } });
    assert.equal(seen.at(-1)!.subject, seen.at(-2)!.subject);
    assert.match(seen.at(-1)!.subject, /^read:ip:/);
  });

  it("identifies a signed user and a path-bound SSR credential without pooling normal visitors", async () => {
    await fetch(`${base}/api/categories`, { headers: { cookie: `td-session=${createSession(7)}` } });
    assert.equal(seen.at(-1)!.subject, "read:user:7");
    assert.equal(seen.at(-1)!.minuteLimit, 120);
    const oldSecret = process.env.BACKEND_PROXY_SECRET;
    process.env.BACKEND_PROXY_SECRET = "a".repeat(32);
    try {
      const headers = signBackendRequest("GET", "/api/categories");
      await fetch(`${base}/api/categories`, { headers });
      assert.equal(seen.at(-1)!.subject, "read:server");
      assert.equal(seen.at(-1)!.minuteLimit, 6000);
      assert.equal(seen.at(-1)!.burstLimit, 0);
      await fetch(`${base}/api/categories?altered=1`, { headers });
      assert.match(seen.at(-1)!.subject, /^read:ip:/);
    } finally {
      if (oldSecret === undefined) delete process.env.BACKEND_PROXY_SECRET;
      else process.env.BACKEND_PROXY_SECRET = oldSecret;
    }
  });

  it("store outages produce safe, noncached503 while logout remains available", async () => {
    unavailable = true;
    try {
      const response = await fetch(`${base}/api/categories`);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("retry-after"), "5");
      assert.match(response.headers.get("cache-control")!, /no-store/);
      assert.deepEqual(await response.json(), { error: "service temporarily unavailable" });
      const logout = await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { origin: "http://localhost:3000" } });
      assert.equal(logout.status, 204);
    } finally { unavailable = false; }
  });

  it("preserves distinct verified frontend client IPs over one proxy socket and rejects tampering", async () => {
    const oldSecret = process.env.BACKEND_PROXY_SECRET;
    process.env.BACKEND_PROXY_SECRET = "b".repeat(32);
    try {
      const first = signClientRequest("GET", "/api/categories", "203.0.113.1");
      await fetch(`${base}/api/categories`, { headers: first });
      assert.equal(seen.at(-1)!.subject, "read:ip:203.0.113.1");
      await fetch(`${base}/api/categories`, { headers: signClientRequest("GET", "/api/categories", "203.0.113.2") });
      assert.equal(seen.at(-1)!.subject, "read:ip:203.0.113.2");
      assert.equal(seen.at(-1)!.minuteLimit, 1200);
      assert.equal(seen.at(-1)!.burstLimit, 50);
      await fetch(`${base}/api/categories?changed=1`, { headers: first });
      assert.notEqual(seen.at(-1)!.subject, "read:ip:203.0.113.1");
      await fetch(`${base}/api/categories`, { headers: { ...first, "x-trenddrop-client-ip": "203.0.113.9" } });
      assert.notEqual(seen.at(-1)!.subject, "read:ip:203.0.113.9");
      assert.notEqual(seen.at(-1)!.subject, "read:server");
    } finally {
      if (oldSecret === undefined) delete process.env.BACKEND_PROXY_SECRET;
      else process.env.BACKEND_PROXY_SECRET = oldSecret;
    }
  });

  it("unconfigured production/serverless never silently uses process memory", async () => {
    const previous = { NODE_ENV: process.env.NODE_ENV, VERCEL: process.env.VERCEL,
      RATE_LIMIT_REDIS_REST_URL: process.env.RATE_LIMIT_REDIS_REST_URL,
      RATE_LIMIT_REDIS_REST_TOKEN: process.env.RATE_LIMIT_REDIS_REST_TOKEN,
      KV_REST_API_URL: process.env.KV_REST_API_URL,
      KV_REST_API_TOKEN: process.env.KV_REST_API_TOKEN,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
      RATE_LIMIT_SINGLE_INSTANCE: process.env.RATE_LIMIT_SINGLE_INSTANCE };
    Object.assign(process.env, { NODE_ENV: "production", VERCEL: "1", RATE_LIMIT_SINGLE_INSTANCE: "1" });
    delete process.env.RATE_LIMIT_REDIS_REST_URL;
    delete process.env.RATE_LIMIT_REDIS_REST_TOKEN;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    try { await assert.rejects(configuredRateLimitStore().consume(input()), /required/); }
    finally {
      for (const [name, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
    }
  });
});
