# 남은 이슈 구현 플랜 (#144 · #139 · #95 · #52 · #155 · #118)

- 작성일: 2026-11-30
- 상태: 03-qa-pending — 로컬 구현·교차 리뷰·QA 및 무료 Redis 자원 연결 완료, 사람 인증 리뷰와 배포 후 운영 검증 대기
- Author: `plan_review` 별도 플래너/리뷰어 세션
- 기준: `codex/api-consolidation-rate-limit`, HEAD `9f18b11`, 최신 fetch 후 origin/master `6aa7d36`
- 변경 보호: 기존 `.gitignore` 수정과 로컬 로그 네 개 유지. 브랜치 분리 금지. 미관련 PR #161 파이프라인 변경 금지. 배포·환경 변수 변경·병합 없이 사람 리뷰 가능한 결과까지 진행한다.

## 현재 근거

2026-12-01 갱신: 사용자 승인으로 무료 Upstash `trenddrop-rate-limit`을 생성하고 `trenddrop-api` Production·Preview에 연결했다. 자동 환경변수 KV 쌍 호환 처리를 추가했고 전체 테스트260/260 및 TypeScript를 커밋 직전 재검증했다. [무료 연결 검토](../reviews/2026-12-01-free-redis.md). 아래 11월30일 기록의 Redis 연결 대기 및 변경 미커밋 상태는 당시 이력이며, 현재 상태는 이 갱신을 따른다. 사용자 요청으로 추가 변경을 같은 브랜치에 커밋한다. 사람 리뷰·병합·푸시·배포·실OAuth·운영instance/proxy실측·WAF게시 대기는 유지한다.

Express `backend/server.ts:createApp`이 API 정본이며 관리자 문서/진단에는 이미 세션·관리자 검사와 no-store가 있다. `server/http/current-user.ts:currentUserCanViewDocs`는 쿠키를 백엔드로 전달하는 웹 권한 어댑터다. `db/schema.ts:keywords.id`가 안정적인 기존 PK이고 `server/repositories/shared.ts:SnapshotRow.keywordId` 및 trend 저장소의 결과에 ID가 있으나 `TrendRow`·`KeywordDetail` 공개 DTO에서 버려진다. 상세와 히스토리는 `keyword.service.ts:getKeywordDetail/getKeywordHistory`에서 slug만 조회한다. collection_runs의 pipeline 값은 수집 `collect`, 랭킹 `popular`이며 상태·시간·개수가 이미 존재한다. `proxy.ts`는 API 전송 헤더를 정리하므로 문서 URL의 진짜 301도 DB 접근 없이 이 경계에서 처리할 수 있다.

## 태스크 1 — 안정 ID 조회와 호환 DTO (#139, backend_impl)

대상: `server/repositories/keyword.repository.ts:dbFindKeywordBySlug`, `server/services/keyword.service.ts:getKeywordDetail/getKeywordHistory`, `server/services/trend.service.ts:buildTimeline` 및 daily DTO 조립, `server/repositories/watchlist.repository.ts:dbWatchlist`, `types/api/{keyword,trend,watchlist}.ts`, `mocks/trends/repository.ts`, `backend/server.ts`.

- `dbFindKeywordById(id)`를 기존 slug 조회와 같은 KeywordRow로 제공한다. ID 정본은 `/api/keywords/id/:id` 및 `/api/keywords/id/:id/history`로 명시하고 ID 전체 문자열을 양의 안전 정수로 검증한다. 기존 `/api/keywords/:slug` 및 history는 숫자 텍스트도 포함하여 slug 의미를 그대로 보존한다. malformed/음수/unsafe numeric을 DB ID로 넘기지 않는다. ID 조회는 명시적 service 함수 또는 selector로 분리하며 기존 slug 함수의 의미를 바꾸지 않는다.
- `KeywordDetail`, `TrendRow`, `WatchlistRow`에 `keywordId?: number`를 호환 필드로 추가하되 실제 DB 및 mock의 새 응답에는 항상 양의 안정 ID를 채운다. TrendRow의 다른 필드와 slug는 유지한다. history의 각 point에 ID를 반복 추가하지 않으며 identifier 조회만 지원한다. mocks에는 순서가 수집 run에 따라 변하지 않는 명시적 ID를 부여한다.
- 최종 구현은 충돌 없는 별도 `/api/keyword-identity/id/:id` 및 `/api/keyword-identity/slug/:slug` 경량 조회를 사용한다. snapshot EXISTS를 포함한 단일SQL이 keywordId/slug만 반환한다. Proxy에는 Next fetch cache가 적용되지 않으므로 공개identity만 process-local 최대1,000항목·60초memo와 pending합치기로 재사용한다. 기존 slug `resolve`나 숫자 slug의 API 의미도 보존한다. route 순서상 기존 `/:slug/history`를 ID detail보다 앞에 두어 `/api/keywords/id/history`가 옛 slug `id`의 history 의미를 보존해야 한다. 명시적 ID history는 `/api/keywords/id/:id/history`이다.
- 주소 결정: canonical은 `/trend/id/123`이다. 키워드 텍스트가 붙지 않는 영구 ID 주소에 `id` namespace를 두어, 기존 `/trend/123`가 숫자 텍스트 slug였던 경우도 보존한다. 기존 모든 단일 segment는 숫자/비숫자 모두 기존 slug 전용 상세 API로 조회해 canonical ID로301한다. ID API 역시 `/id/:id` namespace를 사용하여 기존 숫자 slug API의 의미를 바꾸지 않는다. 없는 ID는 slug fallback 없이404다.

