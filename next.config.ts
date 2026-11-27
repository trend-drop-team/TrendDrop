import type { NextConfig } from "next";
import { backendOrigin } from "./lib/api-url";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return {
      // /ui-kit(#123)은 개발 전용 미리보기. 페이지 안의 notFound()는 loading.tsx 스트리밍 뒤라
      // 운영에서 200으로 나간다 — 라우트에 닿기 전에 없는 경로로 돌려 진짜 404를 낸다.
      beforeFiles: [
        ...(process.env.NODE_ENV === "production" ? [{ source: "/ui-kit", destination: "/__dev-only-page" }] : []),
        { source: "/api/:path*", destination: `${backendOrigin()}/api/:path*` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
