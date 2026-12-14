# API 백엔드 일원화와 레이트리밋 정책 (#52 · #155 · #118)

- 상태: 03-qa-pending — 구현·코드 교차 리뷰·로컬 검증 완료, 사람 인증 리뷰와 운영 QA 대기
- 작성자: 별도 planner-reviewer 세션
- 기준 코드: master `6aa7d36` (2026-11-27 fetch 및 fast-forward 완료)
- 범위: #52, #155, #118 및 이전과 직접 겹치는 #95 보안 결함
- 보호 범위: #144 관리자 기능과 #139 영구 상세 주소는 별도 기존 과제로 유지한다. 기존 `.gitignore` 수정과 로컬 로그 네 파일은 변경하거나 커밋하지 않는다. 2026-11-27 후속 사용자 요청에 따라 새 브랜치에서 로컬 커밋한다. 푸시·배포·병합은 하지 않는다.

## 배경과 현재 확인

공개 읽기 API는 #147에서 Express와 Next 양쪽에 라우트별 IP당 60회/분 제한이 추가되었다. Express에는 OAuth와 워치리스트 CRUD·세션 폐기 검증·쓰기 Origin 검사까지 이미 구현되어 있다. Next의 중복 API를 제거하되, 프론트 SSR에서 호출하는 `server/http/current-user.ts`의 세션 검증·DB 조회도 백엔드로 옮겨야 DB 접근 경계가 하나가 된다.

현재 백엔드는 Vercel 함수(`api/**` 진입점)와 Render 실행을 둘 다 지원한다. 메모리 카운터는 함수 인스턴스·재시작을 넘어서 공유되지 않는다. `trust proxy: 1`은 코드 설정이며 실측된 배포 토폴로지가 아니다. 또한 SSR→API 요청은 서버 출구 IP로 묶이므로 이를 개인 사용자 IP와 혼동하면 정상 사용자를 집단 차단한다.

## 태스크와 수용 기준

### 1. API 정본과 웹 인증 전달 구조 확정

대상: `lib/api-url.ts`, `next.config.ts`, `app/app-nav.tsx`, `app/login/login-panel.tsx`, `server/http/current-user.ts`, `backend/server.ts`.

- `/api/*` 비즈니스 로직과 세션 검증·권한 검사는 Express만 수행한다. 공개 API 주소는 현재 `/api/*`를 유지한다.
- Next SSR 권한 함수는 쿠키를 백엔드의 관리자 권한 조회 API로 전달하고 `cache: no-store`, 짧은 타임아웃, 실패 시 거부를 적용한다. Next는 세션을 해독하거나 DB를 import하지 않는다.
- 서로 다른 도메인에서 발급한 host-only 세션은 웹 SSR에 전달되지 않는다. 웹 인증은 `/api` same-origin rewrite를 통한 백엔드 전달로 통일하거나, 동일 site 쿠키를 확실하게 지원하는 배포 구조를 명시적으로 마련한다. 선택한 구조에서 OAuth 시작·callback·auth/me·logout·watchlist가 같은 쿠키를 사용해야 한다.
- 프록시를 선택하면 OAuth callback URL은 허용 목록으로 검증한 명시적 공개 인증 origin을 사용한다. 요청의 임의 `Host`/`X-Forwarded-Host`를 신뢰하여 callback을 만들지 않는다. provider 콘솔 callback 등록 변경은 운영 체크 항목이다.
- 로컬 브라우저가 제거된 Next API를 찾는 기존 빈 base fallback을 고친다. 읽기 SSR과 브라우저·OAuth 호출부가 같은 정본으로 도달해야 한다.

수용: Next 런타임 import 경로에서 DB·세션 비밀키 접근이 사라지고, 비로그인/일반 사용자 docs 거부와 관리자 허용이 백엔드 판정으로 동작한다. 개인 응답은 공유 캐시되지 않는다. cross-origin 배포 쿠키가 사라지는 문제를 단위 테스트 통과만으로 해결했다고 기록하지 않는다.

### 2. 중복 라우트 제거와 워치리스트 계약 보강 (#52 · #95)

대상: `app/api/**/route.ts`, `backend/server.ts`, `server/repositories/watchlist.repository.ts`, `test/auth-watchlist.test.ts` 및 필요한 backend HTTP 테스트.

