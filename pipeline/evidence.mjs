/** 상세 화면 근거 기사 조회 대상 선정과 실행 — 네트워크·DB는 호출자가 주입한다. */

/** top은 순위순 [{keywordId, term}]. 최근 ok·empty는 건너뛰고 failed는 재시도 대상으로 둔다. */
export function pickEvidenceTargets(top, recentLog, max = 5) {
  const done = new Set(recentLog.filter((e) => e.status === "ok" || e.status === "empty").map((e) => e.keywordId));
  const seen = new Set();
  return top.filter((k) => {
    if (done.has(k.keywordId) || seen.has(k.keywordId)) return false;
    seen.add(k.keywordId);
    return true;
  }).slice(0, max);
}

/**
 * 대상을 순차 처리한다(외부 서비스 부하·요청 간 순서 보장). 한 키워드의 실패가
 * 랭킹 실행이나 다음 키워드를 막지 않도록 모두 failed로 기록하고 warn으로 알린다.
 */
export async function runEvidence(targets, { collect, save, warn }) {
  const results = [];
  for (const { keywordId, term } of targets) {
    try {
      const articles = await collect(term);
      await save(keywordId, articles);
      results.push({ keywordId, term, status: articles.length > 0 ? "ok" : "empty", count: articles.length });
    } catch (error) {
      warn(`근거 조회 실패 ${term}: ${error.message}`);
      results.push({ keywordId, term, status: "failed", count: 0 });
    }
  }
  return results;
}
