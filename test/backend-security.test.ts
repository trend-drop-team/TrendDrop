import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";

import { createApp, type BackendDependencies } from "../backend/server.ts";
import { createSession, getUserId } from "../server/http/auth.ts";
import { MemoryRateLimitStore } from "../backend/rate-limit.ts";

async function withApi(overrides: Partial<BackendDependencies>, run: (base: string) => Promise<void>) {
  const server = createApp(overrides).listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

describe("backend privacy and authorization", () => {
  it("rejects forged and expired session cookies at the real HTTP authentication boundary", async () => {
    const valid = createSession(7);
    const expiry = Math.floor(Date.now() / 1000) - 10;
    const payload = `7.${expiry}`;
    const expired = `${payload}.${createHmac("sha256", process.env.AUTH_SESSION_SECRET!).update(payload).digest("base64url")}`;
    const forged = `${valid.slice(0, -1)}${valid.endsWith("x") ? "y" : "x"}`;
    await withApi({}, async (base) => {
      for (const session of [forged, expired]) {
        for (const path of ["/api/watchlist", "/api/auth/permissions", "/api/auth/me"]) {
          const response = await fetch(`${base}${path}`, { headers: { cookie: `td-session=${session}` } });
          assert.equal(response.status, 401, path);
          assert.match(response.headers.get("cache-control")!, /no-store/);
        }
      }
    });
  });

  it("a revoked-session authentication decision denies every watchlist operation and permissions", async () => {
    let serviceCalls = 0;
    const revokedCookie = `td-session=${createSession(7)}`;
    await withApi({
      // The database revocation layer is an injected boundary; these routes must respect its null decision.
      getActiveUserId: async (request) => { assert.equal(getUserId(request), 7); return null; },
      isDbConfigured: () => true,
      getWatchlist: async () => { serviceCalls++; return { data: [], meta: { source: "db", updatedAt: "now" } }; },
      addWatchlistItem: async () => { serviceCalls++; return 1; },
      removeWatchlistItem: async () => { serviceCalls++; return 1; },
      isAdmin: async () => { serviceCalls++; return true; },
    }, async (base) => {
      for (const method of ["GET", "POST", "DELETE"]) {
        const response = await fetch(`${base}/api/watchlist${method === "DELETE" ? "/1" : ""}`, {
          method, headers: { cookie: revokedCookie, origin: "http://localhost:3000", "content-type": "application/json" },
          ...(method === "POST" ? { body: JSON.stringify({ keywordSlug: "test" }) } : {}),
        });
        assert.equal(response.status, 401, method);
      }
      assert.equal((await fetch(`${base}/api/auth/permissions`, { headers: { cookie: revokedCookie } })).status, 401);
    });
    assert.equal(serviceCalls, 0);
  });

  it("read bursts return HTTP429 with retry/no-store and do not block logout or health", async () => {
    const cookie = `td-session=${createSession(7)}`;
    await withApi({ rateLimitStore: new MemoryRateLimitStore(),
      getCategories: async () => ({ data: [], meta: { source: "mock", updatedAt: "now" } }),
    }, async (base) => {
      for (let request = 0; request < 10; request++) {
        assert.equal((await fetch(`${base}/api/categories`, { headers: { cookie } })).status, 200);
      }
      for (const path of ["/api/categories", "/api/explore/heatmap"]) {
        const response = await fetch(`${base}${path}`, { headers: { cookie } });
        assert.equal(response.status, 429);
        assert.match(response.headers.get("cache-control")!, /no-store/);
        assert.equal(Number(response.headers.get("retry-after")) > 0, true);
        assert.equal(Number(response.headers.get("retry-after")) <= 60, true);
        assert.deepEqual(await response.json(), { error: "too many requests" });
      }
      const logout = await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { cookie, origin: "http://localhost:3000" } });
      assert.equal(logout.status, 204);
      assert.match(logout.headers.get("set-cookie")!, /td-session=;/);
      assert.equal((await fetch(`${base}/api/health`, { headers: { cookie } })).status, 200);
    });
  });

  it("restricts docs and runtime diagnostics to verified administrators", async () => {
    for (const identity of [null, 7, 9]) {
      await withApi({ getActiveUserId: async () => identity, isAdmin: async (id) => id === 9 }, async (base) => {
        for (const path of ["/api/docs", "/api/admin/runtime"]) {
          const response = await fetch(`${base}${path}`);
          assert.equal(response.status, identity === null ? 401 : identity === 7 ? 403 : 200);
          assert.match(response.headers.get("cache-control")!, /no-store/);
          const body = await response.text();
          assert.equal(body.includes("DATABASE_URL"), false);
          assert.equal(body.includes("AUTH_SESSION_SECRET"), false);
        }
        const permissions = await fetch(`${base}/api/auth/permissions`);
        assert.equal(permissions.status, identity === null ? 401 : 200);
        if (identity !== null) assert.deepEqual(await permissions.json(), { data: { canViewDocs: identity === 9 } });
      });
    }
  });

  it("does not expose database status, configuration errors, or exception messages", async () => {
    await withApi({ getActiveUserId: async () => 7, isDbConfigured: () => false }, async (base) => {
      assert.equal((await fetch(`${base}/api/db/status`)).status, 404);
      const response = await fetch(`${base}/api/watchlist`, { method: "POST", headers: {
        origin: "http://localhost:3000", "content-type": "application/json",
      }, body: JSON.stringify({ keywordSlug: "test" }) });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Internal server error" });
      assert.match(response.headers.get("cache-control")!, /no-store/);
    });
    await withApi({ getActiveUserId: async () => { throw new Error("DATABASE_URL postgres://private-host password"); } }, async (base) => {
      const response = await fetch(`${base}/api/auth/me`);
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Internal server error" });
      assert.match(response.headers.get("cache-control")!, /no-store/);
    });
  });

  it("rejects malformed IDs and bodies without calling a write service", async () => {
    let writes = 0;
    await withApi({ getActiveUserId: async () => 7, isDbConfigured: () => true,
      removeWatchlistItem: async () => { writes++; return 1; }, addWatchlistItem: async () => { writes++; return 1; },
    }, async (base) => {
      for (const id of ["1abc", "0", "-1", "1.5", "9007199254740992"]) {
        const response = await fetch(`${base}/api/watchlist/${id}`, { method: "DELETE", headers: { origin: "http://localhost:3000" } });
        assert.equal(response.status, 400, id);
        assert.match(response.headers.get("cache-control")!, /no-store/);
      }
      for (const body of ["null", "{}", '{"keywordSlug":[]}', '{"keywordSlug":" "}', "{"]) {
        const response = await fetch(`${base}/api/watchlist`, { method: "POST", headers: {
          origin: "http://localhost:3000", "content-type": "application/json",
        }, body });
        assert.equal(response.status, 400, body);
      }
    });
    assert.equal(writes, 0);
  });

  it("returns400 on malformed path escapes and decodes valid literal percents only once", async () => {
    let observed: string | undefined;
    await withApi({ getKeywordDetail: async (slug) => {
      observed = slug;
      return { data: {} as never, meta: { source: "mock", updatedAt: "now" } };
    } }, async (base) => {
      const invalid = await fetch(`${base}/api/keywords/%E0%A4%A`);
      assert.equal(invalid.status, 400);
      assert.deepEqual(await invalid.json(), { error: "invalid request path" });
      const valid = await fetch(`${base}/api/keywords/100%25`);
      assert.equal(valid.status, 200);
      assert.equal(observed, "100%");
    });
  });

  it("constructs OAuth callbacks from configured public origin, rejecting Host spoofing", async () => {
    await withApi({}, async (base) => {
      const response = await fetch(`${base}/api/auth/google`, { redirect: "manual", headers: { host: "evil.example", "x-forwarded-host": "evil.example" } });
      assert.equal(response.status, 302);
      const target = new URL(response.headers.get("location")!);
      assert.equal(target.searchParams.get("redirect_uri"), "http://localhost:3000/api/auth/google/callback");
      assert.match(response.headers.get("cache-control")!, /no-store/);
      const badState = await fetch(`${base}/api/auth/google/callback?state=bad`, { headers: { cookie: "td-oauth-state=%ZZ" } });
      assert.equal(badState.status, 400);
    });
  });
});
