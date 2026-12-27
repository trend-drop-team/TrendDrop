import cors from "cors";
import { randomBytes, randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";

import { isAllowedOrigin } from "../lib/allowed-origins.ts";
import { MAX_KEYWORD_SLUG_LENGTH } from "../lib/watchlist-constraints.ts";
import { getCategories } from "../server/services/category.service.ts";
import { getHeatmap } from "../server/services/heatmap.service.ts";
import { getKeywordDetail, getKeywordHistory, getKeywordDetailById, getKeywordHistoryById,
  getKeywordIdentityById, getKeywordIdentityBySlug } from "../server/services/keyword.service.ts";
import { resolveOAuthUser } from "../server/services/oauth-account.service.ts";
import { dbGetUserById } from "../server/repositories/user.repository.ts";
import { getTimeline, getTrends } from "../server/services/trend.service.ts";
import { addWatchlistItem, getWatchlist, removeWatchlistItem } from "../server/services/watchlist.service.ts";
import { NotFoundError } from "../server/http/not-found.ts";
import { parseLimit, parsePeriod, parseRunId, parseWindowHours } from "../server/http/query.ts";
import { getActiveUserId } from "../server/http/active-user.ts";
import { createSession, SESSION_MAX_AGE } from "../server/http/auth.ts";
import { isDbConfigured } from "../db/index.ts";
import { isAdmin } from "../server/services/user.service.ts";
import { getAdminOverview } from "../server/services/admin.service.ts";
import { getDocList } from "../lib/docs.ts";
import { configuredRateLimitStore, createRateLimiter, HEAVY_READ_MINUTE_CAP, requestIp, type RateLimitStore } from "./rate-limit.ts";

// Render and other PaaS providers inject PORT; BACKEND_PORT is kept for local development.
const port = Number(process.env.PORT ?? process.env.BACKEND_PORT ?? 4000);
const instanceId = randomUUID();

/**
 * CORS 허용 출처.
 *
 * 어떤 경우에도 `origin: true`(전체 허용)로 떨어지지 않는다. NODE_ENV 값에 기대어
 * 막으면, NODE_ENV가 비거나 다른 값인 환경(수동 재배포, 다른 PaaS로 이전 등)에서
 * 가드가 조용히 꺼지고 전체 개방으로 돌아간다. 설정이 없을 때의 기본값 자체를
 * 닫힌 쪽(로컬 주소만)으로 두어, 최악의 경우에도 "열리는" 게 아니라 "막히는" 쪽으로 넘어지게 한다.
 */
const DEV_ORIGIN = "http://localhost:3000";
const frontendOrigin = process.env.FRONTEND_ORIGIN?.split(",").map((value) => value.trim()).filter(Boolean);

if (!frontendOrigin?.length && process.env.NODE_ENV !== "development") {
  throw new Error("FRONTEND_ORIGIN is not set. 허용할 프론트 주소를 쉼표로 구분해 넣어야 합니다.");
}

const oauthProviders = {
  kakao: {
    authorize: "https://kauth.kakao.com/oauth/authorize",
    token: "https://kauth.kakao.com/oauth/token",
    profile: "https://kapi.kakao.com/v2/user/me",
    clientId: "KAKAO_CLIENT_ID",
    clientSecret: "KAKAO_CLIENT_SECRET",
  },
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    profile: "https://openidconnect.googleapis.com/v1/userinfo",
    clientId: "GOOGLE_CLIENT_ID",
    clientSecret: "GOOGLE_CLIENT_SECRET",
  },
} as const;

/** State-changing cookie requests require an explicitly allowed Origin, in addition to SameSite. */
function requireAllowedOrigin(request: Request, response: Response): boolean {
  if (!isAllowedOrigin(request.headers.origin ?? null)) {
    response.status(403).json({ error: "forbidden origin" });
    return false;
  }
  return true;
}

/** Web authentication goes through the same-origin /api rewrite, including the OAuth callback. */
function sessionCookieOptions(maxAge: number) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true as const,
    sameSite: "lax" as const,
    secure: isProd,
    maxAge,
    path: "/",
  };
}

export function frontendRedirect(value: unknown) {
  const fallback = frontendOrigin?.[0] ?? DEV_ORIGIN;
  if (typeof value !== "string") return `${fallback}/login`;
  try {
    const url = new URL(value);
    if (frontendOrigin?.includes(url.origin) || (!frontendOrigin?.length && url.origin === DEV_ORIGIN)) return url.toString();
  } catch { /* invalid redirect falls back safely */ }
  return `${fallback}/login`;
}

