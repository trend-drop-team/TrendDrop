import { test } from "node:test";
import assert from "node:assert/strict";
import { extractNew, candidatesOf, groundedIssue, linkCandidates, scoreCandidates, snapshotCounts, rankSkipReason } from "./trend-ranking.mjs";
import { ISSUE_CATEGORIES } from "./issue-prompt.mjs";
const row = (site, text, rank = 1, bucket = 12, channel = "ch") => ({ site, kind: "title", text, textHash: `${site}:${text}:${channel}`, bucketAt: `2026-11-24T${bucket}:00:00.000Z`, videoId: site === "youtube" ? `${text}:${channel}` : null, meta: { rank, channelId: channel } });
const cacheFor = (rows) => new Map(rows.filter((r) => r.site !== "xtrends").map((r) => [r.textHash, { keywords: [{ name: r.text, category: "작품·콘텐츠" }] }]));

test("실제 흐름: X 추출 생략, 다른 소스 추출 1회, 별칭 연결 1회, 교차 점수", async () => {
  const rows = [row("xtrends", "두쫀쿠"), row("youtube", "두바이 쫀득 쿠키"), row("gtrends", "두쫀쿠")];
  const calls = [];
  const generate = async (_model, system, user) => {
    calls.push({ system, user });
    if (calls.length === 1) return { items: [
      { id: 1, timeliness: "buzz", keywords: [{ name: "두바이 쫀득 쿠키", surface: "두바이 쫀득 쿠키", category: "기업·주식" }] },
      { id: 2, timeliness: "buzz", keywords: [{ name: "두쫀쿠", surface: "두쫀쿠", category: "기업·주식" }] },
    ] };
    return { groups: [[1, 2]] };
  };
  const cache = new Map();
  const extracted = await extractNew(rows, cache, { generate });
  assert.equal(extracted.requests, 1);
  assert.ok(!calls[0].user.includes("X트렌드"));
  const candidates = candidatesOf(rows, cache);
  const links = await linkCandidates(candidates, { generate });
  const ranked = scoreCandidates(candidates, links.groups);
  assert.equal(calls.length, 2);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].score, 105);
  assert.equal(ranked[0].crossBonus, 20);
  assert.equal((await extractNew(rows, cache, { generate })).requests, 0);
});

test("댓글과 커뮤니티 제외, X 단독·유튜브 단독·Google 단독 후보도 진입", () => {
  const rows = [row("xtrends", "X단독"), row("youtube", "영상단독"), row("gtrends", "검색단독"), row("dcbest", "제외"), { ...row("youtube", "댓글"), kind: "comment" }];
  const ranked = scoreCandidates(candidatesOf(rows, cacheFor(rows)), []);
  assert.deepEqual(new Set(ranked.map((c) => c.term)), new Set(["X단독", "영상단독", "검색단독"]));
});

test("반복 버킷·동일 채널·별칭은 중복 점수가 없고 수집됐지만 순위에 없던 회차는 0점", () => {
  const rows = [row("xtrends", "#새밈"), row("xtrends", "새 밈"), row("youtube", "새 밈"), row("youtube", "새 밈", 1, 13), row("xtrends", "다른 말", 1, 13)];
  const ranked = scoreCandidates(candidatesOf(rows, cacheFor(rows)), []);
  const meme = ranked.find((c) => c.term === "새 밈");
  assert.equal(meme.score, 50 / 2 + 10 + 10);
});

test("수집 주기가 3시간이어도 계속 1위면 X 50점·Google 25점 (수집하지 않은 시간은 0점이 아니다)", () => {
  const rows = [row("xtrends", "계속1위", 1, 12), row("xtrends", "계속1위", 1, 15), row("gtrends", "검색1위", 1, 12), row("gtrends", "검색1위", 1, 15)];
  const ranked = scoreCandidates(candidatesOf(rows, cacheFor(rows)), []);
  assert.deepEqual(ranked.map((c) => [c.term, c.score]), [["계속1위", 50], ["검색1위", 25]]);
});

test("X 수집이 빠진 회차는 X 평균에서 제외하고 Google 회차 수와 따로 센다", () => {
  const rows = [row("xtrends", "X만", 1, 15), row("gtrends", "검색어", 1, 12), row("gtrends", "검색어", 1, 15)];
  const ranked = scoreCandidates(candidatesOf(rows, cacheFor(rows)), []);
  assert.deepEqual(ranked.map((c) => [c.term, c.score]), [["X만", 50], ["검색어", 25]]);
});

