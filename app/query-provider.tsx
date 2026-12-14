"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { DEFAULT_GC_TIME, TRENDS_STALE_TIME } from "@/lib/query/config";
import { shouldRetry } from "@/lib/query/retry";

export default function QueryProvider({ children }: { children: ReactNode }) {
  // 모듈 전역에 두면 서버 렌더에서 요청 간 캐시가 섞인다 — 인스턴스마다 하나씩 만든다.
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: TRENDS_STALE_TIME,
            gcTime: DEFAULT_GC_TIME,
            retry: shouldRetry,
            // 기본값(true)이면 탭을 오갈 때마다 모든 쿼리가 재요청돼 레이트리밋을 태운다. 필요한 쿼리만 켠다.
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
