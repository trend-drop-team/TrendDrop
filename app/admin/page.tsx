import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUserCanViewDocs, fetchCurrentUserData } from "@/server/http/current-user";
import type { AdminOverview, AdminRun } from "@/types/api/admin";
import styles from "./admin.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "운영 관리", robots: { index: false, follow: false } };

const statusLabels = { running: "진행 중", success: "완료", partial: "일부 실패", error: "실패", unknown: "확인 필요" };
function time(value: string | null) {
  return value ? new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" }).format(new Date(value)) : "—";
}
function RunCard({ label, run }: { label: string; run: AdminRun | null }) {
  return <section className={styles.card}>
    <h2>{label}</h2>
    {!run ? <p className={styles.muted}>아직 실행 기록이 없습니다.</p> : <>
      <p className={styles.status} data-status={run.status}>{statusLabels[run.status]} <small>#{run.id}</small></p>
      <dl><div><dt>시작</dt><dd>{time(run.startedAt)}</dd></div><div><dt>종료</dt><dd>{time(run.finishedAt)}</dd></div>
        <div><dt>수집 신호</dt><dd>{run.rawSignalCount?.toLocaleString("ko-KR") ?? "—"}</dd></div>
        <div><dt>키워드</dt><dd>{run.keywordCount?.toLocaleString("ko-KR") ?? "—"}</dd></div></dl>
    </>}
  </section>;
}
export default async function AdminPage() {
  if (!(await currentUserCanViewDocs())) notFound();
  let overview: AdminOverview | null = null;
  let failed = false;
  try { overview = (await fetchCurrentUserData<AdminOverview>("/api/admin/overview"))?.data ?? null; }
  catch { failed = true; }
  return <div className={`page-shell ${styles.page}`}>
    <header><p className={styles.kicker}>ADMIN</p><h1>운영 관리</h1><p className={styles.muted}>관리자 전용 · 조회만 제공 · 모든 시각은 한국 표준시</p></header>
    {failed || !overview ? <section className={styles.card} role="alert"><h2>운영 현황을 불러오지 못했습니다</h2><p>잠시 후 새로고침해 주세요. 수집 기록이 없는 상태와 구분하여 표시합니다.</p></section> : <>
      <section className={styles.counts} aria-label="서비스 규모"><div className={styles.card}><span>사용자</span><strong>{overview.counts.users.toLocaleString("ko-KR")}</strong></div><div className={styles.card}><span>키워드</span><strong>{overview.counts.keywords.toLocaleString("ko-KR")}</strong></div></section>
      <div className={styles.runs}><RunCard label="최근 수집" run={overview.latestRuns.collect} /><RunCard label="최근 랭킹" run={overview.latestRuns.popular} /></div>
    </>}
    <section className={styles.card}><h2>운영 자료</h2><p><Link href="/docs/admin-operations">관리자 지정·해제 절차</Link></p><p><Link href="/docs/rate-limit-policy">레이트리밋·프록시 점검</Link></p><p><Link href="/docs">프로젝트 문서 보기</Link></p></section>
  </div>;
}
