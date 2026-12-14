import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { it } from "node:test";

import { createApp, type BackendDependencies } from "../backend/server.ts";
import { mockKeywordDetailById } from "../mocks/trends/repository.ts";
import type { KeywordDetail } from "../types/api/keyword.ts";
import { NotFoundError } from "../server/http/not-found.ts";
import { getActiveUserId } from "../server/http/active-user.ts";
import { createSession } from "../server/http/auth.ts";
import { isSessionRevoked } from "../server/services/session.service.ts";
import { MemoryRateLimitStore } from "../backend/rate-limit.ts";
import { signBackendRequest } from "../lib/backend-request.ts";

async function withApi(overrides: Partial<BackendDependencies>, run: (base: string) => Promise<void>) {
  const server = createApp(overrides).listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

it("default ID API wiring returns the same mock keyword/history as the preserved slug API", async () => {
  await withApi({}, async (base) => {
    const byId = await fetch(`${base}/api/keywords/id/1`);
    assert.equal(byId.status, 200);
    const detail = (await byId.json() as { data: KeywordDetail }).data;
    assert.equal(detail.keywordId, 1);
    const legacy = await fetch(`${base}/api/keywords/${encodeURIComponent(detail.slug)}`);
    assert.equal(legacy.status, 200);
    assert.deepEqual((await legacy.json() as { data: KeywordDetail }).data, detail);
    const idHistory = await fetch(`${base}/api/keywords/id/1/history?window=24h`);
    const legacyHistory = await fetch(`${base}/api/keywords/${encodeURIComponent(detail.slug)}/history?window=24h`);
    assert.equal(idHistory.status, 200);
    assert.deepEqual((await idHistory.json() as { data: unknown }).data, (await legacyHistory.json() as { data: unknown }).data);
    const missing = await fetch(`${base}/api/keywords/id/999999`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "not found" });
    const identity = await fetch(`${base}/api/keyword-identity/id/1`);
    assert.deepEqual((await identity.json() as { data: unknown }).data, { keywordId: 1, slug: detail.slug });
    const slugIdentity = await fetch(`${base}/api/keyword-identity/slug/${encodeURIComponent(detail.slug)}`);
    assert.deepEqual((await slugIdentity.json() as { data: unknown }).data, { keywordId: 1, slug: detail.slug });
    assert.equal((await fetch(`${base}/api/keyword-identity/id/999999`)).status, 404);
  });
});

it("admin APIs and SSR permissions fail closed when the revocation DB query fails", async () => {
  let privilegedCalls = 0;
  await withApi({
    getActiveUserId: (request, options) => getActiveUserId(request, options, (id, issuedAt, checks) =>
      isSessionRevoked(id, issuedAt, { ...checks, databaseConfigured: () => true,
        getMinIat: async () => { throw new Error("cutoff database unavailable"); } })),
    isAdmin: async () => { privilegedCalls++; return true; },
    getAdminOverview: async () => { privilegedCalls++; throw new Error("must not query overview"); },
  }, async (base) => {
    for (const path of ["/api/admin/overview", "/api/admin/runtime", "/api/docs", "/api/auth/permissions"]) {
      const response = await fetch(`${base}${path}`, { headers: { cookie: `td-session=${createSession(7)}` } });
      assert.equal(response.status, 401, path);
      assert.match(response.headers.get("cache-control")!, /no-store/);
    }
  });
  assert.equal(privilegedCalls, 0);
});

it("private GETs authenticate before quotas, then enforce the same user burst budget even for signed SSR", async () => {
  let reads = 0;
  let authChecks = 0;
  const oldSecret = process.env.BACKEND_PROXY_SECRET;
  process.env.BACKEND_PROXY_SECRET = "q".repeat(32);
  try {
    await withApi({ rateLimitStore: new MemoryRateLimitStore(),
      getActiveUserId: async (request) => { authChecks++; return request.headers instanceof Headers ? null : request.headers.cookie ? 7 : null; },
      isAdmin: async () => true,
      isDbConfigured: () => true,
      getWatchlist: async () => { reads++; return { data: [], meta: { source: "db", updatedAt: "now" } }; },
      getAdminOverview: async () => { reads++; return { data: { counts: { users: 1, keywords: 1 }, latestRuns: { collect: null, popular: null } }, meta: { source: "db", updatedAt: "now" } }; },
    }, async (base) => {
      assert.equal((await fetch(`${base}/api/watchlist`)).status, 401);
      assert.equal((await fetch(`${base}/api/admin/overview`)).status, 401);
      assert.equal(reads, 0);
      const path = "/api/watchlist";
      const headers = { ...signBackendRequest("GET", path), cookie: `td-session=${createSession(7)}` };
      for (let i = 0; i < 10; i++) assert.equal((await fetch(`${base}${path}`, { headers })).status, 200);
      const blocked = await fetch(`${base}${path}`, { headers });
      assert.equal(blocked.status, 429);
      assert.match(blocked.headers.get("cache-control")!, /no-store/);
      assert.equal(Number(blocked.headers.get("retry-after")) > 0, true);
      const admin = await fetch(`${base}/api/admin/overview`, { headers: { cookie: headers.cookie } });
      assert.equal(admin.status, 429);
      assert.equal(reads, 10);
      assert.equal(authChecks, 14, "watchlist authentication must run once per request");
      assert.equal((await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { cookie: headers.cookie, origin: "http://localhost:3000" } })).status, 204);
      assert.equal((await fetch(`${base}/api/health`)).status, 200);
    });
  } finally {
    if (oldSecret === undefined) delete process.env.BACKEND_PROXY_SECRET;
    else process.env.BACKEND_PROXY_SECRET = oldSecret;
  }
});

