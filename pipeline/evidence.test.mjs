import { test } from "node:test";
import assert from "node:assert/strict";
import { pickEvidenceTargets, runEvidence } from "./evidence.mjs";

const top = [1, 2, 3, 4, 5, 6, 7].map((id) => ({ keywordId: id, term: `k${id}` }));

test("pickEvidenceTargets: 최근 ok·empty는 건너뛰고 순위순으로 뽑는다", () => {
  const log = [{ keywordId: 1, status: "ok" }, { keywordId: 3, status: "empty" }];
  assert.deepEqual(pickEvidenceTargets(top, log).map((k) => k.keywordId), [2, 4, 5, 6, 7]);
});

test("pickEvidenceTargets: failed는 재시도 대상", () => {
  const log = [{ keywordId: 1, status: "failed" }];
  assert.equal(pickEvidenceTargets(top, log)[0].keywordId, 1);
});

test("pickEvidenceTargets: max로 자르고 기본 5, 로그 없으면 앞에서부터", () => {
  assert.equal(pickEvidenceTargets(top, []).length, 5);
  assert.deepEqual(pickEvidenceTargets(top, [], 2).map((k) => k.keywordId), [1, 2]);
  assert.deepEqual(pickEvidenceTargets([], []), []);
});

test("runEvidence: ok·empty·failed 상태와 순차 호출", async () => {
  const order = [];
  const saved = [];
  const warns = [];
  const collect = async (term) => {
    order.push(`c:${term}`);
    if (term === "k2") throw new Error("HTTP 503");
    return term === "k3" ? [] : [{ title: "t", publisher: "p", url: "u", publishedAt: "d" }];
  };
  const save = async (id, articles) => { order.push(`s:${id}`); saved.push([id, articles.length]); };
  const result = await runEvidence(top.slice(0, 3), { collect, save, warn: (m) => warns.push(m) });
  assert.deepEqual(result, [
    { keywordId: 1, term: "k1", status: "ok", count: 1 },
    { keywordId: 2, term: "k2", status: "failed", count: 0 },
    { keywordId: 3, term: "k3", status: "empty", count: 0 },
  ]);
  assert.deepEqual(saved, [[1, 1], [3, 0]]);
  assert.deepEqual(order, ["c:k1", "s:1", "c:k2", "c:k3", "s:3"]);
  assert.deepEqual(warns, ["근거 조회 실패 k2: HTTP 503"]);
});

test("runEvidence: 저장 오류도 failed로 기록하고 다음 대상을 계속한다", async () => {
  const warns = [];
  const save = async (id) => { if (id === 1) throw new Error("db down"); };
  const result = await runEvidence(top.slice(0, 2), { collect: async () => [{ title: "t" }], save, warn: (m) => warns.push(m) });
  assert.deepEqual(result.map((r) => r.status), ["failed", "ok"]);
  assert.deepEqual(warns, ["근거 조회 실패 k1: db down"]);
});

test("같은 키워드가 순위에 두 번 나와도 근거 조회 대상은 한 번만 잡는다", () => {
  const top = [{ keywordId: 1, term: "GTA 6" }, { keywordId: 1, term: "GTA6" }, { keywordId: 2, term: "b" }];
  assert.deepEqual(pickEvidenceTargets(top, []).map((k) => k.keywordId), [1, 2]);
});
