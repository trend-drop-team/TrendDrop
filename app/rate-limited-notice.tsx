"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import StaleCachePanel from "@/app/stale-cache-panel";

const DEFAULT_WAIT_LABEL = "1분 정도";

/** 429는 서버 장애가 아니므로 에러 바운더리 대신 이 안내로 대신한다. cacheKey는 stale-cache-writer 키와 같아야 한다. */
export default function RateLimitedNotice({
  cacheKey,
  retryAfterSeconds,
}: {
  cacheKey: string | null;
  retryAfterSeconds: number | null;
}) {
  const router = useRouter();
  // 0초는 "0초 뒤"로 읽혀 어색하므로 값이 없을 때와 같은 안내를 쓴다.
  const waitLabel = retryAfterSeconds ? `${retryAfterSeconds}초` : DEFAULT_WAIT_LABEL;

  return (
    <div className="page-shell">
      <main className="app-main">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">BUSY</p>
              <h1 className="panel-title">요청이 많아 잠시 제한되고 있습니다</h1>
            </div>
          </div>

          <div className="empty-state-box">
            <p>
              짧은 시간에 요청이 몰려 잠시 제한되고 있어요. {waitLabel} 뒤 다시 시도해 주세요. 서버 장애가
              아니니 잠시만 기다려 주세요.
            </p>
          </div>

          <div className="board-controls">
            <button type="button" className="primary-button" onClick={() => router.refresh()}>
              다시 시도
            </button>
            <Link href="/" className="ghost-button link-button">
              홈으로 이동
            </Link>
          </div>
        </section>

        <StaleCachePanel cacheKey={cacheKey} />
      </main>
    </div>
  );
}