test("추출이 밀려 후보가 없는 회차도 수집 회차로 세어 이전 회차 순위가 만점이 되지 않는다", () => {
  const rows = [row("gtrends", "이전1위", 1, 12), row("gtrends", "아직 추출 전", 1, 15)];
  const cache = cacheFor([rows[0]]);
  const ranked = scoreCandidates(candidatesOf(rows, cache), [], { snapshots: snapshotCounts(rows) });
  assert.deepEqual(ranked.map((c) => [c.term, c.score]), [["이전1위", 12.5]]);
});

test("기본 저장 개수는 20개다", () => {
  const rows = Array.from({ length: 25 }, (_, i) => row("xtrends", `말${i}`, i + 1));
  const ranked = scoreCandidates(candidatesOf(rows, new Map()), []);
  assert.equal(ranked.length, 20);
  assert.equal(ranked.at(-1).term, "말19");
});

test("신규 원문 51개도 1회만 추출하고 초과분은 다음 실행에서 처리", async () => {
  const rows = Array.from({ length: 51 }, (_, i) => row("youtube", `키워드${i}`));
  let calls = 0;
  const generate = async (_m, _s, user) => { calls++; return { items: JSON.parse(user).items.map((_, i) => ({ id: i + 1, keywords: [] })) }; };
  const cache = new Map();
  assert.equal((await extractNew(rows, cache, { generate })).deferred, 1);
  assert.equal(calls, 1);
  assert.equal((await extractNew(rows, cache, { generate })).extracted, 1);
  assert.equal(calls, 2);
});

test("미등록 ID가 든 그룹은 버리고 나머지 그룹은 쓴다 (랭킹 전체를 실패시키지 않는다)", async () => {
  const candidates = candidatesOf([row("xtrends", "가"), row("xtrends", "나"), row("xtrends", "다"), row("xtrends", "라")], new Map());
  const links = await linkCandidates(candidates, { generate: async () => ({ groups: [[1, 99], [3, 4]] }) });
  assert.deepEqual(links.groups, [[3, 4]]);
  assert.deepEqual(links.dropped, [{ group: [1, 99], reason: "미등록 ID" }]);
});

test("여러 그룹에 걸친 ID는 합치지 않고 관련 그룹을 모두 버린다", async () => {
  const candidates = candidatesOf([row("xtrends", "가"), row("xtrends", "나"), row("xtrends", "다"), row("xtrends", "라"), row("xtrends", "마")], new Map());
  const links = await linkCandidates(candidates, { generate: async () => ({ groups: [[1, 2], [2, 3], [4, 5]] }) });
  assert.deepEqual(links.groups, [[4, 5]]);
  assert.deepEqual(links.dropped.map((d) => d.reason), ["여러 그룹에 걸친 ID", "여러 그룹에 걸친 ID"]);
});

test("크기 1·같은 ID 반복·배열 아닌 그룹은 각 사유로 버린다", async () => {
  const candidates = candidatesOf([row("xtrends", "가"), row("xtrends", "나")], new Map());
  const links = await linkCandidates(candidates, { generate: async () => ({ groups: [[1], [2, 2], null] }) });
  assert.deepEqual(links.groups, []);
  assert.deepEqual(links.dropped.map((d) => d.reason), ["그룹 크기 오류", "그룹 내 중복 ID", "그룹 크기 오류"]);
});

test("이미 버린 그룹과 겹친다는 이유로 멀쩡한 그룹을 버리지 않는다", async () => {
  const candidates = candidatesOf([row("xtrends", "가"), row("xtrends", "나")], new Map());
  const links = await linkCandidates(candidates, { generate: async () => ({ groups: [[1], [1, 99], [1, 2]] }) });
  assert.deepEqual(links.groups, [[1, 2]]);
  assert.equal(links.dropped.length, 2);
});

test("연결 응답 형식 자체가 틀리면 실패한다", async () => {
  const candidates = candidatesOf([row("xtrends", "가"), row("xtrends", "나")], new Map());
  await assert.rejects(linkCandidates(candidates, { generate: async () => ({ pairs: [] }) }), /형식 오류/);
});

