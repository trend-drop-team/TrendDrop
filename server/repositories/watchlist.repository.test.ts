import assert from "node:assert/strict";
import { it } from "node:test";

import { keywords, watchlistItems } from "../../db/schema.ts";
import { NotFoundError } from "../http/not-found.ts";
import { dbAddWatchlistItem } from "./watchlist.repository.ts";

type FakeRow = { id: number };
function database(selectResults: FakeRow[][], insertResult: FakeRow[]) {
  const selectedTables: unknown[] = [];
  let insertedValues: unknown;
  let insertCalls = 0;
  const db = {
    select() {
      return { from(table: unknown) {
        selectedTables.push(table);
        return { where() { return { async limit() {
          const rows = selectResults.shift();
          assert.notEqual(rows, undefined, "unexpected additional database read");
          return rows;
        } }; } };
      } };
    },
    insert(table: unknown) {
      insertCalls++;
      assert.equal(table, watchlistItems);
      return { values(value: unknown) {
        insertedValues = value;
        return { onConflictDoNothing() { return { async returning() { return insertResult; } }; } };
      } };
    },
  } as unknown as NonNullable<Parameters<typeof dbAddWatchlistItem>[2]>;
  return { db, selectedTables, get insertedValues() { return insertedValues; }, get insertCalls() { return insertCalls; } };
}

it("actual watchlist repository handles a conflicting row deleted before the follow-up SELECT", async () => {
  // DB outcomes: keyword exists; insert conflicts; conflicting watchlist row disappears before re-read.
  const fixture = database([[{ id: 40 }], []], []);
  await assert.rejects(dbAddWatchlistItem(7, "keyword", fixture.db), NotFoundError);
  assert.equal(fixture.insertCalls, 1);
  assert.deepEqual(fixture.insertedValues, { userId: 7, keywordId: 40 });
  assert.deepEqual(fixture.selectedTables, [keywords, watchlistItems]);
});

it("actual repository preserves normal insert and duplicate identities", async () => {
  const inserted = database([[{ id: 40 }]], [{ id: 100 }]);
  assert.equal(await dbAddWatchlistItem(7, "keyword", inserted.db), 100);
  assert.deepEqual(inserted.selectedTables, [keywords]);
  const duplicate = database([[{ id: 40 }], [{ id: 99 }]], []);
  assert.equal(await dbAddWatchlistItem(7, "keyword", duplicate.db), 99);
  const missing = database([[]], []);
  await assert.rejects(dbAddWatchlistItem(7, "missing", missing.db), NotFoundError);
  assert.equal(missing.insertCalls, 0);
});
