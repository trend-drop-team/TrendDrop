export type AdminRun = {
  id: number;
  pipeline: "collect" | "popular";
  status: "running" | "success" | "partial" | "error" | "unknown";
  startedAt: string;
  finishedAt: string | null;
  rawSignalCount: number | null;
  keywordCount: number | null;
};

export type AdminOverview = {
  counts: { users: number; keywords: number };
  latestRuns: { collect: AdminRun | null; popular: AdminRun | null };
};
