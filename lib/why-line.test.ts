import assert from "node:assert/strict";
import { test } from "node:test";

import type { KeywordRelatedContent } from "../types/api/keyword.ts";
import { newsBelowLine, pickWhyLine, splitRelated } from "./why-line.ts";

function item(kind: string, title: string, publisher: string | null = null): KeywordRelatedContent {
  return { platform: kind, title, metric: "", kind, url: "https://example.com", thumbnailUrl: null, excerpt: null, publisher, publishedAt: null };
}

test("issue가 있으면 기사보다 우선한다", () => {
  const line = pickWhyLine({ issue: "상황 요약", related: [item("news", "기사", "매체")] });
  assert.deepEqual(line, { kind: "issue", text: "상황 요약" });
});

test("issue가 없으면 첫 기사 제목과 매체를 쓴다", () => {
  const line = pickWhyLine({ issue: null, related: [item("youtube", "영상"), item("news", "첫 기사", "A일보"), item("news", "둘째", "B")] });
  assert.deepEqual(line, { kind: "news", text: "첫 기사", publisher: "A일보", url: "https://example.com" });
});

test("공백뿐인 issue는 무시한다", () => {
  assert.equal(pickWhyLine({ issue: "  ", related: [] }), null);
});

test("아무것도 없으면 null", () => {
  assert.equal(pickWhyLine({ issue: null, related: [item("youtube", "영상")] }), null);
});

test("기사 외 콘텐츠는 근거 콘텐츠로 남는다", () => {
  const { news, evidence } = splitRelated([item("news", "n"), item("youtube", "y"), item("reddit", "r")]);
  assert.equal(news.length, 1);
  assert.deepEqual(evidence.map((entry) => entry.kind), ["youtube", "reddit"]);
});

test("한 줄 요지로 쓴 기사는 목록에서 빠진다", () => {
  const a = { ...item("news", "첫", "A"), url: "https://a" };
  const b = { ...item("news", "둘", "B"), url: "https://b" };
  assert.deepEqual(newsBelowLine([a, b], pickWhyLine({ issue: null, related: [a, b] })), [b]);
  assert.deepEqual(newsBelowLine([a, b], pickWhyLine({ issue: "상황", related: [a, b] })), [a, b]);
});