수용: ID와 legacy slug가 같은 키워드를 조회, 없는 ID404, ID가 유지되면 term/slug 변경 후에도 조회 가능, history ID지원, mock ID안정성, 공개 DTO에 내부 DB 필드 유출 없음. 숫자 ID 검증·기존 숫자 slug API/URL 보존·기존history와명시적ID route precedence를 회귀 테스트한다.

## 태스크 2 — 정식 ID URL과 정확한 301 (#139, frontend_impl)

대상: `lib/seo.ts:trendPath/structured data`, 신규 `app/trend/id/[id]/{page,opengraph-image}.tsx`와 기존 `app/trend/[slug]/{detail,page,opengraph-image}.tsx`의 공유 렌더/데이터 helper, `app/trend/page.tsx`, `app/sitemap.ts`, `app/ranking-board.tsx`, `app/stage-aside.tsx`, `app/command-palette.tsx`, `app/explore-view.tsx`, `app/share-card/route.tsx`, 공유·OG·canonical 호출부, `proxy.ts`.

- `trendPath`는 ID가 있으면 `/trend/id/<keywordId>`를 만들고 구 데이터의 ID가 없을 때만 기존 slug URL을 만든다. 서버와 client가 사용할 URL helper는 node:crypto나 DB를 import하지 않는다.
- ranking·chip·검색·상세 진입·탐색 history·watchlist/연관 항목의 DTO ID를 전달한다. 동일 helper로 sitemap·canonical·JSON-LD·OG·Twitter·Kakao·일반 공유 URL을 생성한다. 이미지/API의 기존 slug 인자는 호환하되 새 공유는 ID를 우선 쓴다.
- proxy matcher에 `/trend/:path*`를 추가한다. 기존 `/trend/id/opengraph-image`는 slug `id`의 이미지 경로이므로 legacy OG 분기를 canonical ID 분기보다 먼저 판정한다. `/trend`와 명시적 `/trend/id/:id` 경로는 그대로 Next 상세 페이지로 보낸다. 숫자/비숫자 모든 단일 legacy segment는 backend 경량 slug identity API를 호출하고 `NextResponse.redirect(destination, 301)`로 응답한다. **Next permanentRedirect(308)는 사용하지 않는다.** 기존 `back` 등 query는 보존하고 URL/쿼리를 두 번 디코딩하지 않는다. identity조회 실패/404를 영구 다른 키워드로 캐시하거나 301 루프로 만들지 않는다. proxy fetch에는 짧은 timeout·안정적 SSR HMAC을 사용하며 데이터 접근은 백엔드가 수행한다. redirect는 GET/HEAD에만 적용하고 다른 method는 영구 redirect하지 않는다. 기존 `/trend/:slug/opengraph-image` metadata URL도 대응 ID 이미지 경로로301하며 suffix·query를 보존한다. `/trend/id` 자체는 옛 slug `id`의 URL일 수 있으므로 canonical로 오인하지 않는다.
- proxy의 기존 API reserved header 제거·서명 전달은 그대로 유지하고 trend redirect 분기와 구분한다. 신규 `app/trend/id/[id]`는 명시적 ID API로 상세를 조회하고 없는 ID는 실제404를 낸다. 기존 렌더링을 공통 함수/컴포넌트로 재사용하여 상세 UI를 복사하지 않는다.

수용: production Next→backend smoke에서 legacy 텍스트 실제301·Location `/trend/id/ID`, query보존, 새ID200·canonical/OG공유/sitemap ID일치, 없는ID404. 숫자 legacy URL/API는 본래 slug 의미가 보존되고 정확한 301 테스트가 308을 통과시키지 않는다. iframe/화면 UI를 새로 디자인하지 않는다.

