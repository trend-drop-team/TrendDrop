import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, relevant, collect, EVIDENCE_TIMEOUT_MS } from "./sources/gnews.mjs";

const NOW = new Date("2026-11-29T12:00:00Z");
const feed = (...items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>q</title>${items.join("")}</channel></rss>`;
const item = ({ title, link = "https://n.example/a", date = "Sun, 29 Nov 2026 10:00:00 GMT", source = "" }) =>
  `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate>${source}</item>`;
const at = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString();
const entry = (title, hoursAgo, url = `https://n.example/${title}`) => ({ title, publisher: "p", url, publishedAt: at(hoursAgo) });

test("parse: CDATA 제목·엔티티·source 를 보존하고 제목 끝 언론사를 뗀다", () => {
  const xml = feed(
    item({ title: "<![CDATA[두쫀쿠 열풍 &amp; 품절 - 한겨레]]>", source: '<source url="https://h.example">한겨레</source>' }),
    item({ title: "A &quot;특종&quot; 보도 - 경향", link: "https://n.example/b", source: "<source>경향신문</source>" }),
  );
  assert.deepEqual(parse(xml), [
    { title: "두쫀쿠 열풍 & 품절", publisher: "한겨레", url: "https://n.example/a", publishedAt: "2026-11-29T10:00:00.000Z" },
    { title: 'A "특종" 보도 - 경향', publisher: "경향신문", url: "https://n.example/b", publishedAt: "2026-11-29T10:00:00.000Z" },
  ]);
});

test("parse: source 가 없으면 마지막 ' - ' 로 언론사를 나눈다", () => {
  const [a, b] = parse(feed(item({ title: "A - B 협상 타결 - 연합뉴스" }), item({ title: "구분자 없는 제목", link: "https://n.example/c" })));
  assert.equal(a.title, "A - B 협상 타결");
  assert.equal(a.publisher, "연합뉴스");
  assert.equal(b.title, "구분자 없는 제목");
  assert.equal(b.publisher, undefined);
});

test("parse: 날짜 파싱 불가 항목은 건너뛴다", () => {
  const out = parse(feed(item({ title: "나쁜 날짜", date: "어제" }), item({ title: "정상", link: "https://n.example/ok" })));
  assert.deepEqual(out.map((i) => i.title), ["정상"]);
});

test("parse: rss/channel 없는 입력은 예외, 빈 channel 은 []", () => {
  assert.throws(() => parse("<html>429 Too Many Requests</html>"), /Google 뉴스 RSS 형식 오류/);
  assert.throws(() => parse(""), /Google 뉴스 RSS 형식 오류/);
  assert.deepEqual(parse(feed()), []);
});

test("relevant: 48시간 초과·미래 기사 제외", () => {
  const out = relevant([entry("두쫀쿠 신제품", 47), entry("두쫀쿠 오래됨", 49), entry("두쫀쿠 미래", -3)], "두쫀쿠", NOW);
  assert.deepEqual(out.map((i) => i.title), ["두쫀쿠 신제품"]);
});

test("relevant: 제목에 키워드 없으면 제외, 공백·대소문자·# 무시", () => {
  const out = relevant([entry("두 쫀쿠 인기", 1), entry("전혀 다른 기사", 2), entry("ChatGPT 신기능", 3)], "#두쫀쿠", NOW);
  assert.deepEqual(out.map((i) => i.title), ["두 쫀쿠 인기"]);
  assert.equal(relevant([entry("ChatGPT 신기능", 3)], "chatgpt", NOW).length, 1);
});

test("relevant: 여러 단어 키워드는 모든 단어가 있어야 한다", () => {
  const items = [entry("손흥민 토트넘 결장", 1), entry("손흥민 대표팀 소집", 2), entry("토트넘 승리", 3)];
  assert.deepEqual(relevant(items, "손흥민 토트넘", NOW).map((i) => i.title), ["손흥민 토트넘 결장"]);
});

test("relevant: http(s) 가 아닌 url 과 잘못된 url 제외, url 중복 제거", () => {
  const out = relevant([
    entry("두쫀쿠 js", 1, "javascript:alert(1)"),
    entry("두쫀쿠 깨진", 1, "not a url"),
    entry("두쫀쿠 정상", 2, "https://n.example/x"),
    entry("두쫀쿠 중복", 3, "https://n.example/x"),
  ], "두쫀쿠", NOW);
  assert.deepEqual(out.map((i) => i.title), ["두쫀쿠 정상"]);
});

test("relevant: 최신순 정렬 후 5개까지만", () => {
  const items = [6, 1, 5, 2, 4, 3, 7].map((h) => entry(`두쫀쿠 ${h}`, h));
  assert.deepEqual(relevant(items, "두쫀쿠", NOW).map((i) => i.title), ["두쫀쿠 1", "두쫀쿠 2", "두쫀쿠 3", "두쫀쿠 4", "두쫀쿠 5"]);
});

test("collect: 키워드를 인코딩한 URL·타임아웃 signal 로 요청하고 관련 기사만 반환", async () => {
  let called;
  const fetchImpl = async (url, init) => {
    called = { url, init };
    return { ok: true, text: async () => feed(item({ title: "두쫀쿠 & 쿠키 - 매경" }), item({ title: "무관한 기사", link: "https://n.example/z" })) };
  };
  const out = await collect("두쫀쿠 & 쿠키", { fetchImpl, now: NOW });
  assert.equal(called.url, `https://news.google.com/rss/search?q=${encodeURIComponent("두쫀쿠 & 쿠키")}&hl=ko&gl=KR&ceid=KR:ko`);
  assert.ok(called.init.signal instanceof AbortSignal);
  assert.equal(EVIDENCE_TIMEOUT_MS, 10_000);
  assert.deepEqual(out.map((i) => i.title), ["두쫀쿠 & 쿠키"]);
});

test("collect: HTTP 오류는 삼키지 않고 던진다", async () => {
  const fetchImpl = async () => ({ ok: false, status: 503, text: async () => "" });
  await assert.rejects(collect("두쫀쿠", { fetchImpl, now: NOW }), /Google 뉴스 HTTP 503/);
});

test("relevant: 영문 키워드는 단어 경계로만 매칭한다", () => {
  const items = [entry("SAID 발언 논란", 1), entry("Chair 선임", 2), entry("AI 반도체 호황", 3), entry("BTS의 신곡", 4)];
  assert.deepEqual(relevant(items, "ai", NOW).map((i) => i.title), ["AI 반도체 호황"]);
  assert.deepEqual(relevant(items, "bts", NOW).map((i) => i.title), ["BTS의 신곡"]);
});

test("relevant: 같은 제목은 url 이 달라도 최신 1건만 남긴다", () => {
  const out = relevant([entry("두쫀쿠 속보", 5, "https://a.example/1"), entry("두쫀쿠  속보", 2, "https://b.example/2")], "두쫀쿠", NOW);
  assert.deepEqual(out.map((i) => i.url), ["https://b.example/2"]);
});

test("relevant: 48시간 정각과 미래 1시간 정각은 포함, 1초 넘으면 제외", () => {
  const edge = (offsetMs, name) => ({ title: `두쫀쿠 ${name}`, publisher: "p", url: `https://n.example/${name}`, publishedAt: new Date(NOW.getTime() + offsetMs).toISOString() });
  const items = [edge(-48 * 3600_000, "old-in"), edge(-48 * 3600_000 - 1000, "old-out"), edge(3600_000, "future-in"), edge(3600_000 + 1000, "future-out")];
  assert.deepEqual(relevant(items, "두쫀쿠", NOW).map((i) => i.title).sort(), ["두쫀쿠 future-in", "두쫀쿠 old-in"]);
});

test("비어 있는 키워드는 relevant·collect 모두 던지고 collect 는 네트워크를 타지 않는다", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: true, text: async () => feed() }; };
  for (const bad of ["", "   ", "#", "##  ", undefined]) {
    assert.throws(() => relevant([], bad, NOW), /키워드/);
    await assert.rejects(collect(bad, { fetchImpl, now: NOW }), /키워드/);
  }
  assert.equal(calls, 0);
});

test("collect: fetch 실패(AbortError)는 그대로 전파한다", async () => {
  const fetchImpl = async () => { throw new DOMException("timeout", "AbortError"); };
  await assert.rejects(collect("두쫀쿠", { fetchImpl, now: NOW }), { name: "AbortError" });
});
