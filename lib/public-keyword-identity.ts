import { signBackendRequest } from "./backend-request";
import { validKeywordId } from "./keyword-url";

export type PublicKeywordIdentity = { keywordId: number; slug: string };
export class IdentityLookupError extends Error {
  constructor(readonly status: number) { super("Keyword identity unavailable"); }
}

/** Proxy의 fetch는 Next Data Cache를 사용하지 않는다. 공개 identity만 프로세스당 잠시 보관한다.
 * 권한·쿠키·오류는 저장하지 않으며 재시작/다중 인스턴스는 각각 독립적인 최적화다. */
export class PublicKeywordIdentityCache {
  private values = new Map<string, { identity: PublicKeywordIdentity; expiresAt: number }>();
  private pending = new Map<string, Promise<PublicKeywordIdentity>>();
  constructor(
    private readonly request: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now,
    private readonly capacity = 1000,
    private readonly ttlMs = 60_000,
  ) {}

  async get(origin: string, path: string): Promise<PublicKeywordIdentity> {
    if (!/^\/api\/keyword-identity\/(?:id|slug)\/[^/?#]+$/.test(path)) throw new IdentityLookupError(400);
    const key = `${origin}${path}`;
    const now = this.now();
    for (const [entryKey, entry] of this.values) if (entry.expiresAt <= now) this.values.delete(entryKey);
    const cached = this.values.get(key);
    if (cached) return { ...cached.identity };
    const pending = this.pending.get(key);
    if (pending) return { ...await pending };
    if (this.pending.size >= this.capacity) throw new IdentityLookupError(503);
    const lookup = this.load(origin, path).then(identity => {
      if (this.values.size >= this.capacity) this.values.delete(this.values.keys().next().value!);
      this.values.set(key, { identity, expiresAt: this.now() + this.ttlMs });
      return identity;
    });
    this.pending.set(key, lookup);
    try { return { ...await lookup }; }
    finally { this.pending.delete(key); }
  }

  private async load(origin: string, path: string): Promise<PublicKeywordIdentity> {
    const headers = signBackendRequest("GET", path);
    if (process.env.NODE_ENV === "production" && !headers["x-trenddrop-ssr-signature"]) throw new IdentityLookupError(503);
    const response = await this.request(`${origin}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new IdentityLookupError(response.status === 404 ? 404 : 503);
    const result = await response.json() as { data?: { keywordId?: unknown; slug?: unknown } };
    if (!validKeywordId(result.data?.keywordId) || typeof result.data.slug !== "string" || !result.data.slug) throw new IdentityLookupError(503);
    return { keywordId: result.data.keywordId, slug: result.data.slug };
  }
}