## 태스크 3 — 관리자 전용 읽기 대시보드와 역할 운영 (#144, backend_impl + frontend_impl)

Backend 대상: 신규 `server/repositories/admin.repository.ts`, `server/services/admin.service.ts`, `types/api/admin.ts`, `backend/server.ts:createApp`.

- `GET /api/admin/overview`를 추가한다. 검증된 세션→`isAdmin` 검사 후에만 저장소를 호출한다. body는 사용자/키워드 수와 수집·랭킹 각각 최근 run의 ID, pipeline, status, started/finishedAt, rawSignalCount/keywordCount 등 최소 운영 정보다. pipeline `popular`를 랭킹으로 표시한다. `errorMessage` 원문·apiCallLog·메일·토큰·연결 정보는 반환하지 않는다. 필요하면 고정 오류 유무만 표시한다.
- 기존 `/api/admin/runtime`, `/api/docs`까지 같은 관리자 역할 규칙과 no-store를 대조한다. overview에 mock 정상값을 만들어 장애를 감추지 않는다. DB장애는 고정500/503을 반환한다. 의존성은 createApp construction에서 주입하여 HTTP권한 부정을 검증한다.

Frontend 대상: 신규 `app/admin/page.tsx`·필요한 scoped style/loader, `server/http/current-user.ts`의 공통 backend 권한 어댑터, `app/app-nav.tsx`, `app/robots.ts`.

- `/admin`은 SSR 권한 검사를 통과한 관리자만 렌더링하고 미로그인/일반 사용자는 거부한다. 네비 항목도 관리자에게만 표시하되 보안은 backend API가 맡는다. 대시보드는 개수·최신 수집/랭킹 run 상태·문서/진단 안내를 제공하는 의미 있는 읽기 화면이다. loading/empty/failure를 구별한다. 관리자를 위한 임의 사용자/키워드 쓰기 기능은 추가하지 않는다.
- 사용자별 Cookie 전달과 no-store를 유지하고 robots·메타에 관리자 페이지 noindex를 적용한다.

역할 지정 절차 대상: `docs/admin-operations.md` (부모 세션 문서 소유).

- 현재 `users.role`의 정확한 `'admin'`만 권한을 부여함을 기록한다. 초기 지정 및 해제는 허가된 운영자의 DB절차로 설명한다. `BEGIN`→대상 사용자 ID확인/행잠금→관리자 목록확인→정확한 role변경→기대행수확인→`COMMIT` 또는 `ROLLBACK`을 제시한다. 마지막 관리자 해제를 거부하는 transaction/lock 절차를 명시하고 실행 기록에 actor/target/reason/시각을 남기게 한다. 실제 DB 쓰기·새 admin지정은 이번 작업에서 하지 않는다.

수용: 비로그인401·일반403·관리자200과 모든 거부 시 저장소 미호출, no-store, sensitive error원문 미노출, 실제 `/admin` 일반사용자 거부·관리자 렌더 smoke. 역할 운영 SQL은 스키마와 대조하고 마지막 관리자 보호 논리를 리뷰한다. 인증 변경 사람 리뷰 필수는 유지한다.

## 태스크 4 — 남은 정보 노출·환경 변수·경합 검증 (#95, backend_impl; 환경 예시 부모 소유)

대상: `server/http/errors.ts`, `server/repositories/watchlist.repository.ts:dbAddWatchlistItem`, `.env.example`, 현재 API 에러/인증 응답과 테스트.

- `rg`로 `server/http/errors.ts` 사용처를 확인하고 Next API 제거 후 미사용이면 삭제한다. 내부 입력을 반사하는 detail 응답이 다른 경로에 남았는지 대조한다. URI400·NotFound404·예외500 고정 JSON·개인 응답 no-store를 유지한다.
- 워치리스트 `INSERT onConflictDoNothing` 후 기존 행이 사라진 경합을 실제 저장소 경계의 fake DB 또는 추출된 최소 helper에 주입하여 `existing` 없는 경우 명시적 NotFoundError임을 검증한다. 구현 코드를 그대로 따라쓰기만 하는 테스트를 만들지 않는다.
- `.env.example`에 실제 backend OAuth가 읽는 `KAKAO_CLIENT_ID/KAKAO_CLIENT_SECRET/GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET` 누락을 보완하고 `AUTH_SESSION_SECRET`, pipeline provider/model 설정, 공개 키/서버 비밀키 경계를 코드와 대조한다. 실제 값·token은 출력/커밋하지 않는다.

