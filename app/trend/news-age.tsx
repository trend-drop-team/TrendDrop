"use client";

import { useEffect, useState } from "react";

import { dateTimeLabel, relativeTime } from "@/lib/utils/date";

/**
 * 발행 시각 표시. SSR과 첫 클라이언트 렌더는 고정 날짜 문구로 일치시키고,
 * 현재 시각이 필요한 상대 표기는 마운트 후 rAF 콜백에서 바꾼다.
 */
export default function NewsAge({ publishedAt }: { publishedAt: string }) {
  const [relative, setRelative] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setRelative(relativeTime(new Date(publishedAt), new Date())));
    return () => cancelAnimationFrame(frame);
  }, [publishedAt]);

  return <time dateTime={publishedAt}>{relative ?? dateTimeLabel(publishedAt)}</time>;
}
