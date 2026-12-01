import { isIP } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const NOTE = "관측된 프로세스 ID 수는 표본에서 본 값이며 동시 인스턴스 수를 증명하지 않습니다. 운영 Observability와 프록시 홉 실측을 함께 확인하세요.";

function validatedOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("invalid runtime probe configuration"); }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("invalid runtime probe configuration");
  }
  return url.origin;
}

function ip(value, prefixAllowed = false) {
  if (typeof value !== "string" || value.length > 64) return null;
  const [address, prefix, extra] = value.split("/");
  if (!isIP(address) || extra !== undefined) return null;
  if (prefix !== undefined && (!prefixAllowed || !/^\d{1,3}$/.test(prefix) || Number(prefix) > (isIP(address) === 6 ? 128 : 32))) return null;
  return value;
}

function chain(value) {
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.slice(0, 512).split(",").map(v => v.trim()) : [];
  return entries.slice(0, 16).map(v => ip(v)).filter(Boolean);
}

function observation(data) {
  if (!data || typeof data !== "object") return null;
  const instanceId = typeof data.instanceId === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(data.instanceId) ? data.instanceId : null;
  const requestIp = ip(data.requestIp);
  if (!instanceId || !requestIp) return null;
  const trustProxy = typeof data.trustProxy === "boolean" || (Number.isInteger(data.trustProxy) && data.trustProxy >= 0 && data.trustProxy <= 16) ? data.trustProxy : "custom";
  return {
    instanceId, trustProxy, clientIpKey: ip(data.clientIpKey, true), requestIp,
    remoteAddress: ip(data.remoteAddress), proxyChain: chain(data.proxyChain),
    forwardedFor: chain(data.forwardedFor), vercelForwardedFor: chain(data.vercelForwardedFor),
  };
}

/** 읽기 전용 운영 진단. 세션은 환경 변수에서 받고 반환값에는 허용한 관측값만 포함한다. */
export async function probeRuntime({
  origin = process.env.RUNTIME_API_ORIGIN,
  sessionCookie = process.env.RUNTIME_SESSION_COOKIE,
  samples = Number(process.env.RUNTIME_SAMPLES ?? 3),
  fetcher = fetch,
} = {}) {
  const target = validatedOrigin(origin);
  if (typeof sessionCookie !== "string" || !sessionCookie.trim() || sessionCookie.length > 8192 || /[\r\n]/.test(sessionCookie) || !Number.isInteger(samples) || samples < 1 || samples > 5) {
    throw new Error("invalid runtime probe configuration");
  }
  const results = [];
  for (let index = 0; index < samples; index += 1) {
    try {
      const response = await fetcher(`${target}/api/admin/runtime`, {
        method: "GET", headers: { cookie: sessionCookie, "cache-control": "no-store" },
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        results.push({ ok: false, status: response.status, reason: response.status === 401 || response.status === 403 ? "authorization denied" : "request failed" });
        break;
      }
      const payload = await response.json();
      const data = observation(payload?.data);
      if (!data) { results.push({ ok: false, status: response.status, reason: "invalid response" }); break; }
      results.push({ ok: true, status: response.status, data });
    } catch {
      results.push({ ok: false, reason: "request failed" });
      break;
    }
  }
  return { ok: results.every(sample => sample.ok), origin: target, samples: results,
    observedProcessIds: [...new Set(results.flatMap(sample => sample.ok && sample.data.instanceId ? [sample.data.instanceId] : []))], note: NOTE };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length > 2) throw new Error("environment variables only");
    const report = await probeRuntime();
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch {
    console.error("Runtime probe failed. Check RUNTIME_API_ORIGIN, RUNTIME_SESSION_COOKIE and RUNTIME_SAMPLES; credentials must be supplied through environment variables only.");
    process.exitCode = 1;
  }
}
