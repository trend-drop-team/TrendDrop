import assert from "node:assert/strict";
import { test } from "node:test";

import { formatCompactPercent } from "./format-growth";

test("1000 미만은 그대로, 부호 포함", () => {
  assert.equal(formatCompactPercent(182), "+182%");
  assert.equal(formatCompactPercent(999), "+999%");
  assert.equal(formatCompactPercent(0), "+0%");
  assert.equal(formatCompactPercent(-58), "−58%");
});

test("1000 이상은 k 축약(내림)", () => {
  assert.equal(formatCompactPercent(1000), "+1k%");
  assert.equal(formatCompactPercent(1234), "+1.2k%");
  assert.equal(formatCompactPercent(1999), "+1.9k%");
  assert.equal(formatCompactPercent(-12345), "−12.3k%");
  assert.equal(formatCompactPercent(123456), "+123k%");
});