수용: 공개·인증·관리자 에러에서 연결 문자열/환경 변수/입력 detail 없음, 경합 예외회귀, sample환경 변수 이름과실제 코드 일치. 기존 #52 통합을 되돌리지 않는다.

## 태스크 5 — 실제 Redis Lua 및 운영 확인 도구 (#118 · #155 · #52, 부모 운영검증/도구 소유)

대상: `backend/rate-limit.ts:RATE_LIMIT_LUA/RedisRateLimitStore/requestIp`, 신규 opt-in Redis 통합 스크립트/테스트와 운영 관측 스크립트, `docs/rate-limit-policy.md`.

- 가능한 기존 Docker/WSL/로컬 Redis를 확인하고 격리된 ephemeral Redis에서 **실제 RATE_LIMIT_LUA**를 실행한다. 공유 저장소 client 두 개로 rolling minute·동일 요청 burst·60초 cooldown·Retry-After·시간경계·다른subject 분리·TTL만료를 검증한다. 원격 운영 Redis를 테스트 대상으로 자동 사용하지 않는다. 네트워크 단절이나 Redis 미설정이면 테스트를 통과로 표시하지 않는다. 서비스 설치·이미지 다운로드가 필요하면 이미 허가된 범위와 도구 정책을 따른다.
- 운영 probe는 명시적으로 지정한 API origin에 관리자 Cookie를 환경/stdin으로 전달하여 `/api/admin/runtime`을 소량 호출하고 instanceId/선택IP/chain을 비밀값 없이 요약한다. Cookie·서명·token을 로그에 저장하지 않고 401/403을 실패로 보고한다. 요청ID·함수경로수·cold start율을 인스턴스 수로 환산하지 않는다. 실제 운영 코드는 아직 배포하지 않았으므로 기존배포의404를 실측 완료로 바꾸지 않는다.
- #52 사람리뷰·callback등록·실제로그인·프론트프로젝트 secret제거, #155 정상트래픽 수치·HTML F5 WAF미게시, #118 실제 동시 인스턴스/홉은 코드로 가능한 것과 배포/운영행동 필요 부분을 나누어 상태표로 기록한다. 무배포 조건에서 외부 미완료가 남으면 이슈를 임의종료하지 않는다.

수용: Redis 실Lua 실행 결과와 별도 simulated HTTP계약을 구별한다. signed client 전달·SSR예산분리·기존120/1200/6000분한도 및10/50rolling2초 정책이 퇴행하지 않는다. 운영실측은 실제 관측 결과만 기록한다.

## 태스크 6 — 교차 리뷰·최종 검증·인계 (plan_review + 부모 세션)

- 부모 세션이 플랜 APPROVE한 뒤 위 두 구현자에게 소유 파일별 위임한다. backend_impl이 공개 DTO 추가 및 명시적 ID/admin API 계약을 먼저 공유하면 frontend_impl이 병행 작업한다. proxy.ts는 frontend_impl만 수정한다. shared type은 backend_impl 소유, 부모 env/docs/운영도구 소유로 충돌을 피한다.
- 구현자와 다른 `plan_review`가 diff를 수용기준에 대조한다. reviewer가 자기 구현을 승인하지 않는다. 최대2round 후 미수렴/실제 데이터 충돌/권한결정은 부모에게 보고한다.
- Node24 `npm test`, `npm run lint`, `tsc --noEmit`, 비밀키 없는/명시적 backend 주소의 production build, `verify:migrations`, `git diff --check`를 실행한다. source mtimes 이후 BUILD_ID로 production Next↔backend smoke에서 정확한301·없는ID404·권한거부/관리자UI·no-store·기존OAuth전달을 검증한다.
- 플랜상태와 리뷰기록을 실제 결과로 갱신한다. 이 저장소에는 Unity/loop-gate/doc-harness가 없으므로 무관한 도구를 추가하거나 통과를 주장하지 않는다. 커밋·푸시·배포·병합은 별도 지시 전 실행하지 않는다.


## 플랜 교차 리뷰 결과

- Reviewer: 부모 오케스트레이터 `/root` (작성자 `plan_review`와 다른 세션)
- Round 1: CHANGES_REQUESTED — `/trend/123` 및 numeric shorthand API는 기존 숫자 slug의 의미를 바꿀 수 있음.
- Round 2: APPROVE — canonical `/trend/id/:id`, `/api/keywords/id/:id`를 채택하고 모든 기존 단일 slug·history API를 보존한다. 별도 resolver endpoint 대신 기존 slug 상세의 추가 `keywordId`를 사용한다. 그 외 태스크는 부모 승인 상태를 유지한다.
- 세부 보존 조건: `/api/keywords/id/history`는 legacy slug `id`의 history로 먼저 매치한다. `/trend/id/opengraph-image`도 legacy OG로 먼저 매치한다. canonical ID는 validation 후 명시적 경로에서만 해석한다.

