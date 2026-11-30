import { nowIso } from "../../lib/utils/date.ts";
import type { AdminOverview, AdminRun } from "../../types/api/admin.ts";
import type { ApiResult } from "../../types/api/common.ts";
import { dbAdminOverview, type AdminRunRow } from "../repositories/admin.repository.ts";

function publicRun(row: AdminRunRow | null): AdminRun | null {
  if (!row) return null;
  const knownStatuses: string[] = ["running", "success", "partial", "error"];
  // Explicit projection prevents future repository additions from exposing raw operational errors.
  return {
    id: row.id,
    pipeline: row.pipeline,
    status: knownStatuses.includes(row.status) ? row.status as AdminRun["status"] : "unknown",
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    rawSignalCount: row.rawSignalCount,
    keywordCount: row.keywordCount,
  };
}

/** No mock fallback: a failed operational query must remain an error. */
export async function getAdminOverview(load: typeof dbAdminOverview = dbAdminOverview): Promise<ApiResult<AdminOverview>> {
  const value = await load();
  return {
    data: {
      counts: { users: value.counts.users, keywords: value.counts.keywords },
      latestRuns: { collect: publicRun(value.latestRuns.collect), popular: publicRun(value.latestRuns.popular) },
    },
    meta: { source: "db", updatedAt: nowIso() },
  };
}
