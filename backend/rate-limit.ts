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

export function createRateLimiter(store: RateLimitStore, kind: "read" | "write" | "oauth"): RequestHandler {
  return async (request, response, next) => {
    try {
      // A verified session is only a quota identity here, never an authorization decision.
      const userId = getUserId(request);
      const serverRequest = kind === "read" && userId === null && verifyBackendRequest(request.method, request.originalUrl, request.headers);
      const identity = serverRequest ? "server" : userId !== null ? `user:${userId}` : `ip:${requestIp(request)}`;
      const minuteLimit = kind === "oauth" ? RATE_POLICY.oauthPerMinute : kind === "write" ? RATE_POLICY.writesPerMinute :
        serverRequest ? RATE_POLICY.serverPerMinute : userId !== null ? RATE_POLICY.userPerMinute : RATE_POLICY.anonymousIpPerMinute;
      const result = await store.consume({
        subject: `${kind}:${identity}`,
        resource: requestResource(request),
        minuteLimit,
        burstLimit: kind !== "read" || serverRequest ? 0 : userId !== null ? RATE_POLICY.userBurst : RATE_POLICY.anonymousBurst,
        now: Date.now(),
      });
      if (result.allowed) { next(); return; }
      response.set("Cache-Control", "private, no-store").set("Retry-After", String(result.retryAfterSeconds));
      response.status(429).json({ error: "too many requests" });
    } catch {
      // A store outage must not silently turn distributed protection into independent per-instance limits.
      response.set("Cache-Control", "private, no-store").set("Retry-After", "5");
      response.status(503).json({ error: "service temporarily unavailable" });
    }
  };
}