## 구현 리뷰에서 확인한 보정

- 관리자와 웹 권한 API는 세션 폐기 상태를 확인하지 못하면 거부한다. 일반 사용자 기본 가용성 동작과 구별하는 명시적 failClosed 옵션을 백엔드 인증 계층까지 전달한다.
- watchlist GET과 admin overview는 인증 뒤 공용 사용자 읽기 budget을 적용한다. 세션 쿠키가 있으면 서버 HMAC보다 사용자 budget이 우선한다. auth/logout/health의 접근 가용성 예외는 유지한다.
- [Next Proxy 공식 문서](https://nextjs.org/docs/app/getting-started/proxy)에 따라 `fetch`의 next.revalidate는 Proxy에서 적용되지 않는다. 기존 상세 응답을 반복 preflight한다는 초기 선택을 보정하여 `/api/keyword-identity/id/:id`와 `/api/keyword-identity/slug/:slug`의 최소 ID/slug 응답·snapshot EXISTS 단일조회로 바꾼다. 기존 키워드 API namespace와 충돌하지 않는다.
- 프론트는 이 공개 identity만 bounded process-local memo로 짧게 재사용할 수 있다. 권한·쿠키·개인 데이터는 캐시하지 않으며 다중 인스턴스 전역 캐시나 Next Data Cache와 같다고 표현하지 않는다. 없는 경로나 과한 metadata suffix는 DB/API를 조회하지 않는다.


## 2026-11-30 최종 로컬 검증 및 운영 선행 조건

- #144 관리자 읽기 대시보드·역할 운영 절차, #139 충돌 없는 영구 ID 주소·정확한301·공유/SEO, #95 정보 노출·환경 변수·경합 보완의 로컬 코드와 QA를 완료했다. 이슈를 운영 완료로 임의 종료하지 않는다.
- 부모 최종 검증: Node24 전체257/257 PASS (최종 probe 보정 후 재실행), TypeScript PASS, lint오류0·기존 문서이동 경고2, production build PASS, SQL마이그레이션6개검사 PASS, diffcheck PASS. 최종 앱 소스 수정시각 이후 BUILD_ID 생성으로 검증본 일치를 확인했다.
- 실제 PostgreSQL16+Express+productionNext3117에서 numeric/text legacy301·query보존·legacyidOG301·canonical200/SEO/sitemap/PNG·없는ID/overflow/noSnapshot/unknownsuffix404, admin비로그인/일반404·관리자200/no-store/noPII를 확인했다. 실제 관리자 UI와 운영문서 링크도 브라우저에서 확인했다.
- Redis7 실제 Lua·독립2클라이언트·실시간61초만료와 PostgreSQL16 역할변경/마지막관리자/실제cutoff 검증을 별도 격리 환경에서 수행했다. 운영 데이터를 바꾸지 않았다. 일회용 Docker컨테이너3개와 QA서버는 종료·제거했다.
- 운영probe 스크립트와 문서를 제공하고 실제로3개redacted표본을 확인했다. 정확한 운영 동시인스턴스수·proxy홉 측정은 새버전 배포후 확인한다.
- #52/#155/#118 운영 잔여: 인증 변경 사람 리뷰, 공유Redis연결·설정, backend/frontend배포, providercallback등록·실제OAuth E2E, 프론트프로젝트비밀키제거, WAF초안검증/게시, 실제인스턴스·proxy실측이 남았다. 기존 코드의 운영배포를 변경한 적은 없다.
- Redis 결정 이력: 관련이슈검색에서 #118은 Firewall/Upstash검토안만 있고 선택·연결승인 기록은 없었다. 현재팀의재사용Storage도 확인되지 않았다. Upstash Vercel설치경로를 구체화했으나 Accept and Create에는 Vercel Marketplace 이용약관추가조항·Upstash이용약관·개인정보처리방침 동의와 VercelID/이메일/사용량 공유가 필요하다. 해당 버튼은 누르지 않았고 사용자 수동진행을 위한 handoff 상태다.
- WAF document요청100회/10초/IP 429 초안은 저장·게시하지 않았다. HTML/F5 보호 완료를 주장하지 않는다. 새커밋·푸시·배포·운영환경변수 변경·권한부여·병합은 실행하지 않았다.
