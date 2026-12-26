/** 한국 X 트렌드 목록만 1회 조회한다. 본문 검색·재시도·미러 폴백은 없다. */
import { FETCH_TIMEOUT_MS } from "./http.mjs";

export function parse(body) {
  if (!Array.isArray(body?.data) || !body.data.length) {
    throw new Error("X 트렌드 API 응답 오류 또는 빈 목록");
  }
  const seen = new Set();
  return body.data.slice(0, 50).flatMap((trend, index) => {
    const name = trend?.trend_name;
    if (typeof name !== "string" || !name.trim()) {
      throw new Error("X 트렌드 항목 형식 오류");
    }
    const text = name.trim();
    if (seen.has(text)) return [];
    seen.add(text);

    // 공식 API에는 rank 필드가 없다. 배열 위치를 기존 점수식에 넘긴다.
    const meta = { rank: index + 1, provider: "x-api" };
    if (Number.isSafeInteger(trend.tweet_count) && trend.tweet_count >= 0) {
      meta.tweetCount = trend.tweet_count;
    }
    return [{ source: "xtrends", unit: "title", text, meta }];
  });
}

export async function collect() {
  const token = process.env.X_BEARER_TOKEN?.trim();
  if (!token) throw new Error("X_BEARER_TOKEN 미설정");
  const response = await fetch("https://api.x.com/2/trends/by/woeid/23424868?max_trends=50", {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`X 트렌드 API HTTP ${response.status}`);
  return parse(await response.json());
}
