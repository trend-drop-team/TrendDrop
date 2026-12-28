"use client";

import { useEffect, useState } from "react";

import { formatRelativeMinutes, readStaleCache, type StaleCacheItem } from "@/lib/stale-cache";

/** 마지막으로 성공한 데이터를 localStorage에서 꺼내 보여준다. 캐시가 없으면 아무것도 그리지 않는다. */
export default function StaleCachePanel({ cacheKey }: { cacheKey: string | null }) {
  const [stale, setStale] = useState<{ heading: string; items: StaleCacheItem[]; agoLabel: string } | null>(null);

  useEffect(() => {
    // localStorage는 클라이언트에만 있으므로, 서버 렌더/최초 클라이언트 렌더 결과가 같도록
    // 마운트 후 이펙트에서만 읽는다 — 렌더 중에 읽으면 하이드레이션 불일치가 난다.
    const cached = cacheKey ? readStaleCache(cacheKey) : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 위 이유로 렌더 중 계산이 불가능하다.
    setStale(cached ? { heading: cached.heading, items: cached.items, agoLabel: formatRelativeMinutes(cached.savedAt) } : null);
  }, [cacheKey]);

  if (!stale || stale.items.length === 0) return null;

  return (
    <section className="panel watchlist-panel">
      <div className="panel-heading">
        <div>
          <p className="section-kicker">CACHED · {stale.agoLabel}</p>
          <h2 className="panel-title">{stale.heading}</h2>
        </div>
      </div>
      <ul className="watchlist">
        {stale.items.map((item, index) => (
          <li key={`${item.primary}-${index}`}>
            <div className="watch-keyword">
              <strong>{item.primary}</strong>
              {item.secondary && <p className="watch-meta">{item.secondary}</p>}
            </div>
            {item.trailing && <span className="watch-score">{item.trailing}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
