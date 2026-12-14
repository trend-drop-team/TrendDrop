# #52 · #155 · #118 교차 리뷰 기록

검토일: 2026-11-27. 코드 기준: `6aa7d36` 이후 미커밋 diff. 인증 변경은 이 AI 교차 리뷰와 별개로 병합 전 사람 코드 리뷰가 필수다.

## 플랜 리뷰

- Author: planner-reviewer 별도 세션 (`plan_review`)
- Reviewer: 부모 오케스트레이터 세션 (`/root`)
- 대상: `docs/plans/api-consolidation-rate-limit.md`
- Verdict: APPROVE (부모 세션 전달 결과 기록)
- 확정 보정: 로그인 120회/분·익명 IP 1,200회/분·검증된 SSR 6,000회/분. 동일 요청은 로그인 10회/rolling 2초, 익명 50회/rolling 2초까지 허용하고 초과 시 각각 사용자/IP 읽기 60초 차단. SSR HMAC은 method·path/query에 묶고 타임스탬프 없이 캐시 키를 보존한다. same-origin rewrite와 backend 권한 정본을 사용한다.

## 구현 리뷰 — 프론트 Round 1

- Authors: 별도 구현 세션 `frontend_impl`; 통합 API 계약 구현은 `backend_impl`
- Reviewer: planner-reviewer 별도 세션 (`plan_review`), 구현 작성자가 아님
- 범위: Next 중복 API 제거, API URL/rewrite, 브라우저 인증 호출, Next docs 권한 조회, SSR 서명 모듈, API 계약 테스트 전환
- Verdict: APPROVE (코드 수준, 백엔드 완료와 최종 실행 검증 조건부)
- 확인: `app/api`의 9개 중복 핸들러 제거. 브라우저 인증은 same-origin이며 Next SSR은 DB·세션 검증 모듈 대신 backend permissions 응답을 사용한다. permission 요청은 no-store·5초 제한·실패 시 거부다. HMAC 검증은 method/path/query 전체와 묶이고, 잘못된/배열 헤더와 짧은 키를 거부하며 timing-safe 비교를 사용한다. SSR 공개 조회는 안정적 서명 헤더를 사용하여 60초 재검증 캐시를 유지한다.
- 테스트 검토: frontend API URL·서명 단위 테스트, 실제 Express listener를 사용하는 watchlist HTTP 계약 테스트로 전환한 코드를 확인했다. 실행 결과는 부모의 최종 검증 결과에 별도 기록한다. 폐기 세션/권한/no-store 통합 범위는 백엔드 테스트 완료 후 추가 검토한다.
- 알려진 한계: same-origin rewrite의 실제 OAuth callback·Set-Cookie와 provider 등록은 운영 검증 전이다. `.next`의 삭제 라우트 타입 잔재는 빌드로 재생성해야 하며 기능 결함으로 단정하지 않는다. 현재 프론트 import 그래프에 DB·세션 secret import는 없지만 미래 클라이언트 import를 막는 server-only 표식은 별도 개선 여지가 있다.

## 비용 정책 문서 리뷰 — Round 1

- Author: 부모 오케스트레이터 세션 (`/root`)
- Reviewer: planner-reviewer 별도 세션 (`plan_review`)
- 대상: `docs/rate-limit-policy.md`
- Verdict: APPROVE (산술·구현 일치성 확인, 운영 실측 제외)
- 함수당 계산: $0.60/1,000,000 + 0.010/3600×$0.169 + 1×0.100/3600×$0.014 = $0.00000145833. 방문당 30회는 $0.00004375. 월 90,000/900,000/9,000,000회는 반올림해 $0.13/$1.31/$13.13으로 표와 일치한다. API 20회×25,000 bytes는 월 3,000/30,000/300,000 방문에 1.5/15/150GB로 일치한다.
- 가정·제외 비용·크레딧 차감 전 금액·요금제 활성 여부를 명시하고, 청구 보장이나 운영 측정값으로 과장하지 않는다. #145 미완료와 #118 인스턴스/홉 미측정을 명시한다.
- 정상 사용자 예산과 NAT 차단 위험을 구분하고, 로그인 연타만으로 회사 IP를 막지 않는 결정을 설명한다. 최종 rate-limit 모듈·backend 테스트가 완료되면 rolling window 및 Retry-After 동작과 다시 대조한다.

## 운영·사람 리뷰 잔여

