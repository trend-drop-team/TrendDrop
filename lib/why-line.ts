import type { KeywordDetail, KeywordRelatedContent } from "../types/api/keyword.ts";

export type WhyLine =
  | { kind: "issue"; text: string }
  | { kind: "news"; text: string; publisher: string | null; url: string };

export function isNewsItem(item: KeywordRelatedContent): boolean {
  return item.kind === "news";
}

/** 기사(왜 뜨나 목록)와 그 외 근거 콘텐츠로 나눈다. 순서는 유지한다. */
export function splitRelated(related: KeywordRelatedContent[]): {
  news: KeywordRelatedContent[];
  evidence: KeywordRelatedContent[];
} {
  return {
    news: related.filter(isNewsItem),
    evidence: related.filter((item) => !isNewsItem(item)),
  };
}

/** 한 줄 요약 우선순위: 파이프라인 issue → 최신 기사 제목(rank 1이 앞) → 없음. */
export function pickWhyLine(detail: Pick<KeywordDetail, "issue" | "related">): WhyLine | null {
  const issue = detail.issue?.trim();
  if (issue) return { kind: "issue", text: issue };

  const first = detail.related.find((item) => isNewsItem(item) && item.title.trim());
  if (first) return { kind: "news", text: first.title, publisher: first.publisher, url: first.url };

  return null;
}

/** 한 줄 요지로 이미 보여 준 기사는 목록에서 뺀다. */
export function newsBelowLine(news: KeywordRelatedContent[], line: WhyLine | null): KeywordRelatedContent[] {
  if (line?.kind !== "news") return news;
  const index = news.findIndex((item) => item.url === line.url);
  return index < 0 ? news : news.filter((_, i) => i !== index);
}