- categories, trends, heatmap, keyword detail/history, watchlist의 Next 라우트를 제거한다. 기존 백엔드 CRUD와 CSRF·세션 폐기 검사를 재사용한다.
- `/api/docs`는 백엔드 관리자 가드 뒤에 유지하거나 사용처가 없으면 제거한다. `/api/db/status`는 제거하여 운영 설정을 공개하지 않는다.
- 인증·워치리스트 응답과 해당 오류에 `Cache-Control: private, no-store`를 적용한다. 인증 실패가 캐시되는 경로를 만들지 않는다.
- DB 미설정 및 예외 응답에서 `DATABASE_URL`, DB 호스트, 사용자 입력 slug 등 내부 detail을 제거한다. Express가 이미 디코딩한 경로를 다시 디코딩하지 않는다. 잘못된 URL escape는 400으로 표준화한다.
- 워치리스트 DELETE ID는 전체 문자열이 양의 안전한 정수인지 검증한다. 중복 INSERT 경합 뒤 기존 행이 없으면 명시적 오류를 내고 undefined 속성 접근을 하지 않는다.
- Next 핸들러 직접 호출 테스트를 실제 Express HTTP 계약 테스트로 교체한다. 테스트용 의존성 대체는 경계에서 최소한으로 적용한다.

수용: 무쿠키·위조·만료·폐기 세션, 누락/불허 Origin, 타 사용자 항목 삭제, 잘못된 ID/본문/인코딩을 거부한다. 타 사용자 삭제는 404이며 호출된 저장소에 인증된 userId가 전달됨을 검사한다. DB 실패 응답에 내부 설정명이 없다.

### 3. 비용 근거와 정상 사용자·NAT 예산 (#155)

대상: 레이트리밋 정책 문서, backend limiter 모듈, 환경 변수 예시.

- 최신 Vercel Pro 공식 요금의 포함량과 초과 단가를 출처·확인일과 함께 기록한다. 함수 invocation, CPU, 메모리 duration, transfer, edge request 등 실제 과금 요소를 구분한다. #145 결과가 있으면 실제 payload·호출 수와 연결한다.
- 홈→상세 여러 개→탐색과 빠른 새로고침의 요청 수를 코드 기준으로 계산하고, 정상 탐색보다 여유 있는 분당 사용자 예산을 제시한다. 예산은 비용 상한 보장이 아니라 남용 방어값임을 명시한다.
- 인증된 사용자는 서명이 검증된 사용자 식별자를 쓰고, 비로그인은 IP 기반의 넉넉한 NAT 예산을 둔다. 클라이언트 입력 사용자 ID는 신뢰하지 않는다. IPv6 prefix 정규화와 메모리 만료·크기 상한을 고려한다.
- 동일 요청의 1초당 5~10회와 일반 화면의 여러 독립 요청을 구분한다. 1분 IP 차단은 NAT·SSR 집단 차단 위험과 비교하여 결정하고 근거를 남긴다. 최소한 초과 요청에는 JSON 429·`Retry-After`·no-store를 반환한다. 차단 중 재요청이 차단 기한을 무한 연장하지 않도록 한다.
- 서버 SSR에서 전달된 요청을 사용자 IP 한 명으로 취급하지 않는다. 신뢰할 수 있는 서버 전용 인증 전달 방식을 도입하거나 SSR 전용 예산을 분리하고, 임의 forwarding 헤더로 우회할 수 없음을 확인한다.

수용: 정상 사용자 시나리오와 다수 사용자 공용 IP 시나리오가 통과하고, 동일 요청 연타는 정해진 경계에서 제한된다. 초·분 경계 우회와 정확한 차단 해제·남은 Retry-After를 가짜 시계로 검증한다. 정책 문서 숫자와 코드 기본값이 일치한다.

### 4. 다중 인스턴스와 프록시 신뢰 검증 (#118)

대상: backend rate-limit 저장소, proxy 설정 및 관리자 전용 진단/운영 관측 절차.

