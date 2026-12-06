/** 키워드별 Google 뉴스 RSS 검색 — 상세 화면 근거 기사용. 실패는 삼키지 않고 호출자에게 전파한다. */
import { clean } from "./http.mjs";
import { normalize } from "../trend-ranking.mjs";

export const EVIDENCE_TIMEOUT_MS = 10_000;

const MAX_AGE_MS = 48 * 60 * 60 * 1000;
// 발행 시각 시계 오차 허용치
const MAX_FUTURE_MS = 60 * 60 * 1000;
const MAX_ITEMS = 5;

// clean() 이 태그를 지우므로 CDATA 래퍼는 그 전에 벗겨야 제목이 사라지지 않는다.
function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  if (!m) return undefined;
  return clean(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")) || undefined;
}

function splitPublisher(rawTitle, source) {
  if (source) {
    const suffix = ` - ${source}`;
    return { title: rawTitle.endsWith(suffix) ? rawTitle.slice(0, -suffix.length).trim() : rawTitle, publisher: source };
  }
  const at = rawTitle.lastIndexOf(" - ");
  if (at <= 0) return { title: rawTitle, publisher: undefined };
  return { title: rawTitle.slice(0, at).trim(), publisher: rawTitle.slice(at + 3).trim() || undefined };
}

export function parse(xml) {
  if (typeof xml !== "string" || !/<rss\b/i.test(xml) || !/<channel\b/i.test(xml)) {
    throw new Error("Google 뉴스 RSS 형식 오류: rss/channel 없음");
  }
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const rawTitle = tagText(block, "title");
    const url = tagText(block, "link");
    const published = Date.parse(tagText(block, "pubDate") ?? "");
    if (!rawTitle || !url || Number.isNaN(published)) continue;
    const { title, publisher } = splitPublisher(rawTitle, tagText(block, "source"));
    if (!title) continue;
    items.push({ title, publisher, url, publishedAt: new Date(published).toISOString() });
  }
  return items;
}

function isHttpUrl(url) {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function keywordWords(keyword) {
  const words = typeof keyword === "string"
    ? keyword.normalize("NFKC").trim().replace(/^#+/, "").split(/\s+/).map(normalize).filter(Boolean)
    : [];
  if (!words.length) throw new Error("검색 키워드가 비어 있음");
  return words;
}

// 짧은 영문·숫자 키워드("ai")가 "said" 같은 단어 중간에 걸리지 않도록 경계를 요구한다.
function titleHasWord(word, spaced, squashed) {
  if (!/^[a-z0-9]+$/.test(word)) return squashed.includes(word);
  return new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`).test(spaced);
}

export function relevant(items, keyword, now = new Date()) {
  const words = keywordWords(keyword);
  const seenUrls = new Set();
  const seenTitles = new Set();
  return items
    .filter((item) => {
      const age = now.getTime() - Date.parse(item.publishedAt);
      if (!(age <= MAX_AGE_MS && age >= -MAX_FUTURE_MS)) return false;
      const spaced = item.title.normalize("NFKC").toLowerCase();
      const squashed = normalize(item.title);
      return words.every((w) => titleHasWord(w, spaced, squashed)) && isHttpUrl(item.url);
    })
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((item) => {
      const title = normalize(item.title);
      if (seenUrls.has(item.url) || seenTitles.has(title)) return false;
      seenUrls.add(item.url);
      seenTitles.add(title);
      return true;
    })
    .slice(0, MAX_ITEMS);
}

export async function collect(keyword, { fetchImpl = fetch, now = new Date() } = {}) {
  keywordWords(keyword);
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(keyword)}&hl=ko&gl=KR&ceid=KR:ko`;
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(EVIDENCE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Google 뉴스 HTTP ${response.status}`);
  return relevant(parse(await response.text()), keyword, now);
}
