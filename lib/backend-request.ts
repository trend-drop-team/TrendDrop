import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

/** 서버 간 공개 조회용 자격증명. 세션 서명키와 분리하며 브라우저 모듈에서 import하지 않는다.
 * 경로에 묶인 안정된 HMAC을 사용하므로 Next의 60초 fetch 캐시 키가 요청마다 바뀌지 않는다.
 * HTTPS 전송이 필수이며 서명을 가진 서버 요청도 백엔드의 별도 예산을 적용받는다. */
export function signBackendRequest(method: string, path: string): Record<string, string> {
  const secret = process.env.BACKEND_PROXY_SECRET;
  if (!secret || secret.length < 32) return {};
  return {
    "x-trenddrop-ssr-signature": createHmac("sha256", secret)
      .update(`${method.toUpperCase()}\n${path}`).digest("hex"),
  };
}

export function verifyBackendRequest(
  method: string,
  path: string,
  headers: Record<string, string | string[] | undefined>,
): boolean {
  const signature = headers["x-trenddrop-ssr-signature"];
  const expected = signBackendRequest(method, path)["x-trenddrop-ssr-signature"];
  if (!expected || typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"));
}

/** 웹 프록시의 클라이언트 IP 전달은 SSR 서비스 자격증명과 별도 서명 영역을 쓴다. */
export function signClientRequest(method: string, path: string, ip: string): Record<string, string> {
  const secret = process.env.BACKEND_PROXY_SECRET;
  if (!secret || secret.length < 32 || !isIP(ip)) return {};
  return {
    "x-trenddrop-client-ip": ip,
    "x-trenddrop-client-signature": createHmac("sha256", secret)
      .update(`client\n${method.toUpperCase()}\n${path}\n${ip}`).digest("hex"),
  };
}

export function verifiedClientIp(
  method: string,
  path: string,
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const ip = headers["x-trenddrop-client-ip"];
  const signature = headers["x-trenddrop-client-signature"];
  if (typeof ip !== "string" || typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const expected = signClientRequest(method, path, ip)["x-trenddrop-client-signature"];
  if (!expected || !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) return null;
  return ip;
}