test("버린 그룹의 후보는 합쳐지지 않고 각자 점수를 받는다", async () => {
  const rows = [row("xtrends", "가", 1), row("xtrends", "나", 2), row("xtrends", "다", 3)];
  const candidates = candidatesOf(rows, new Map());
  const links = await linkCandidates(candidates, { generate: async () => ({ groups: [[1, 2], [2, 3]] }) });
  assert.deepEqual(scoreCandidates(candidates, links.groups).map((c) => c.term), ["가", "나", "다"]);
});


test("Google 1위는 X 1위의 절반이며 추출된 이름의 해시태그 기호는 표시에서 뗀다", () => {
  const rows = [row("xtrends", "X트렌드"), row("gtrends", "검색어"), row("youtube", "#챌린지", 1, 12, "ch1")];
  const ranked = scoreCandidates(candidatesOf(rows, cacheFor(rows)), []);
  assert.deepEqual(ranked.map((c) => [c.term, c.score]), [["X트렌드", 50], ["검색어", 25], ["챌린지", 10]]);
});

test("X 해시태그 트렌드는 후보에서 빠지고 원문은 바뀌지 않는다", () => {
  const rows = [row("xtrends", "#운학이_생일", 1), row("xtrends", " #앞공백", 2), row("xtrends", "＃전각", 3),
    row("xtrends", "산타 카리나", 4), row("xtrends", "카리나 #1", 5), row("gtrends", "#검색어", 1)];
  const ranked = scoreCandidates(candidatesOf(rows, cacheFor(rows)), []);
  assert.deepEqual(ranked.map((c) => c.term), ["산타 카리나", "카리나 #1", "검색어"]);
  assert.equal(rows[0].text, "#운학이_생일");
});

test("추출과 연결 모두 Haiku를 기본 모델로 사용한다", async () => {
  const rows = [row("youtube", "새 키워드"), row("xtrends", "다른 키워드")];
  const used = [];
  const generate = async (model, system, user, schema) => {
    used.push(model);
    return schema.properties.groups ? { groups: [] } : { items: [{ id: 1, keywords: [{ name: "새 키워드", surface: "새 키워드", category: "유행어·밈" }] }] };
  };
  const cache = new Map();
  const extraction = await extractNew(rows, cache, { generate });
  const links = await linkCandidates(candidatesOf(rows, cache), { generate });
  assert.deepEqual(used, ["claude-haiku-5-5", "claude-haiku-5-5"]);
  assert.equal(extraction.entries[0].model, "claude-haiku-5-5");
  assert.equal(links.model, "claude-haiku-5-5");
});

// #91 — 버킷 하나당 랭킹 1회
test("같은 버킷에 저장된 랭킹이 없으면 건너뛰지 않는다", () => {
  assert.equal(rankSkipReason("2026-11-24T15:00:00.000Z", null), null);
});

test("같은 버킷을 이미 랭킹했으면 run 번호와 함께 건너뛴다 (collect 실패·수동 재실행)", () => {
  const reason = rankSkipReason("2026-11-24T15:00:00.000Z", { id: 3281, status: "partial" });
  assert.match(reason, /2026-11-24T15:00:00.000Z/);
  assert.match(reason, /run 3281/);
});

test("extractNew: 응답 스키마가 키워드 issue를 받는다(없으면 additionalProperties:false로 버려짐)", async () => {
  const rows = [row("youtube", "신곡")];
  let schema;
  const generate = async (_m, _s, _u, sch) => { schema = sch; return { items: [{ id: 1, timeliness: "buzz", keywords: [] }] }; };
  await extractNew(rows, new Map(), { generate });
  const props = schema.properties.items.items.properties.keywords.items.properties;
  assert.ok(props.issue);
  assert.ok(!schema.properties.items.items.properties.keywords.items.required.includes("issue"));
  // 자유 문자열이면 모델이 "인물/작품·콘텐츠"처럼 합친 값을 써서 cleanItem이 키워드를 버린다.
  assert.deepEqual(props.category.enum, ISSUE_CATEGORIES);
});

test("candidatesOf: issue는 가장 최근 버킷의 비어 있지 않은 값이고 tidyIssue를 거친다", () => {
  const rows = [row("youtube", "A", 1, 10, "c1"), row("youtube", "A", 1, 14, "c2"), row("youtube", "A", 1, 16, "c3")];
  const issues = { "A:c1": "오래된 이슈 내용", "A:c2": "신곡 컴백 무대 화제", "A:c3": null };
  const cache = new Map(rows.map((r) => [r.textHash, { keywords: [{ name: "A", category: "인물", issue: issues[`A:${r.meta.channelId}`] }] }]));
  const [candidate] = candidatesOf(rows, cache);
  assert.equal(candidate.issue, "신곡 컴백 무대");
  assert.equal(scoreCandidates([candidate], [])[0].issue, "신곡 컴백 무대");
});

