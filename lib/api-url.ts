/** 웹 브라우저는 same-origin /api rewrite를, 서버는 백엔드 정본을 직접 호출한다. */
export function backendOrigin(): string {
  const configured = (process.env.API_ORIGIN || process.env.NEXT_PUBLIC_API_URL)?.replace(/\/$/, "");
  if (configured) {
    const url = new URL(configured);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("API_ORIGIN must be an HTTP(S) origin without credentials or a path");
    }
    return url.origin;
  }
  if (process.env.NODE_ENV === "production") throw new Error("API_ORIGIN is not set");
  return `http://localhost:${process.env.BACKEND_PORT ?? 4000}`;
}

export function apiBase(): string {
  return typeof window === "undefined" ? backendOrigin() : "";
}

export function apiUrl(path: string): string {
  if (!path.startsWith("/api/") || path.startsWith("//")) throw new Error("API path must start with /api/");
  return `${apiBase()}${path}`;
}