export function oauthStateError(stateCookie: string | undefined, requestState: unknown) {
  try {
    const [state] = decodeURIComponent(stateCookie ?? "").split(".");
    return !state || state !== requestState ? "invalid oauth state" : null;
  } catch { return "invalid oauth state"; }
}

/** Callback origin is deployment configuration, never a caller-controlled Host header. */
function oauthCallbackUri(provider: string): string {
  const origin = process.env.PUBLIC_AUTH_ORIGIN ?? frontendOrigin?.[0] ?? DEV_ORIGIN;
  const parsed = new URL(origin);
  if (parsed.origin !== origin || !(frontendOrigin ?? [DEV_ORIGIN]).includes(origin)) {
    throw new Error("PUBLIC_AUTH_ORIGIN must be an allowed frontend origin");
  }
  return `${origin}/api/auth/${provider}/callback`;
}

const defaultDependencies = {
  getActiveUserId, isAdmin, isDbConfigured, getWatchlist, addWatchlistItem, removeWatchlistItem,
  dbGetUserById, getCategories, getTrends, getTimeline, getHeatmap, getKeywordDetail, getKeywordHistory,
  getKeywordDetailById, getKeywordHistoryById, getAdminOverview,
  getKeywordIdentityById, getKeywordIdentityBySlug,
};
export type BackendDependencies = typeof defaultDependencies & { rateLimitStore: RateLimitStore };

