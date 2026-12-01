import { count, desc, eq } from "drizzle-orm";

import { getDb } from "../../db/index.ts";
import { collectionRuns, keywords, users } from "../../db/schema.ts";

export type AdminRunRow = {
  id: number;
  pipeline: "collect" | "popular";
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  rawSignalCount: number | null;
  keywordCount: number | null;
};
export type AdminOverviewRows = {
  counts: { users: number; keywords: number };
  latestRuns: { collect: AdminRunRow | null; popular: AdminRunRow | null };
};

/** Aggregate counts and an allowlist of run columns; never load PII, error text, or API call logs. */
export async function dbAdminOverview(): Promise<AdminOverviewRows> {
  const db = getDb();
  const latestRun = async (pipeline: "collect" | "popular"): Promise<AdminRunRow | null> => {
    const [row] = await db.select({
      id: collectionRuns.id,
      status: collectionRuns.status,
      startedAt: collectionRuns.startedAt,
      finishedAt: collectionRuns.finishedAt,
      rawSignalCount: collectionRuns.rawSignalCount,
      keywordCount: collectionRuns.keywordCount,
    }).from(collectionRuns).where(eq(collectionRuns.pipeline, pipeline))
      .orderBy(desc(collectionRuns.startedAt), desc(collectionRuns.id)).limit(1);
    return row ? { ...row, pipeline } : null;
  };
  const [[userCount], [keywordCount], collect, popular] = await Promise.all([
    db.select({ value: count() }).from(users),
    db.select({ value: count() }).from(keywords),
    latestRun("collect"),
    latestRun("popular"),
  ]);
  return {
    counts: { users: userCount?.value ?? 0, keywords: keywordCount?.value ?? 0 },
    latestRuns: { collect, popular },
  };
}
