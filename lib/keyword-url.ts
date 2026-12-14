/** 클라이언트에서도 쓰는 영구 키워드 주소. ID가 없는 구버전 DTO는 기존 slug 링크를 보존한다. */
export function validKeywordId(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647;
}

export function trendPath(slug: string, keywordId?: number): string {
  return validKeywordId(keywordId) ? `/trend/id/${keywordId}` : `/trend/${encodeURIComponent(slug)}`;
}

export function keywordApiPath(slug: string, keywordId?: number): string {
  return validKeywordId(keywordId) ? `/api/keywords/id/${keywordId}` : `/api/keywords/${encodeURIComponent(slug)}`;
}
