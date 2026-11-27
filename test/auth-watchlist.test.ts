import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Express } from "express";

import { createSession, getUserId, SESSION_MAX_AGE } from "../server/http/auth";
import { createApp, frontendRedirect, oauthStateError } from "../backend/server";

const ALLOWED_ORIGIN = "http://localhost:3000";

async function withApi(app: Express, run: (base: string) => Promise<void>) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

describe("watchlist backend authentication contracts", () => {
  it("rejects unauthenticated GET, POST, and DELETE with 401", async () => {
    await withApi(createApp(), async base => {
      for (const method of ["GET", "POST", "DELETE"]) {
        const response = await fetch(`${base}/api/watchlist${method === "DELETE" ? "/1" : ""}`, {
          method, headers: { origin: ALLOWED_ORIGIN, "content-type": "application/json" },
          ...(method === "POST" ? { body: JSON.stringify({ keywordSlug: "test" }) } : {}),
        });
        assert.equal(response.status, 401);
        assert.match(response.headers.get("cache-control") ?? "", /no-store/);
        await response.text();
      }
    });
  });

  it("rejects disallowed and missing Origin with 403 before writes", async () => {
    let removed = false;
    await withApi(createApp({ getActiveUserId: async () => 2, removeWatchlistItem: async () => { removed = true; return 1; } }), async base => {
      for (const origin of ["https://evil.example", null]) {
        const response = await fetch(`${base}/api/watchlist/1`, {
          method: "DELETE", headers: origin ? { origin } : {},
        });
        assert.equal(response.status, 403);
        await response.text();
      }
    });
    assert.equal(removed, false);
  });

  it("passes the authenticated owner to deletion and returns404 for another user's item", async () => {
    const calls: [number, number][] = [];
    await withApi(createApp({
      getActiveUserId: async () => 2,
      isDbConfigured: () => true,
      removeWatchlistItem: async (userId, itemId) => { calls.push([userId, itemId]); return 0; },
    }), async base => {
      const response = await fetch(`${base}/api/watchlist/41`, {
        method: "DELETE", headers: { origin: ALLOWED_ORIGIN, cookie: `td-session=${createSession(2)}` },
      });
      assert.equal(response.status, 404);
      await response.text();
    });
    assert.deepEqual(calls, [[2, 41]]);
  });
});

describe("session validation", () => {
  it("accepts a signed session but rejects forged and expired sessions", () => {
    const valid = createSession(7);
    const request = (session: string) => new Request("http://localhost", { headers: { cookie: `td-session=${session}` } });
    assert.equal(getUserId(request(valid)), 7);
    assert.equal(getUserId(request(`${valid.slice(0, -1)}x`)), null);
    const expiresAt = Math.floor(Date.now() / 1000) - 1;
    const payload = `7.${expiresAt}`;
    const signature = createHmac("sha256", process.env.AUTH_SESSION_SECRET!).update(payload).digest("base64url");
    assert.equal(getUserId(request(`${payload}.${signature}`)), null);
    assert.equal(SESSION_MAX_AGE > 0, true);
  });
});

describe("OAuth route contracts", () => {
  it("returns 400 for an OAuth state mismatch without contacting the provider", () => {
    assert.equal(oauthStateError(undefined, "wrong"), "invalid oauth state");
    assert.equal(oauthStateError("expected-state.encoded-target", "wrong"), "invalid oauth state");
  });
  it("falls back to the configured login origin for a disallowed redirect", () => {
    assert.equal(frontendRedirect("https://evil.example/account"), "http://localhost:3000/login");
    assert.equal(frontendRedirect("not a URL"), "http://localhost:3000/login");
  });
});