it("legacy numeric slugs and slug 'id' history preserve meaning beside explicit ID routes", async () => {
  const calls: unknown[][] = [];
  const detail = mockKeywordDetailById(1)!;
  await withApi({
    getKeywordDetail: async (slug) => { calls.push(["slug", slug]); return { data: { ...detail, keywordId: 900, slug }, meta: { source: "db", updatedAt: "now" } }; },
    getKeywordDetailById: async (id) => { calls.push(["id", id]); return { data: { ...detail, keywordId: id }, meta: { source: "db", updatedAt: "now" } }; },
    getKeywordHistory: async (slug, window) => { calls.push(["history-slug", slug, window]); return { data: [], meta: { source: "db", updatedAt: "now" } }; },
    getKeywordHistoryById: async (id, window) => { calls.push(["history-id", id, window]); return { data: [], meta: { source: "db", updatedAt: "now" } }; },
  }, async (base) => {
    const legacy = await fetch(`${base}/api/keywords/123`);
    assert.equal((await legacy.json() as { data: KeywordDetail }).data.keywordId, 900);
    const current = await fetch(`${base}/api/keywords/id/123`);
    assert.equal((await current.json() as { data: KeywordDetail }).data.keywordId, 123);
    assert.equal((await fetch(`${base}/api/keywords/id/history?window=24h`)).status, 200);
    assert.equal((await fetch(`${base}/api/keywords/id/123/history?window=6h`)).status, 200);
  });
  assert.deepEqual(calls, [["slug", "123"], ["id", 123], ["history-slug", "id", 24], ["history-id", 123, 6]]);
});

it("invalid explicit IDs never reach services; missing valid IDs stay404", async () => {
  let calls = 0;
  await withApi({ getKeywordDetailById: async () => { calls++; throw new NotFoundError("private input detail"); },
    getKeywordHistoryById: async () => { calls++; throw new NotFoundError("private input detail"); },
    getKeywordIdentityById: async () => { calls++; throw new NotFoundError("private input detail"); },
  }, async (base) => {
    for (const id of ["0", "-1", "1abc", "1.2", "01", "2147483648", "999999999999", "9007199254740992"]) {
      for (const path of [`/api/keywords/id/${id}`, `/api/keywords/id/${id}/history`, `/api/keyword-identity/id/${id}`]) {
        const response = await fetch(`${base}${path}`);
        assert.equal(response.status, 400, id);
        assert.deepEqual(await response.json(), { error: "invalid keyword id" });
      }
    }
    assert.equal(calls, 0);
    const absent = await fetch(`${base}/api/keywords/id/999`);
    assert.equal(absent.status, 404);
    assert.deepEqual(await absent.json(), { error: "not found" });
  });
  assert.equal(calls, 1);
});

it("admin overview refuses unauthenticated/nonadmin requests before calling its service", async () => {
  let calls = 0;
  for (const identity of [null, 7, 9]) {
    await withApi({ getActiveUserId: async () => identity, isAdmin: async (id) => id === 9,
      getAdminOverview: async () => { calls++; return { data: { counts: { users: 12, keywords: 55 }, latestRuns: { collect: null, popular: null } }, meta: { source: "db", updatedAt: "now" } }; },
    }, async (base) => {
      const response = await fetch(`${base}/api/admin/overview`);
      assert.equal(response.status, identity === null ? 401 : identity === 7 ? 403 : 200);
      assert.match(response.headers.get("cache-control")!, /no-store/);
      if (identity === 9) assert.equal((await response.json() as { data: { counts: { keywords: number } } }).data.counts.keywords, 55);
    });
  }
  assert.equal(calls, 1);
});

it("admin DB failures keep private500 responses without returning synthetic healthy counts", async () => {
  await withApi({ getActiveUserId: async () => 9, isAdmin: async () => true,
    getAdminOverview: async () => { throw new Error("DATABASE_URL postgres://private-host secret"); },
  }, async (base) => {
    const response = await fetch(`${base}/api/admin/overview`);
    assert.equal(response.status, 500);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    assert.deepEqual(await response.json(), { error: "Internal server error" });
  });
});
