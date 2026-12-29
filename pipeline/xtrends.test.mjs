import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, collect } from "./sources/xtrends.mjs";

const body = { data: [{ trend_name: "#새밈", tweet_count: 1200 }, { trend_name: "상품" }] };
test("X 목록은 배열 위치를 기록하고 게시물 수가 없어도 이름을 보존한다", () => {
  assert.deepEqual(parse(body), [
    { source: "xtrends", unit: "title", text: "#새밈", meta: { rank: 1, provider: "x-api", tweetCount: 1200 } },
    { source: "xtrends", unit: "title", text: "상품", meta: { rank: 2, provider: "x-api" } },
  ]);
  assert.deepEqual(parse({ data: [body.data[0], { trend_name: " #새밈 " }, body.data[1]] }).map((r) => r.meta.rank), [1, 3]);
  assert.throws(() => parse({ data: [] }), /오류/);
  assert.throws(() => parse({ data: [{ tweet_count: 1500 }] }), /형식/);
});
test("X는 목록 1회만 요청하며 실패해도 재시도하지 않는다", async (context) => {
  const previous = process.env.X_BEARER_TOKEN;
  process.env.X_BEARER_TOKEN = "test-token";
  context.after(() => { if (previous === undefined) delete process.env.X_BEARER_TOKEN; else process.env.X_BEARER_TOKEN = previous; });
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(String(url));
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return { ok: true, json: async () => body };
  });
  assert.equal((await collect()).length, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0], "https://api.x.com/2/trends/by/woeid/23424868?max_trends=50");
  context.mock.method(globalThis, "fetch", async () => { calls.push("failure"); return { ok: false, status: 429 }; });
  await assert.rejects(collect(), /429/);
  assert.equal(calls.length, 2);
});
