const CATEGORY_COLORS: Readonly<Record<string, string>> = {
  푸드: "#f5a524",
  여행: "#38bdf8",
  뷰티: "#f472b6",
  라이프: "#a3e635",
  피트니스: "#fb923c",
  테크: "#a78bfa",
  패션: "#2dd4bf",
};

export const DEFAULT_CATEGORY_COLOR = "#8a93a6";

/** 카테고리 색 점용 고정 팔레트. 미등록 카테고리는 기본 회색. 텍스트 색으로 쓰지 말 것(밝은 테마 대비 미보장). */
export function categoryColor(category: string): string {
  return Object.hasOwn(CATEGORY_COLORS, category) ? CATEGORY_COLORS[category] : DEFAULT_CATEGORY_COLOR;
}
