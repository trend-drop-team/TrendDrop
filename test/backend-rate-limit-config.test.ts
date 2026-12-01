import assert from "node:assert/strict";
import { it } from "node:test";

import { configuredRateLimitStore, MemoryRateLimitStore, RedisRateLimitStore } from "../backend/rate-limit.ts";

const names = ["RATE_LIMIT_REDIS_REST_URL", "RATE_LIMIT_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN",
  "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "NODE_ENV", "VERCEL", "RATE_LIMIT_SINGLE_INSTANCE"] as const;
const input = { subject: "read:config-test", resource: "GET:/api/categories", minuteLimit: 120, burstLimit: 10, now: 0 };

async function withEnvironment(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const env = process.env as Record<string, string | undefined>;
  const previous = new Map(names.map((name) => [name, env[name]]));
  for (const name of names) delete env[name];
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) env[name] = value;
  }
  try { await run(); }
  finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete env[name]; else env[name] = value;
    }
  }
}

it("selects complete custom, Vercel Marketplace KV, and Upstash pairs in that priority without mixing", async () => {
  const originalFetch = globalThis.fetch;
  const requests: { url: string; authorization: string | null }[] = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), authorization: new Headers(options?.headers).get("authorization") });
    return Response.json({ result: [1, 0] });
  };
  const custom = { RATE_LIMIT_REDIS_REST_URL: "https://custom.example", RATE_LIMIT_REDIS_REST_TOKEN: "fake-custom-token" };
  const kv = { KV_REST_API_URL: "https://kv.example", KV_REST_API_TOKEN: "fake-kv-token" };
  const upstash = { UPSTASH_REDIS_REST_URL: "https://upstash.example", UPSTASH_REDIS_REST_TOKEN: "fake-upstash-token" };
  try {
    for (const [values, url, token] of [
      [{ ...custom, ...kv, ...upstash }, custom.RATE_LIMIT_REDIS_REST_URL, custom.RATE_LIMIT_REDIS_REST_TOKEN],
      [{ ...kv, ...upstash }, kv.KV_REST_API_URL, kv.KV_REST_API_TOKEN],
      [upstash, upstash.UPSTASH_REDIS_REST_URL, upstash.UPSTASH_REDIS_REST_TOKEN],
      [{ ...custom, KV_REST_API_URL: kv.KV_REST_API_URL }, custom.RATE_LIMIT_REDIS_REST_URL, custom.RATE_LIMIT_REDIS_REST_TOKEN],
    ] as const) {
      await withEnvironment({ NODE_ENV: "production", VERCEL: "1", ...values }, async () => {
        const store = configuredRateLimitStore();
        assert.equal(store instanceof RedisRateLimitStore, true);
        assert.deepEqual(await store.consume(input), { allowed: true, retryAfterSeconds: 0 });
        assert.deepEqual(requests.at(-1), { url, authorization: `Bearer ${token}` });
      });
    }
  } finally { globalThis.fetch = originalFetch; }
});

it("partial or malformed selected pairs fail closed instead of mixing, selecting a lower pair, or using memory", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error("malformed config must not send a request"); };
  try {
    for (const values of [
      { RATE_LIMIT_REDIS_REST_URL: "https://custom.example", KV_REST_API_URL: "https://kv.example", KV_REST_API_TOKEN: "fake-kv-token" },
      { RATE_LIMIT_REDIS_REST_TOKEN: "fake-custom-token", KV_REST_API_URL: "https://kv.example" },
      { KV_REST_API_URL: "https://kv.example", UPSTASH_REDIS_REST_URL: "https://upstash.example", UPSTASH_REDIS_REST_TOKEN: "fake-upstash-token" },
      { UPSTASH_REDIS_REST_TOKEN: "fake-upstash-token" },
      { RATE_LIMIT_REDIS_REST_URL: "", RATE_LIMIT_REDIS_REST_TOKEN: "" },
      { KV_REST_API_URL: "http://kv.example", KV_REST_API_TOKEN: "fake-kv-token" },
      { KV_REST_API_URL: "not-a-url", KV_REST_API_TOKEN: "fake-kv-token" },
      { UPSTASH_REDIS_REST_URL: "https://upstash.example", UPSTASH_REDIS_REST_TOKEN: " " },
    ]) {
      await withEnvironment({ NODE_ENV: "development", RATE_LIMIT_SINGLE_INSTANCE: "1", ...values }, async () => {
        const store = configuredRateLimitStore();
        assert.equal(store instanceof MemoryRateLimitStore, false);
        await assert.rejects(store.consume(input), /^Error: invalid rate limit store configuration$/);
      });
    }
    assert.equal(requests, 0);
  } finally { globalThis.fetch = originalFetch; }
});

it("only entirely absent Redis configuration permits the existing development memory fallback", async () => {
  await withEnvironment({ NODE_ENV: "development" }, async () => {
    assert.equal(configuredRateLimitStore() instanceof MemoryRateLimitStore, true);
  });
  await withEnvironment({ NODE_ENV: "production", VERCEL: "1" }, async () => {
    await assert.rejects(configuredRateLimitStore().consume(input), /shared rate limit store is required/);
  });
});