- 운영 다중 인스턴스에는 공유 카운터·차단 저장소(예: 원자적 Redis 스크립트 또는 배포 플랫폼 방화벽)를 사용한다. 메모리 모드는 로컬 개발/명시적 단일 인스턴스용으로만 제한하고 운영 보장으로 표현하지 않는다.
- 공유 저장소 장애의 fail-open/fail-closed 동작과 비용·가용성 영향을 문서화하고 테스트한다. 서명 비밀키·Redis token·인증 쿠키를 진단 출력에 포함하지 않는다.
- 배포별 proxy 설정을 분리하고, direct local 요청은 forwarded 헤더를 신뢰하지 않는다. Vercel/Render 공식 헤더 동작과 실제 요청의 socket address·sanitized forwarding chain·최종 req.ip를 대조한다.
- 두 독립 저장소 클라이언트/앱 인스턴스가 동일 한도와 차단 상태를 공유하는지 회귀 테스트한다.
- 운영 조회 권한이 있으면 Vercel 요청 로그/observability에서 동시 인스턴스 수와 배포 설정을 확인한다. 권한·접속 수단이 없으면 미측정으로 남기고 관리자 실행용 최소 절차를 제공한다. 부하 생성이나 공개 무인증 진단 API로 대체하지 않는다.

수용: 인스턴스가 달라도 카운터가 유지되며 임의 X-Forwarded-For 변경으로 우회하지 못한다. 코드 설정 확인·로컬 시뮬레이션·운영 실측 결과를 별도 표기한다. 운영 미측정은 #118 완료로 표시하지 않는다.

### 5. 호환 정책·배포 체크리스트·검증

- 현재 `/api/*`를 호환 API v1 계약으로 유지하며 이번에 주소를 `/v1`로 바꾸지 않는다. 이후 파괴적 변경은 `/api/v2` 같은 명시적 새 버전과 병행 제공·폐기 예고를 거친다. 기존 필드의 삭제/타입 변경/의미 변경은 파괴적 변경이다.
- 프론트 Vercel 프로젝트에서만 `DATABASE_URL`과 세션/OAuth secret 제거를 계획한다. 같은 Vercel 계정의 백엔드 API 프로젝트에서는 유지해야 한다. 프론트 코드 제거 후 빌드 및 배포 검증을 통과한 뒤 운영 환경 변수를 변경한다.
- DB 비밀키 제거, 공유 저장소 연결, proxy 실측, OAuth callback 등록 및 로그인 실제 동작은 운영 체크리스트에 둔다. 사람 리뷰 없이 인증 변경을 병합하지 않는다.
- 실행: `npm test`, `npm run lint`, `npx tsc --noEmit`, 설정된 frontend/backend 주소를 이용한 `npm run build`, `git diff --check`. 테스트의 baseline 실패와 신규 회귀를 구별한다.
- 이 저장소에는 Unity 프로젝트, `lint:docs`, `loop:gate`, plan-state 하네스가 없으므로 해당 명령 통과를 주장하거나 작업과 무관한 도구를 도입하지 않는다. 문서 링크·상태는 직접 대조한다.

수용: 코드 리뷰 기록에 작성자와 리뷰어를 분리해 남기고 사람 리뷰 필요를 명시한다. 실행한 검증만 결과로 기록한다. 운영 권한 부족 때문에 남은 항목은 구체적이고 재현 가능한 절차와 함께 인계한다.

## 교차 리뷰용 구체 결정과 구현 경계

오케스트레이터와 확인한 구현 선택은 다음과 같다. 아래 값과 선택을 태스크의 구체 기준으로 사용한다.