/** Dependency overrides belong to app construction, never to incoming request input. */
export function createApp(overrides: Partial<BackendDependencies> = {}) {
  const dependencies = { ...defaultDependencies, ...overrides };
  const app = express();
  // Vercel's IP extraction uses its overwritten platform header. Local direct connections trust no forwarding headers.
  const configuredHops = process.env.TRUST_PROXY_HOPS;
  if (configuredHops !== undefined && !/^\d+$/.test(configuredHops)) throw new Error("invalid TRUST_PROXY_HOPS");
  app.set("trust proxy", configuredHops === undefined ? false : Number(configuredHops));
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    if (/^\/api\/(?:auth|watchlist|docs|admin)(?:\/|$)/.test(request.path)) response.set("Cache-Control", "private, no-store");
    next();
  });
  app.use(cors({ origin: frontendOrigin?.length ? frontendOrigin : [DEV_ORIGIN], credentials: true }));
  app.use(express.json());
  app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    const status = (error as { status?: unknown })?.status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      response.status(status).json({ error: "invalid request body" });
      return;
    }
    next(error);
  });
  const store = overrides.rateLimitStore ?? configuredRateLimitStore();
  const oauthCallbackLimiter = createRateLimiter(store, "oauth");
  const watchlistWriteLimiter = createRateLimiter(store, "write");
  const readLimiter = createRateLimiter(store, "read");
  const timelineReadLimiter = createRateLimiter(store, "read", { minuteLimitCap: HEAVY_READ_MINUTE_CAP });

  async function requireAdmin(request: Request, response: Response, next: NextFunction) {
    try {
      const userId = await dependencies.getActiveUserId(request, { failClosed: true });
      if (userId === null) { response.status(401).json({ error: "login required" }); return; }
      if (!(await dependencies.isAdmin(userId))) { response.status(403).json({ error: "forbidden" }); return; }
      next();
    } catch (error) { next(error); }
  }

  app.get("/api/auth/permissions", async (request, response, next) => {
    try {
      const userId = await dependencies.getActiveUserId(request, { failClosed: true });
      if (userId === null) { response.status(401).json({ error: "not authenticated" }); return; }
      response.json({ data: { canViewDocs: await dependencies.isAdmin(userId) } });
    } catch (error) { next(error); }
  });

  app.get("/api/docs", requireAdmin, (_request, response) => {
    response.json({ data: getDocList() });
  });

  app.get("/api/admin/overview", requireAdmin, readLimiter, async (_request, response, next) => {
    try { response.json(await dependencies.getAdminOverview()); } catch (error) { next(error); }
  });

  // Deliberately authenticated: this is an operator observation, not a public health check.
  app.get("/api/admin/runtime", requireAdmin, (request, response) => {
    response.json({ data: {
      instanceId,
      trustProxy: app.get("trust proxy"),
      clientIpKey: requestIp(request),
      requestIp: request.ip,
      proxyChain: request.ips.slice(0, 16),
      remoteAddress: request.socket.remoteAddress,
      forwardedFor: request.get("x-forwarded-for")?.slice(0, 512) ?? null,
      vercelForwardedFor: request.get("x-vercel-forwarded-for")?.slice(0, 512) ?? null,
    } });
  });

  app.get("/api/auth/me", async (request, response, next) => {
    try {
      const userId = await dependencies.getActiveUserId(request);
      if (userId === null) { response.status(401).json({ error: "not authenticated" }); return; }
      const user = await dependencies.dbGetUserById(userId);
      if (!user) { response.status(401).json({ error: "not authenticated" }); return; }
      response.json({ data: user });
    } catch (error) { next(error); }
  });

  app.get("/api/auth/:provider", async (request, response, next) => {
    try {
      const provider = oauthProviders[request.params.provider as keyof typeof oauthProviders];
      if (!provider) { response.status(404).json({ error: "unsupported provider" }); return; }
      const redirectUri = frontendRedirect(request.query.redirect_uri);
      const callbackUri = oauthCallbackUri(String(request.params.provider));
      const state = randomBytes(24).toString("base64url");
      response.cookie("td-oauth-state", `${state}.${Buffer.from(redirectUri).toString("base64url")}`, {
        httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 600000,
      });
      const params = new URLSearchParams({ client_id: process.env[provider.clientId] ?? "", redirect_uri: callbackUri, response_type: "code", state });
      if (request.params.provider === "google") params.set("scope", "openid email profile");
      // 카카오의 동의항목은 앱 설정에서 활성화한 기본 동의항목으로 요청한다.
      // account_email/profile_nickname은 모든 앱에서 유효한 scope ID가 아니므로
      // scope 파라미터로 직접 보내면 INVALID_SCOPE가 발생할 수 있다.
      response.redirect(`${provider.authorize}?${params}`);
    } catch (error) { next(error); }
  });

  app.get("/api/auth/:provider/callback", oauthCallbackLimiter, async (request, response, next) => {
    try {
      const providerName = request.params.provider as keyof typeof oauthProviders;
      const provider = oauthProviders[providerName];
      if (!provider) { response.status(404).send("unsupported provider"); return; }
      const stateCookie = request.headers.cookie?.match(/(?:^|;\s*)td-oauth-state=([^;]+)/)?.[1];
      const stateError = oauthStateError(stateCookie, request.query.state);
      if (stateError) { response.status(400).send(stateError); return; }
      const redirectTarget = frontendRedirect(Buffer.from(decodeURIComponent(stateCookie ?? "").split(".")[1] ?? "", "base64url").toString("utf8"));
      if (typeof request.query.error === "string") {
        response.clearCookie("td-oauth-state");
        response.redirect(`${redirectTarget}?error=${encodeURIComponent(request.query.error)}`);
        return;
      }
      if (typeof request.query.code !== "string") { response.status(400).send("authorization code missing"); return; }
      const callbackUri = oauthCallbackUri(providerName);
      const tokenResponse = await fetch(provider.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: process.env[provider.clientId] ?? "", client_secret: process.env[provider.clientSecret] ?? "", redirect_uri: callbackUri, code: request.query.code }) });
      if (!tokenResponse.ok) throw new Error(`OAuth token exchange failed (${tokenResponse.status})`);
      const token = await tokenResponse.json() as { access_token?: string };
      if (!token.access_token) throw new Error("OAuth access token missing");
      const profileResponse = await fetch(provider.profile, { headers: { authorization: `Bearer ${token.access_token}` } });
      if (!profileResponse.ok) throw new Error(`OAuth profile request failed (${profileResponse.status})`);
      const profile = await profileResponse.json() as {
        id?: number; // 카카오 고유 사용자 ID
        sub?: string; // 구글 고유 사용자 ID(OpenID sub)
        email?: string;
        email_verified?: boolean; // 구글: 이메일 소유가 실제로 확인됐는지
        name?: string;
        properties?: { nickname?: string };
        kakao_account?: { email?: string; is_email_verified?: boolean; name?: string; profile?: { nickname?: string } };
      };
      const providerId = providerName === "google" ? profile.sub : (profile.id != null ? String(profile.id) : null);
      if (!providerId) throw new Error("OAuth provider did not return a stable user id");
      const rawEmail = profile.email ?? profile.kakao_account?.email ?? null;
      // provider가 이메일 소유를 보증했을 때만 검증된 것으로 본다(#83) — 카카오는 이메일 동의
      // 자체가 선택이라 kakao_account가 없거나 is_email_verified가 없을 수 있는데, 그런 경우를
      // "검증됨"으로 잘못 보면 미검증 이메일로 기존 계정을 가로챌 수 있다.
      const emailVerified = providerName === "google"
        ? profile.email_verified === true
        : profile.kakao_account?.is_email_verified === true;
      const name = profile.name
        ?? profile.kakao_account?.name
        ?? profile.kakao_account?.profile?.nickname
        ?? profile.properties?.nickname
        ?? null;
      const user = await resolveOAuthUser({ provider: providerName, providerId, email: rawEmail, emailVerified, name });
      response.clearCookie("td-oauth-state");
      response.cookie("td-session", createSession(user.id), sessionCookieOptions(SESSION_MAX_AGE * 1000));
      response.redirect(`${redirectTarget}?success=1`);
    } catch (error) { next(error); }
  });

  app.post("/api/auth/logout", (request, response) => {
    if (!requireAllowedOrigin(request, response)) return;
    const cookieOptions = sessionCookieOptions(0);
    response.clearCookie("td-session", { httpOnly: cookieOptions.httpOnly, sameSite: cookieOptions.sameSite,
      secure: cookieOptions.secure, path: cookieOptions.path });
    response.status(204).end();
  });

  app.get("/health", (_request, response) => response.json({ ok: true }));
  app.get("/api/health", (_request, response) => response.json({ ok: true }));

  app.get("/api/categories", readLimiter, async (_request, response, next) => {
    try { response.json(await dependencies.getCategories()); } catch (error) { next(error); }
  });

  app.get("/api/trends", readLimiter, async (request, response, next) => {
    try {
      const { period, category, limit, runId } = request.query;
      response.json(await dependencies.getTrends({
        period: parsePeriod(typeof period === "string" ? period : null),
        category: typeof category === "string" ? category : undefined,
        limit: parseLimit(typeof limit === "string" ? limit : null),
        runId: parseRunId(typeof runId === "string" ? runId : null),
      }));
    } catch (error) { next(error); }
  });

  app.get("/api/trends/timeline", timelineReadLimiter, async (request, response, next) => {
    try {
      const value = request.query.limit;
      response.json(await dependencies.getTimeline(parseLimit(typeof value === "string" ? value : null)));
    } catch (error) { next(error); }
  });

  app.get("/api/explore/heatmap", readLimiter, async (request, response, next) => {
    try {
      const value = request.query.window;
      response.json(await dependencies.getHeatmap(parseWindowHours(typeof value === "string" ? value : null)));
    } catch (error) { next(error); }
  });

  app.get("/api/keywords/:slug", readLimiter, async (request, response, next) => {
    try { response.json(await dependencies.getKeywordDetail(String(request.params.slug))); } catch (error) { next(error); }
  });

  app.get("/api/keywords/:slug/history", readLimiter, async (request, response, next) => {
    try {
      const value = request.query.window;
      response.json(await dependencies.getKeywordHistory(
        String(request.params.slug),
        parseWindowHours(typeof value === "string" ? value : null),
      ));
    } catch (error) { next(error); }
  });

  function keywordId(request: Request, response: Response): number | null {
    const raw = String(request.params.id);
    const id = Number(raw);
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id) || id > 2_147_483_647) {
      response.status(400).json({ error: "invalid keyword id" });
      return null;
    }
    return id;
  }

  // Keep legacy /:slug/history above this route: "id" remains a valid legacy slug.
  app.get("/api/keywords/id/:id", readLimiter, async (request, response, next) => {
    try {
      const id = keywordId(request, response);
      if (id !== null) response.json(await dependencies.getKeywordDetailById(id));
    } catch (error) { next(error); }
  });

  app.get("/api/keywords/id/:id/history", readLimiter, async (request, response, next) => {
    try {
      const id = keywordId(request, response);
      if (id === null) return;
      const value = request.query.window;
      response.json(await dependencies.getKeywordHistoryById(id,
        parseWindowHours(typeof value === "string" ? value : null)));
    } catch (error) { next(error); }
  });

  app.get("/api/keyword-identity/id/:id", readLimiter, async (request, response, next) => {
    try {
      const id = keywordId(request, response);
      if (id !== null) response.json(await dependencies.getKeywordIdentityById(id));
    } catch (error) { next(error); }
  });

  app.get("/api/keyword-identity/slug/:slug", readLimiter, async (request, response, next) => {
    try { response.json(await dependencies.getKeywordIdentityBySlug(String(request.params.slug))); } catch (error) { next(error); }
  });

  /** 로그인 여부를 확인하고, 아니면 401을 바로 써서 보낸다. 통과 시 userId를 돌려준다. */
  async function requireUserId(request: Request, response: Response): Promise<number | null> {
    const userId = await dependencies.getActiveUserId(request);
    if (userId === null) response.status(401).json({ error: "login required" });
    return userId;
  }

  /** 쓰기는 mock으로 대신할 수 없다 — DB 없이 성공을 돌려주면 저장된 척하는 UI가 된다. */
  function requireDbConfigured(response: Response): boolean {
    if (dependencies.isDbConfigured()) return true;
    response.status(500).json({ error: "Internal server error" });
    return false;
  }

  /** 3.6 GET /api/watchlist — 저장한 키워드 목록. */
  async function requireWatchlistUser(request: Request, response: Response, next: NextFunction) {
    try {
      const userId = await requireUserId(request, response);
      if (userId === null) return;
      response.locals.authenticatedUserId = userId;
      next();
    } catch (error) { next(error); }
  }

  app.get("/api/watchlist", requireWatchlistUser, readLimiter, async (_request, response, next) => {
    try {
      const userId = response.locals.authenticatedUserId as number;
      if (!requireDbConfigured(response)) return;
      response.json(await dependencies.getWatchlist(userId));
    } catch (error) { next(error); }
  });

  /** 3.6 POST /api/watchlist { keywordSlug } — 추가(중복은 기존 항목을 그대로 돌려준다). */
  app.post("/api/watchlist", watchlistWriteLimiter, async (request, response, next) => {
    try {
      if (!requireAllowedOrigin(request, response)) return;
      const userId = await requireUserId(request, response);
      if (userId === null) return;
      if (!requireDbConfigured(response)) return;

      const { keywordSlug } = (request.body ?? {}) as { keywordSlug?: unknown };
      if (typeof keywordSlug !== "string" || keywordSlug.trim() === "" || keywordSlug.length > MAX_KEYWORD_SLUG_LENGTH) {
        response.status(400).json({ error: "keywordSlug is required" });
        return;
      }

      const slug = keywordSlug.trim();
      const id = await dependencies.addWatchlistItem(userId, slug);
      response.status(201).json({ data: { id, keywordSlug: slug } });
    } catch (error) { next(error); }
  });

  /** 3.6 DELETE /api/watchlist/:id — 삭제. 남의 항목이면 404(존재 여부를 흘리지 않는다). */
  app.delete("/api/watchlist/:id", watchlistWriteLimiter, async (request, response, next) => {
    try {
      if (!requireAllowedOrigin(request, response)) return;
      const userId = await requireUserId(request, response);
      if (userId === null) return;
      if (!requireDbConfigured(response)) return;

      const rawId = String(request.params.id);
      const itemId = Number(rawId);
      if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(itemId)) {
        response.status(400).json({ error: "invalid watchlist id" });
        return;
      }

      const removed = await dependencies.removeWatchlistItem(userId, itemId);
      if (removed === 0) { response.status(404).json({ error: "watchlist item not found" }); return; }

      response.json({ data: { id: itemId } });
    } catch (error) { next(error); }
  });

  // 매치되지 않은 경로. 없으면 Express 기본 404가 프레임워크를 그대로 드러낸다.
  app.use((_request, response) => {
    response.status(404).json({ error: "not found" });
  });

  /**
   * 에러 → 상태 코드 변환.
   *
   * 에러 메시지를 정규식으로 훑어 상태를 정하지 않는다 — 서비스 쪽 문구를 한 줄 고치면
   * 404가 조용히 500이 되고, 그 404에 기대는 상세 페이지의 notFound() 처리가 같이 깨진다.
   * 타입으로만 가른다.
   *
   * 500일 때 내부 메시지를 그대로 내려보내지 않는다(DB 접속 문자열 등이 섞여 나갈 수 있다).
   * 원인은 서버 로그에만 남긴다.
   */
  app.use((error: unknown, request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof URIError) {
      response.status(400).json({ error: "invalid request path" });
      return;
    }
    if (error instanceof NotFoundError) {
      response.status(404).json({ error: "not found" });
      return;
    }

    console.error(`[api] ${request.method} ${request.originalUrl} failed:`, error);
    response.status(500).json({ error: "Internal server error" });
  });

  return app;
}

export const app = createApp();

// Vercel imports this module as a Function handler; only the local entrypoint
// should open a long-lived HTTP listener.
if (!process.env.VERCEL && process.env.NODE_ENV !== "test") {
  app.listen(port, () => console.log(`TrendDrop API listening on http://localhost:${port}`));
}

export default app;
