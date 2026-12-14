import assert from "node:assert/strict";
import { test } from "node:test";

import { queryKeys } from "./keys";

test("같은 입력이면 같은 키다", () => {
  assert.deepEqual(queryKeys.keywordHistory("a", 12), queryKeys.keywordHistory("a", 12));
  assert.deepEqual(queryKeys.trends({ limit: 8 }), queryKeys.trends({ limit: 8 }));
  assert.deepEqual(queryKeys.trends(), queryKeys.trends({}));
});

test("slug나 window가 다르면 다른 키다", () => {
  assert.notDeepEqual(queryKeys.keywordHistory("a", 12), queryKeys.keywordHistory("b", 12));
  assert.notDeepEqual(queryKeys.keywordHistory("a", 12), queryKeys.keywordHistory("a", 24));
});

test("trends는 파라미터가 다르면 다른 키다", () => {
  assert.notDeepEqual(queryKeys.trends({ limit: 8 }), queryKeys.trends());
});

test("auth/me와 categories는 고정 키다", () => {
  assert.deepEqual(queryKeys.authMe, ["auth", "me"]);
  assert.deepEqual(queryKeys.categories, ["categories"]);
});
