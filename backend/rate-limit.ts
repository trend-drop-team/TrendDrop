import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { ipKeyGenerator } from "express-rate-limit";
import type { Request, RequestHandler } from "express";

import { verifiedClientIp, verifyBackendRequest } from "../lib/backend-request.ts";
import { getUserId } from "../server/http/auth.ts";

export const RATE_POLICY = {
  userPerMinute: 120,
  anonymousIpPerMinute: 1200,
  serverPerMinute: 6000,
  userBurst: 10,
  anonymousBurst: 50,
  burstWindowMs: 2000,
  cooldownMs: 60_000,
  oauthPerMinute: 10,
  writesPerMinute: 20,
} as const;

type LimitInput = {
  subject: string;
  resource: string;
  minuteLimit: number;
  burstLimit: number;
  now: number;
};
export type LimitResult = { allowed: boolean; retryAfterSeconds: number };
export interface RateLimitStore { consume(input: LimitInput): Promise<LimitResult> }

/** Development/single-instance only. Expiration and a hard key cap bound memory use. */
export class MemoryRateLimitStore implements RateLimitStore {
  private entries = new Map<string, { timestamps: number[]; expiresAt: number }>();
  private blocked = new Map<string, number>();
  constructor(private readonly maxKeys = 10_000) {}

  async consume(input: LimitInput): Promise<LimitResult> {
    const { subject, resource, minuteLimit, burstLimit, now } = input;
    for (const [key, value] of this.entries) if (value.expiresAt <= now) this.entries.delete(key);
    for (const [key, until] of this.blocked) if (until <= now) this.blocked.delete(key);
    const blockedUntil = this.blocked.get(subject);
    if (blockedUntil) return denied(blockedUntil - now);
    const minuteKey = `minute:${subject}`;
    const burstKey = `burst:${subject}:${resource}`;
    const minute = this.entries.get(minuteKey)?.timestamps.filter((at) => at > now - 60_000) ?? [];
    const burst = this.entries.get(burstKey)?.timestamps.filter((at) => at > now - RATE_POLICY.burstWindowMs) ?? [];
    if (burstLimit > 0 && burst.length >= burstLimit) {
      this.entries.delete(burstKey);
      this.blocked.set(subject, now + RATE_POLICY.cooldownMs);
      return denied(RATE_POLICY.cooldownMs);
    }
    if (minute.length >= minuteLimit) return denied(minute[0]! + 60_000 - now);
    // Never evict active limits to admit a new identity: that would permit bypass by churn.
    const required = Number(!this.entries.has(minuteKey)) + Number(burstLimit > 0 && !this.entries.has(burstKey));
    if (this.entries.size + this.blocked.size + required > this.maxKeys) throw new Error("rate limit capacity exceeded");
    minute.push(now);
    this.entries.set(minuteKey, { timestamps: minute, expiresAt: now + 60_000 });
    if (burstLimit > 0) {
      burst.push(now);
      this.entries.set(burstKey, { timestamps: burst, expiresAt: now + RATE_POLICY.burstWindowMs });
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

function denied(milliseconds: number): LimitResult {
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(milliseconds / 1000)) };
}

// One atomic operation for the minute log, duplicate-request burst and shared cooldown.
// Redis TIME supplies a common clock to all function instances.
export const RATE_LIMIT_LUA = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local blocked = redis.call('PTTL', KEYS[1])
if blocked > 0 then return {0, blocked} end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - 60000)
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now - tonumber(ARGV[3]))
local burstLimit = tonumber(ARGV[2])
if burstLimit > 0 and redis.call('ZCARD', KEYS[3]) >= burstLimit then
  redis.call('SET', KEYS[1], '1', 'PX', ARGV[4])
  return {0, tonumber(ARGV[4])}
end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[1]) then
  local oldest = redis.call('ZRANGE', KEYS[2], 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + 60000 - now}
end
redis.call('ZADD', KEYS[2], now, ARGV[5])
redis.call('PEXPIRE', KEYS[2], 60000)
if burstLimit > 0 then
  redis.call('ZADD', KEYS[3], now, ARGV[5])
  redis.call('PEXPIRE', KEYS[3], ARGV[3])