- 운영 Redis 연결과 두 인스턴스 공유 상태 실검증
- Vercel 실제 동시 인스턴스 지표·proxy hop 관측
- 같은 출처 rewrite 경유 OAuth 시작/callback/Cookie·로그인/로그아웃 및 docs 접근
- 백엔드 배포 후 프론트에서만 DB·인증/OAuth secret 제거
- 위조·만료·폐기 세션, CSRF Origin, 타 사용자 삭제·관리자 권한에 대한 사람 리뷰

## 구현 리뷰 — 백엔드 및 프록시 통합 Round 1

- Authors: `backend_impl` (Express·limiter·저장소·테스트), `frontend_impl` (proxy·서명·전달)
- Reviewer: `plan_review` 별도 세션
- Verdict: CHANGES_REQUESTED (회귀 테스트 보완, 코드 차단 결함은 발견하지 못함)
- 확인: 서명된 frontend client IP를 backend가 검증해 사용하므로 익명 요청이 Next 출구 IP 하나로 모이지 않는다. client 서명은 `client` 영역·메서드·전체 path/query·IP에 묶이며 SSR 서명과 호환되지 않는다. 공개 proxy는 reserved 내부 자격증명을 제거하고 플랫폼이 덮어쓴 IP만 서명한다. SSR 공개 조회만 별도 pool을 사용하며 세션/관리자 인증을 대신하지 않는다. 프론트 client forwarding은 사용자·IP 예산을 유지한다.
- 확인: 공유 Redis 키는 subject hash tag로 같은 slot에 모이고 Lua 한 번으로 rolling minute/burst/cooldown을 원자 변경한다. 서버 Redis 시각을 사용하고, 차단 재시도는 기한을 연장하지 않는다. 로컬 memory는 크기·만료 한도가 있고 운영 Vercel은 memory로 조용히 fallback하지 않는다. DB 설정/예외 detail 제거, 한 번만 경로 decode, 전체 DELETE ID 검증, 관리자 문서/진단 가드와 no-store를 확인했다.
- 요청한 보완: 실제 HTTP에 위조/만료 세션을 넣은 401, 폐기 판정에 따른 서비스 미호출 계약, 실제 burst 초과 429의 Retry-After/no-store 및 auth/logout/health 비차단 회귀 테스트. 기존 단위 검증만으로 이 HTTP 수용 기준 전체를 증명하지 않는다.
- 실행 검증: 작성자들의 focused frontend/backend 통과 보고가 있으며 최종 full test/lint/tsc/build는 부모 세션에서 별도 수행한다. 이 리뷰는 실행하지 않은 결과를 통과로 기록하지 않는다.
- 운영 한계: Redis transport 테스트는 같은 키에 도달하는 두 클라이언트 계약 시뮬레이션이다. 실제 Lua 실행과 운영 인스턴스 공유 검증은 미실시이며 배포 체크리스트 잔여다. 실제 Vercel 헤더 덮어쓰기·rewrite 뒤 서명 경로 보존·OAuth Cookie 전달 역시 운영 검증이 필요하다.

## 구현 리뷰 — 백엔드 및 프록시 통합 Round 2

- Author: `backend_impl`; Reviewer: `plan_review` 별도 세션
- Verdict: APPROVE (코드·로컬 회귀 범위, 운영 및 사람 리뷰 잔여 유지)
- Round 1 요청 해결: `test/backend-security.test.ts`에 실제 HTTP 위조·올바르게 서명됐지만 만료된 쿠키의 watchlist/auth/me/permissions 401·no-store, 폐기 판정 null을 따른 모든 watchlist 작업·permissions 거부와 서비스 미호출, read burst 11번째429·Retry-After·no-store·다른 읽기 경로 차단·logout204·health200 검증을 추가했다. 작성자가 Node24 focused 21/21 통과, backend ESLint와 diff 검증 통과를 보고했다.
- 폐기 검증 한계: HTTP 테스트의 폐기 여부는 인증 계층 DI로 대체한다. 기존 session cutoff 단위 테스트와 실제 라우트 가드 연결을 대조했으며 운영 DB의 cutoff 갱신부터 실제 세션 거부까지는 운영 체크로 남긴다.
- 프록시 회귀 대조: `lib/client-proxy.test.ts`는 IP·path/query·method 변조, client/SSR 서명 영역 분리, 외부 내부 헤더 제거, 플랫폼 IP만 전달, IP/키 누락503, 로컬 IP/서명 비신뢰를 검사한다. 전달 자격증명은 Next 내부 request override에만 두며 일반 response header로 내리지 않는다. production SSR은 키 미설정 시 요청 전에503으로 실패하므로 일반 사용자 풀을 오염시키지 않는다.
- 정책 동기화: 프록시 서명 전달과 `/api/*` 키/IP 미설정503을 운영 정책에 반영한 것을 확인했다. 최종 full test/lint/TypeScript/build 결과는 부모 세션 검증 후 기록하며, 이 APPROVE가 운영 배포 또는 사람 인증 리뷰 승인을 대신하지 않는다.