test("scoreCandidates: 별칭 병합 시 가장 최근 버킷의 issue를 유지한다", () => {
  const rows = [row("youtube", "A", 1, 10, "c1"), row("youtube", "B", 1, 15, "c2")];
  const cache = new Map([
    [rows[0].textHash, { keywords: [{ name: "A", category: "인물", issue: "예전 이슈 내용" }] }],
    [rows[1].textHash, { keywords: [{ name: "B", category: "인물", issue: "최근 이슈 내용" }] }],
  ]);
  const candidates = candidatesOf(rows, cache);
  assert.equal(scoreCandidates(candidates, [[1, 2]])[0].issue, "최근 이슈 내용");
  assert.equal(scoreCandidates(candidates, [[2, 1]])[0].issue, "최근 이슈 내용");
});

test("X 단독 후보는 issue가 null", () => {
  const rows = [row("xtrends", "두쫀쿠")];
  const [candidate] = candidatesOf(rows, new Map());
  assert.equal(candidate.issue, null);
  assert.equal(scoreCandidates([candidate], [])[0].issue, null);
});

test("원문에 없는 issue는 버리고 원문에 적힌 issue만 남긴다", () => {
  const video = { site: "youtube", text: "에스파 카리나 산타걸 변신 팬미팅 현장", meta: {} };
  assert.equal(groundedIssue("산타걸 변신 팬미팅", video), "산타걸 변신 팬미팅");
  assert.equal(groundedIssue("열애설 인정 결별", video), null);
  const search = { site: "gtrends", text: "두쫀쿠", meta: { newsTitles: ["두바이 쫀득 쿠키 품절 대란"] } };
  assert.equal(groundedIssue("품절 대란", search), "품절 대란");
  assert.equal(groundedIssue(null, video), null);
});

test("추출 응답의 issue가 검증·정리를 거쳐 후보까지 이어진다", async () => {
  const rows = [row("youtube", "신곡 컴백 무대 공개 화제", 1, 12, "a"), row("youtube", "아무 영상", 1, 12, "b")];
  const generate = async () => ({ items: [
    { id: 1, keywords: [{ name: "신곡", surface: "신곡", category: "작품·콘텐츠", issue: "컴백 무대 공개 화제" }] },
    { id: 2, keywords: [{ name: "아무", surface: "아무", category: "작품·콘텐츠", issue: "지어낸 열애설 보도" }] },
  ] });
  const cache = new Map();
  const stats = await extractNew(rows, cache, { generate });
  const byTerm = Object.fromEntries(candidatesOf(rows, cache).map((c) => [c.term, c.issue]));
  assert.equal(byTerm["신곡"], "컴백 무대 공개");
  assert.equal(byTerm["아무"], null);
  assert.equal(stats.issuesOffered, 2);
  assert.equal(stats.issuesKept, 1);
});

test("빈 문자열 issue는 null로 저장되고 건수에 넣지 않는다", async () => {
  const rows = [row("youtube", "아무 영상", 1, 12, "a")];
  const generate = async () => ({ items: [{ id: 1, keywords: [{ name: "아무", surface: "아무", category: "작품·콘텐츠", issue: "" }] }] });
  const cache = new Map();
  const stats = await extractNew(rows, cache, { generate });
  assert.equal(candidatesOf(rows, cache)[0].issue, null);
  assert.equal(stats.issuesOffered, 0);
});

test("합친 카테고리 값(인물/작품·콘텐츠)으로 온 키워드는 버린다", async () => {
  const rows = [row("youtube", "신곡 무대", 1, 12, "a")];
  const generate = async () => ({ items: [{ id: 1, keywords: [{ name: "신곡", surface: "신곡", category: "인물/작품·콘텐츠", issue: "무대" }] }] });
  const cache = new Map();
  const stats = await extractNew(rows, cache, { generate });
  assert.deepEqual(stats.entries[0].keywords, []);
  assert.equal(stats.issuesOffered, 1);
  assert.equal(stats.issuesKept, 0);
});