end
return {1, 0}
`;

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly url: string, private readonly token: string, private readonly request: typeof fetch = fetch) {
    if (new URL(url).protocol !== "https:") throw new Error("Redis REST endpoint must use HTTPS");
  }
  async consume(input: LimitInput): Promise<LimitResult> {
    const tag = createHash("sha256").update(input.subject).digest("hex");
    const resource = createHash("sha256").update(input.resource).digest("hex");
    const prefix = `td:rate:{${tag}}`;
    const response = await this.request(this.url, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify(["EVAL", RATE_LIMIT_LUA, 3, `${prefix}:blocked`, `${prefix}:minute`, `${prefix}:burst:${resource}`,
        input.minuteLimit, input.burstLimit, RATE_POLICY.burstWindowMs, RATE_POLICY.cooldownMs, randomUUID()]),
      signal: AbortSignal.timeout(2000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("rate limit store unavailable");
    const payload = await response.json() as { result?: unknown; error?: unknown };
    const result = payload.result;
    if (payload.error || !Array.isArray(result) || result.length !== 2 ||
        ![0, 1].includes(result[0]) || typeof result[1] !== "number" || !Number.isFinite(result[1]) || result[1] < 0) {
      throw new Error("invalid rate limit store response");
    }
    return result[0] === 1 ? { allowed: true, retryAfterSeconds: 0 } : denied(result[1]);
  }
}

export function configuredRateLimitStore(): RateLimitStore {
  const pairs = [
    ["RATE_LIMIT_REDIS_REST_URL", "RATE_LIMIT_REDIS_REST_TOKEN"],
    ["KV_REST_API_URL", "KV_REST_API_TOKEN"],
    ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
  ] as const;
  for (const [urlName, tokenName] of pairs) {
    const url = process.env[urlName];
    const token = process.env[tokenName];
    if (url === undefined && token === undefined) continue;
    // The first configured pair owns both values. Never mix credentials, skip a partial pair,
    // or turn a malformed Redis configuration into a development memory fallback.
    if (!url || !token || url !== url.trim() || /\s/.test(token)) {
      return { async consume() { throw new Error("invalid rate limit store configuration"); } };
    }
    try { return new RedisRateLimitStore(url, token); }
    catch { return { async consume() { throw new Error("invalid rate limit store configuration"); } }; }
  }
  if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test" ||
      (process.env.RATE_LIMIT_SINGLE_INSTANCE === "1" && !process.env.VERCEL)) return new MemoryRateLimitStore();
  return { async consume() { throw new Error("shared rate limit store is required"); } };
}

/** Vercel overwrites this platform header. Outside Vercel, only Express's configured trust boundary applies. */
export function requestIp(request: Request): string {
  const forwardedClient = verifiedClientIp(request.method, request.originalUrl, request.headers);
  const vercelIp = process.env.VERCEL ? request.get("x-vercel-forwarded-for")?.trim() : undefined;
  const ip = forwardedClient ?? (vercelIp && isIP(vercelIp) ? vercelIp : request.ip ?? request.socket.remoteAddress ?? "unknown");
  return ipKeyGenerator(ip, 56);
}

function requestResource(request: Request): string {
  const url = new URL(request.originalUrl, "http://api.invalid");
  url.searchParams.sort();
  return `${request.method}:${url.pathname}:${url.searchParams.toString()}`;
}

/**
 * 분당 한도는 경로 구분 없이 신원 하나에 묶인 공용 카운터다(위 requestResource는 버스트에만
 * 쓰인다). `/api/trends/timeline`은 다른 읽기 응답보다 11~217배 무거워(실측 102,735B, #164/#175)
 * 이 공용 예산을 그대로 두면 익명 IP 하나가 이 경로만 반복 호출해 분당 최대 123MB
 * (anonymousIpPerMinute 1,200 × 102,735B)를 쓸 수 있다 — 로그인 사용자도 정도만 작을 뿐
 * (userPerMinute 120 × 102,735B ≈ 12MB/분) 같은 문제라 캡을 익명 IP로 한정하지 않고 "검증된
 * SSR이 아닌 모든 신원"에 적용한다. 로그인 사용자의 timeline 한도가 이 캡으로 60/분까지
 * 좁혀지는 건(기존 120/분의 절반) 의도된 것이다 — 바이트 비용은 로그인 여부와 무관하다.
 *
 * 이 캡은 일반 카운터의 `minuteLimit` 값 자체를 낮추는 게 아니라 `heavy:${kind}:${identity}`라는
 * **별도 카운터**를 하나 더 둔다 — 같은 카운터를 공유한 채 임계값만 낮추면, 그 신원이 다른
 * 경로(categories 등)에서 쓴 요청까지 이 카운터에 함께 쌓여 timeline을 한 번도 안 불렀는데도
 * 막히는 오탐이 난다(NAT 공유 IP가 다른 경로로 60회 넘게 쓴 뒤 timeline 첫 호출이 막히는 식).
 * 별도 카운터면 timeline 호출만 집계되고, 일반 카운터에도 그대로 집계돼 전체 예산은 깎인다.
 * 키에 `kind`를 넣은 건 이 메커니즘을 나중에 다른 kind의 라우트에도 쓸 때 서로 다른 heavy
 * 예산이 우연히 같은 키로 뭉치지 않게 하기 위해서다(오늘은 kind="read" 하나뿐이라 영향 없음).
 *
 * 검증된 SSR 신원(serverRequest)은 HMAC 서명이라 외부에서 위조해 이 경로를 반복 호출할 수
 * 없으므로 이 캡을 적용하지 않는다 — 전체 사이트의 정상 집계 트래픽까지 깎을 이유가 없다.
 *
 * `createRateLimiter`를 그 라우트 등록 지점(backend/server.ts)에서 호출할 때 `minuteLimitCap`으로
 * 넘긴다 — request.path 문자열과 비교하는 방식은 Express가 기본으로 관대하게 처리하는 trailing
 * slash·대소문자 변형(`/api/trends/timeline/`, `/API/...`)으로 쉽게 우회된다. 라우트별 리미터
 * 인스턴스를 쓰면 Express 라우팅이 그 변형들을 어떻게 정규화하든 같은 핸들러·같은 미들웨어로
 * 들어오므로 우회할 수 없다.
 */
export const HEAVY_READ_MINUTE_CAP = 60;

/**
 * Two independent counters can both deny the same request (e.g. a 60s burst cooldown on the
 * general counter plus a 2-second-remaining heavy-route window). Picking whichever denial happens
 * to come first would understate Retry-After and make the client retry right into the other,
 * still-active denial — so when more than one denies, the longest wait wins.
 */
export function pickDenial(general: LimitResult, heavy: LimitResult | null): LimitResult {
  const heavyIsWorseDenial = heavy !== null && !heavy.allowed && (general.allowed || heavy.retryAfterSeconds > general.retryAfterSeconds);
  if (heavyIsWorseDenial) return heavy;
  if (!general.allowed) return general;
  return { allowed: true, retryAfterSeconds: 0 };
}

export function createRateLimiter(
  store: RateLimitStore,
  kind: "read" | "write" | "oauth",
  options: { minuteLimitCap?: number } = {},
): RequestHandler {
  return async (request, response, next) => {
    try {
      // A verified session is only a quota identity here, never an authorization decision.
      const userId = getUserId(request);
      const serverRequest = kind === "read" && userId === null && verifyBackendRequest(request.method, request.originalUrl, request.headers);
      const identity = serverRequest ? "server" : userId !== null ? `user:${userId}` : `ip:${requestIp(request)}`;
      const minuteLimit = kind === "oauth" ? RATE_POLICY.oauthPerMinute : kind === "write" ? RATE_POLICY.writesPerMinute :
        serverRequest ? RATE_POLICY.serverPerMinute : userId !== null ? RATE_POLICY.userPerMinute : RATE_POLICY.anonymousIpPerMinute;
      const resource = requestResource(request);
      const now = Date.now();
      const heavyApplies = options.minuteLimitCap !== undefined && !serverRequest;
      // Run both consumes concurrently rather than sequentially — this route is already the slowest
      // one (that's the reason it has a cap at all), so a second awaited round trip would double its
      // middleware latency. The trade-off: a request the general check rejects still consumes one
      // heavy-counter slot; that's a bounded, self-healing (60s window) overcount, not a bypass.
      //
      // allSettled, not all: a store error on one call must never discard a denial the OTHER call
      // already computed — Promise.all would reject the whole pair and turn a legitimate 429 (with
      // its correct Retry-After) into a generic 503, which is both wrong and, for the narrow heavy
      // counter especially, something a client would hit far more than the error rate alone implies.
      const [generalSettled, heavySettled] = await Promise.allSettled([
        store.consume({
          subject: `${kind}:${identity}`,
          resource,
          minuteLimit,
          burstLimit: kind !== "read" || serverRequest ? 0 : userId !== null ? RATE_POLICY.userBurst : RATE_POLICY.anonymousBurst,
          now,
        }),
        heavyApplies
          ? store.consume({ subject: `heavy:${kind}:${identity}`, resource, minuteLimit: options.minuteLimitCap!, burstLimit: 0, now })
          : Promise.resolve(null),
      ]);
      const general = generalSettled.status === "fulfilled" ? generalSettled.value : null;
      const heavy = heavySettled.status === "fulfilled" ? heavySettled.value : null;
      const final = pickDenial(general ?? { allowed: true, retryAfterSeconds: 0 }, heavy);
      if (!final.allowed) {
        response.set("Cache-Control", "private, no-store").set("Retry-After", String(final.retryAfterSeconds));
        response.status(429).json({ error: "too many requests" });
        return;
      }
      // No definitive denial on either side, but at least one store call still failed outright —
      // fail closed, same as a single-call failure always has.
      if (generalSettled.status === "rejected" || heavySettled.status === "rejected") {
        throw generalSettled.status === "rejected" ? generalSettled.reason : (heavySettled as PromiseRejectedResult).reason;
      }
      next(); return;
    } catch {
      // A store outage must not silently turn distributed protection into independent per-instance limits.
      response.set("Cache-Control", "private, no-store").set("Retry-After", "5");
      response.status(503).json({ error: "service temporarily unavailable" });
    }
  };
}
