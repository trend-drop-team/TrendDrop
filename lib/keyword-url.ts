/** 클라이언트에서도 쓰는 영구 키워드 주소. ID가 없는 구버전 DTO는 기존 slug 링크를 보존한다. */
export function validKeywordId(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647;
}

/**
 * 동적 라우트가 받은 slug를 원문으로 맞춘다. Next는 같은 요청에서도 페이지 본문에는 percent-encoded 값을,
 * generateMetadata에는 디코딩된 값을 준다 — 그대로 쓰면 API 경로가 이중 인코딩되고 요청도 합쳐지지 않는다(#165).
 * slug에는 `%`가 들어가지 않으므로 이미 디코딩된 값은 그대로 통과한다.
 */
export function decodeSlugParam(slug: string): string {
  try {
    return decodeURIComponent(slug);
  } catch (error) {
    // 잘못된 % 시퀀스는 디코딩할 원문이 없다. 받은 값 그대로 조회해 404로 이어지게 한다.
    if (error instanceof URIError) return slug;
    throw error;
  }
}

export function trendPath(slug: string, keywordId?: number): string {
  return validKeywordId(keywordId) ? `/trend/id/${keywordId}` : `/trend/${encodeURIComponent(slug)}`;
}

export function keywordApiPath(slug: string, keywordId?: number): string {
  return validKeywordId(keywordId) ? `/api/keywords/id/${keywordId}` : `/api/keywords/${encodeURIComponent(slug)}`;
}
