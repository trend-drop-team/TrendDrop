import assert from "node:assert/strict";
import { test } from "node:test";

import { categoryColor, DEFAULT_CATEGORY_COLOR } from "./category-color";

test("등록된 카테고리는 고정 팔레트 색을 돌려준다", () => {
  assert.equal(categoryColor("푸드"), "#f5a524");
  assert.equal(categoryColor("여행"), "#38bdf8");
  assert.equal(categoryColor("뷰티"), "#f472b6");
  assert.equal(categoryColor("라이프"), "#a3e635");
  assert.equal(categoryColor("피트니스"), "#fb923c");
  assert.equal(categoryColor("테크"), "#a78bfa");
  assert.equal(categoryColor("패션"), "#2dd4bf");
});

test("미지정·알 수 없는 카테고리는 기본색", () => {
  assert.equal(categoryColor("연예"), DEFAULT_CATEGORY_COLOR);
  assert.equal(categoryColor(""), DEFAULT_CATEGORY_COLOR);
  assert.equal(categoryColor("전체"), "#8a93a6");
});

test("Object 프로토타입 키에 오염되지 않는다", () => {
  assert.equal(categoryColor("constructor"), DEFAULT_CATEGORY_COLOR);
  assert.equal(categoryColor("toString"), DEFAULT_CATEGORY_COLOR);
});
