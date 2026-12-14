/**
 * 같은 데이터는 같은 키가 되도록 한 곳에서만 만든다.
 * 화면마다 키를 손으로 쓰면 철자 하나 차이로 캐시가 갈라져 재사용이 깨진다.
 */
export const queryKeys = {
  authMe: ["auth", "me"] as const,
  keywordHistory: (slug: string, windowHours: number, keywordId?: number) =>
    ["keywords", slug, "history", { windowHours, keywordId }] as const,
  categories: ["categories"] as const,
  // 객체 안 키 순서와 무관하게 같은 해시가 되도록 React Query가 정렬해 해시한다 — 값만 같으면 같은 키다.
  trends: (params: { limit?: number } = {}) => ["trends", params] as const,
};
