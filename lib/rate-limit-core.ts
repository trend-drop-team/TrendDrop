/**
 * 메모리 기반 고정 윈도우 레이트리밋(#94) 핵심 로직. Next Route Handler와 Express 백엔드
 * 양쪽이 쓰므로 프레임워크 의존(next/server, express)이 없는 이 파일에 둔다 — Next 전용
 * 래퍼(`enforceReadRateLimit`)는 rate-limit.ts에 있다. 여기에 next/server import가 섞이면
 * 독립 배포되는 Express 백엔드(backend/server.ts)가 상수 하나 때문에 Next.js 런타임까지
 * 모듈 그래프에 끌고 들어오게 된다(#148).
 *
 * 프로세스 메모리에만 카운터를 둔다 — 인스턴스가 여러 개로 늘어나면 인스턴스별로 따로 세어
 * 유효 한도가 (limit × 인스턴스 수)로 느슨해진다. 단일 인스턴스 배포를 전제로 한 의도적인
 * 트레이드오프이며, 인스턴스가 늘어나면 공유 저장소(Redis 등)로 바꿔야 한다.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

/**
 * 만료된 버킷을 그냥 두면 고유 (라우트×IP) 조합이 늘어날 때마다 맵이 무한히 커진다(#118 —
 * 읽기 엔드포인트까지 이 모듈을 쓰기 시작하면서 키 종류가 5배로 늘었다). 호출 N번마다 한 번씩
 * 만료된 항목을 쓸어내 평균 메모리 사용량에 상한을 둔다 — 매 호출 스윕(O(n) 비용 매번)과
 * 영구 보관(무한 증가) 사이의 절충이다. 1000번째 호출마다 그 요청 하나가 O(n) 스윕 비용을
 * 떠안는다 — 실제 맵 크기(수천 건 수준)에서는 마이크로초 단위라 응답 지연에 체감되는
 * 영향은 없다고 보고 요청 경로 밖으로 분리하지 않았다.
 */
const SWEEP_EVERY_N_CALLS = 1000;
let callsSinceSweep = 0;

function sweepExpiredBuckets(now: number): void {
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key);
  }
}

export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

export function checkRateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();

  callsSinceSweep += 1;
  if (callsSinceSweep >= SWEEP_EVERY_N_CALLS) {
    callsSinceSweep = 0;
    sweepExpiredBuckets(now);
  }

  const entry = buckets.get(key);

  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (entry.count >= limit) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }

  entry.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * 요청에서 레이트리밋 키로 쓸 클라이언트 IP를 뽑는다.
 *
 * x-forwarded-for의 맨 앞 값은 클라이언트가 직접 써서 보낼 수 있어 신뢰할 수 없다 —
 * "X-Forwarded-For: 아무값"을 요청마다 바꿔 보내면 매번 새 레이트리밋 버킷으로 떨어져
 * 한도가 무력화된다. Vercel 같은 단일 신뢰 홉 배포에서는 엣지가 실제로 관찰한 연결 IP를
 * 체인 맨 끝에 덧붙이므로 그 값만 신뢰한다 — backend/server.ts의 `trust proxy: 1`
 * (신뢰 홉 1개)과 같은 가정이다.
 *
 * x-real-ip는 x-forwarded-for와 달리 Vercel이 덧붙이거나 검증해 준다는 보장이 없는
 * 임의 요청 헤더다 — 그대로 신뢰하면 "X-Real-Ip: 아무값"을 매 요청 바꿔 보내는 것만으로
 * 레이트리밋이 완전히 무력화된다. 그래서 쓰지 않는다.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((value) => value.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1]!;
  }
  return "unknown";
}

/**
 * 공개 읽기 엔드포인트 공용 한도(#118) — 쓰기(20회/분)보다 넉넉하게 잡아 정상적인 탐색은 막지 않는다.
 *
 * 홈 화면은 Promise.all로 서로 다른 라우트 3개(categories/trends/trends-timeline)를 동시에
 * 부르고, 그중 하나만 걸려도 Promise.all 전체가 reject되어 페이지가 통째로 깨진다(#148). 라우트별로
 * 독립된 버킷이라 "60"은 한 라우트 기준 수치이지, 페이지 하나가 버틸 수 있는 트래픽이 아니다 —
 * 가장 취약한 페이지(홈, 동시 호출 3개)가 60 수준의 여유를 그대로 가지도록 5배로 올렸다(#148).
 *
 * 로컬 실측 결과 `fetchApi`의 `next:{revalidate:60}`이 실제로 Next 데이터 캐시를 태워, 60초 창
 * 안에서는 같은 라우트에 대한 반복 SSR 요청이 몇 번이든 백엔드를 한 번만 때린다(홈 5연속 조회 →
 * 레이트리밋 카운터 소모 0). 즉 공유 IP의 "정상 탐색"은 이 캐시가 대부분 흡수하고, 이 한도가
 * 실제로 막아야 하는 건 캐시를 거치지 않는 직접 공격(앱 내부 캐시가 없는 app/api 경로 직공격,
 * 또는 캐시 미스/갱신 경계의 동시 요청) 쪽이다 — 그래서 300이라는 여유값 자체는 유지하되, 바이트가
 * 큰 라우트는 아래 HEAVY_READ_RATE_LIMIT로 따로 낮춘다.
 */
export const READ_RATE_LIMIT = 300;
export const READ_RATE_LIMIT_WINDOW_MS = 60_000;

/**
 * 응답이 유독 큰 라우트 전용 한도. 로컬 mock 데이터로 실측한 응답 크기(raw, 백엔드에 gzip
 * 압축 미들웨어가 없어 그대로 전송됨): categories 473B, trends?period=daily 9,250B,
 * explore/heatmap 1,281B, keywords/:slug 808B, keywords/:slug/history 490B 대비
 * **trends/timeline만 102,735B로 11~217배 무겁다.** 같은 300회/분을 주면 이 라우트 하나가
 * 캐시 미스 상황에서 쓰는 대역폭이 나머지 라우트보다 수십~수백 배 커진다.
 *
 * 다만 이 라우트는 #148이 깨졌던 바로 그 Promise.all(홈: categories+trends+timeline, 익스플로어:
 * heatmap+timeline)에 들어 있어, 너무 낮추면 같은 버그를 이 라우트에서 재현하게 된다. 그래서
 * 바이트 비례로 역산한 값(약 27)까지 낮추지 않고, #148 이전에 모든 라우트가 썼던 원래 값(60)을
 * 바닥선으로 그대로 유지했다 — READ_RATE_LIMIT(300)의 5분의 1로 바이트 비대칭은 반영하면서도,
 * 이미 한 번 안전하다고 확인된 수준 아래로는 내려가지 않는다(60×102,735B ≈ 6.2MB/분으로 피해 상한은
 * 그대로 둠). Next 캐시가 정상 트래픽 대부분을 흡수한다는 점(위 설명)은 이 여유가 남는 이유다.
 */
export const HEAVY_READ_RATE_LIMIT = 60;