- 브라우저는 same-origin `/api/*`, Next rewrite destination은 서버 전용 `API_ORIGIN`으로 통일한다. SSR은 같은 origin을 직접 호출한다. `NEXT_PUBLIC_API_URL`은 기존 배포 호환을 위해 읽을 수 있지만 브라우저 인증이 다른 도메인으로 갈라지지 않게 한다.
- OAuth callback은 허용 목록의 고정 `FRONTEND_ORIGIN` 첫 origin을 기준으로 생성한다. provider에 웹 도메인 callback 재등록이 필요하다. 요청 Host 헤더에서 callback을 구성하지 않는다.
- 공개 읽기 기본 예산: 서명이 검증된 사용자당 120회/분, 비로그인 IP당 1,200회/분. 다른 API의 기존 OAuth 10회/분·watchlist 쓰기 20회/분은 이번 공개 읽기 정책과 분리한다.
- 동일 읽기 요청(method + 정규화한 path/query)은 로그인 사용자 2초 내 10회까지, 익명 IP 2초 내 50회까지 허용한다. 초과 시 각각 해당 사용자 읽기 또는 해당 IP 읽기를 60초 차단한다. NAT의 서로 다른 사용자를 구분할 수 없으므로 익명 5~10회/초만으로 IP를 일괄 차단하지 않는다. 차단은 auth/logout/health까지 확장하지 않는다. 정확한 rolling window 경계는 구현과 테스트에서 일치시킨다.
- SSR이 NAT 사용자처럼 합쳐지는 문제는 `BACKEND_PROXY_SECRET`의 서버 전용 인증으로 일반 사용자 예산과 분리한 SSR 6,000회/분 예산을 사용하여 해결한다. method·path/query에 묶인 시간 없는 안정적 HMAC으로 Next의 60초 fetch cache 키를 유지한다. 임의 사용자 헤더·사용자 ID 전달을 허용하지 않는다. 이 비밀키는 DB/세션 비밀키가 아니며 프론트와 백엔드 양쪽의 서버 환경에만 둔다. 공개 브라우저 요청에 이 서명이 포함되어서는 안 된다.
- 공유 저장소는 REST Redis를 지원하고 atomic script로 count/ban을 변경한다. 로컬 테스트는 메모리 구현을 사용한다. Vercel production에서 공유 저장소 미설정은 보호 대상 API를 503으로 닫고 배포 차단 항목으로 남긴다. 무제한 허용·메모리의 운영 자동 fallback으로 보장을 흐리지 않는다. 503/429는 모두 no-store이다.
- Vercel 요금은 2026-11-27 공식 페이지 확인값을 정책 문서에 인용한다: Pro $20/월 및 $20 사용 credit, invocation $0.60/백만, icn1 CPU $0.169/시간·memory $0.014/GB-hour, Flat Rate CDN 최신 구조. 과거 1TB 포함 가정으로 계산하지 않는다. 숫자 출처와 단위는 최종 문서에서 공식 링크와 대조한다.
- 로그인된 Vercel 운영 대시보드에서 API 프로젝트 Ready 배포 `6aa7d365`, 현재 팀 Hobby, Compute Fluid와 최근 12시간 호출 11건·오류/타임아웃 0%를 확인했다. 정확한 동시 인스턴스 수는 해당 화면에 없고 기존 배포에 req.ip/프록시 체인 진단이 없어 실제 홉은 아직 미측정이다. 함수 경로 3개나 cold start 72.7%를 인스턴스 수로 해석하지 않는다. Pro 비용은 전환 가정이며 현재 청구액이 아니다.

구현자 frontend_impl 소유: 프론트 Next API 제거, API URL·rewrite·쿠키 권한 전달, `lib/backend-request.ts` signer/verifier, `test/auth-watchlist.test.ts`. 구현자 backend_impl 소유: `backend/server.ts`와 독립 rate-limit 모듈, 저장소·프록시 검증 및 `test/backend-*.test.ts`. 부모 세션 소유: 비용·운영 정책 문서, 환경 변수 예시, 최종 검증. 서로의 파일을 덮어쓰지 않는다.


## 최종 검증과 남은 QA (2026-11-27)

- 부모 세션 전체 검증: Node24 `npm test` 231/231, `tsc --noEmit`, build, `verify:migrations` SQL 6개, `git diff --check` 통과. lint는 오류 0·경고 2이며 OAuth/로그아웃의 실제 문서 이동이다.
- production Next3117→mock Express4100 smoke: 서로 다른 서명 client IP 유지, 위조 내부 헤더 제거·서명 미노출, OAuth callback 및 Set-Cookie 전달, db/status404 통과. provider 자체 토큰 교환이나 운영 로그인 완료를 뜻하지 않는다.
- 사람 인증 리뷰, 운영 Redis 연결·실제 Lua/두 인스턴스 검증, provider callback 등록·운영 로그인 E2E, 운영 DB 세션 cutoff 적용 검증, 프론트 프로젝트 비밀키 제거가 남았다.
- #118 실제 인스턴스 수·proxy 홉은 미측정으로 열어 둔다. HTML/F5 WAF document 규칙은 게시하지 않아 미적용이다. 익명 5~10회/초를 즉시 IP 차단하지 않는 NAT 정책을 유지한다.
- 이 저장소에는 상태 폴더나 plan-state 하네스가 없어 상태 필드를 변경하고 문서 링크를 대조했다. 존재하지 않는 lint 도구 통과를 주장하지 않는다.