## 최종 검증 — 전체 테스트

부모 세션 실행 결과: Node24 `npm test` 231/231 PASS. 이 결과에는 Round 2의 실제 HTTP 세션 부정·read429 회귀가 포함된다.

## 최종 검증 — TypeScript

부모 세션 실행 결과: `tsc --noEmit` PASS. 삭제된 Next API route의 stale `.next` 타입은 빌드 재생성 후 정리된 상태로 확인했다.

## 최종 검증 — lint

부모 세션 실행 결과: 오류 0·경고 2. 두 경고는 OAuth와 로그아웃에서 `window.location.assign`을 통한 전체 문서 이동이며 해당 인증 흐름에 필요하다.

## 최종 검증 — build

부모 세션 실행 결과: Node24 production build PASS. 검증 환경은 `API_ORIGIN=http://127.0.0.1:4100`, `DATABASE_URL` 및 `DATABASE_URL_POOLED`을 비운 상태다. 소스 수정 시각은 생성된 BUILD_ID보다 앞선 것으로 확인했다.

추가 CI diff 리뷰: `.github/workflows/ci.yml`의 Build 단계에만 비밀값 없는 `API_ORIGIN=http://127.0.0.1:4000`을 설정한 변경은 APPROVE. rewrite origin 구성 검증을 위한 placeholder이며 운영 설정·DB secret을 CI에 추가하지 않는다.

## 최종 검증 — 마이그레이션 및 diff

부모 세션 실행 결과: `verify:migrations` SQL 6개 PASS, `git diff --check` PASS. 이번 검증은 운영 DB에 migration을 적용한 것이 아니다.

## 최종 검증 — 실제 Next production 전송 smoke

부모 세션 실행 결과: production `next start` 포트3117에서 mock Express 포트4100으로 요청하는 smoke PASS. 서로 다른 서명 client IP 보존, 위조 내부 헤더 제거, 일반 응답에 전달 서명 미노출, OAuth callback 주소와 Set-Cookie 전달, 제거한 db/status404를 검증했다. provider 서버의 실제 token 교환·프로필 조회와 운영 세션 E2E는 포함하지 않았다.

## 운영 화면 관측 — #118 미완료

부모 세션이 로그인된 Vercel 대시보드에서 `trenddrop-api`의 master `6aa7d365` Ready 배포, 현재 팀 요금제 Hobby, Compute model Fluid를 확인했다. 최근 12시간 호출 11건·오류0%·타임아웃0%·CPU p75 75ms·평균 메모리391MB/할당2.05GB·cold start72.7%, 함수 경로3개를 관측했다. 이 표본을 사용자 p99·평균 비용이나 정확한 인스턴스 수로 환산하지 않는다.

동시 인스턴스 수는 제공된 화면에서 확인하지 못했고 기존 운영 배포에는 req.ip/체인 진단이 없어 실제 proxy 홉도 미측정이다. 운영 접근 불가였다는 초기 가정은 대시보드 관측으로 정정했지만 #118 완료를 뜻하지 않는다. Pro 비용은 현재 Hobby 청구가 아닌 전환 시나리오다.

## 최종 상태

코드 교차 리뷰 APPROVE. 플랜은 `03-qa-pending`으로 기록한다. 인증 변경 사람 리뷰, 운영 Redis·실제 Lua/다중 프로세스 공유 검증, provider callback 등록 및 운영 OAuth E2E, 실제 DB cutoff 폐기 확인, 로그인 검증 후 프론트 프로젝트에서만 DB/세션/OAuth secret 제거가 남았다. F5 HTML/RSC 요청 자체를 API limiter로 차단했다고 주장하지 않으며 WAF document 규칙은 미게시·미적용이다. 커밋·푸시·배포·병합은 하지 않았다.
