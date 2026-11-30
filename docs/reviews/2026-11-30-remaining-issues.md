# 남은 이슈 교차 리뷰 (#144 · #139 · #95 · #52 · #155 · #118)

검토일: 2026-11-30. 기준 브랜치 `codex/api-consolidation-rate-limit`, 구현 전 HEAD `9f18b11`. 기존 `.gitignore` 변경과 로컬 로그 네 개는 보호한다. 인증 변경은 AI 리뷰와 별개로 병합 전 사람 리뷰가 필수다.

## 플랜 교차 리뷰

- Author: `plan_review` 별도 플래너 세션
- Reviewer: 부모 오케스트레이터 `/root`
- 대상: `docs/plans/remaining-issues.md`
- Round 1: CHANGES_REQUESTED — 숫자 URL을 바로 ID로 해석하면 기존 숫자 slug 링크가 다른 키워드를 가리킬 수 있음.
- Round 2: APPROVE — `/trend/id/:id`, `/api/keywords/id/:id`와 ID history를 명시적으로 사용하며 기존 숫자/텍스트 slug 경로를 유지한다. 기존 slug 상세의 추가 keywordId를301 목적지 해석에 재사용한다. 기존 `/api/keywords/id/history`와 `/trend/id/opengraph-image`도 각각 slug `id`의 history/OG 의미를 유지해야 한다.

## 관리자 운영 문서 리뷰 — Round 1

- Author: 부모 세션 `/root`
- Reviewer: `plan_review` (문서 작성자와 다른 세션)
- 대상: `docs/admin-operations.md`
- Verdict: CHANGES_REQUESTED
- 발견: SQL DO block의 마지막 `END`에 세미콜론이 빠져 있어 실행 문법 오류다. `$admin_change$;` 앞은 `END;`이어야 한다. 부모 작성자에게 수정 요청했다.
- 확인: `users.role`은 NOT NULL default user이며 admin 문자열만 허용하는 애플리케이션 규칙과 일치한다. 실제 column `id`, `role`, `session_token_min_iat`, `updated_at`을 사용한다. SHARE ROW EXCLUSIVE 테이블 잠금은 다른 일반 UPDATE/동일 운영 절차와 충돌하여 동시 마지막 관리자 해제를 직렬화한다. 대상 FOR UPDATE·NOT FOUND·영향행수1·마지막관리자 거부·검토후COMMIT/ROLLBACK 절차가 있다.
- 한계: 문서는 실제 DB 역할을 바꾸지 않았고 SQL을 실제 PostgreSQL에 실행한 검증은 아니다. NOTICE는 자동 영구 감사 저장이 아니므로 문서에 정한 actor/target/reason/시각과 변경 전후 역할의 별도 운영 기록이 필요하다. cutoff는 ms 정밀도·세션 발급시각은 초 단위이므로 즉시 같은 초에 재로그인하면 다음 초까지 폐기 판정이 지속될 수 있다.

## 환경 변수 예시 리뷰

- Author: 부모 세션 `/root`
- Reviewer: `plan_review`
- 대상: `.env.example` 추가 변경
- Verdict: APPROVE
- `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`은 `backend/server.ts:oauthProviders`가 읽는 이름과 일치한다. 세션 secret은 기존에 명시되어 있다. 서버 비밀값을 프론트 Vercel에 넣지 않는 경계도 기록했다.
- 현재 collect/rank workflow·`pipeline/claude.mjs`는 Anthropic key와 CLAUDE_MODEL을 사용한다. Gemini 및 VERDICT의 기존 도구용 설명이 이 사용처와 일치한다. 실제 값을 출력하거나 변경하지 않았다.

## 구현 리뷰·검증 상태

backend_impl/frontend_impl 구현 완료 후 별도 리뷰를 진행한다. 실제 Redis Lua 격리 통합 검증은 부모 세션이 진행 중이며, 결과 확인 전 통과로 기록하지 않는다. 운영 배포·WAF 게시·provider callback 변경·프로덕션 역할 변경·사람 리뷰·이슈 종료는 실행한 것으로 간주하지 않는다.

## 관리자 운영 문서 리뷰 — Round 2

- Author: `/root`; Reviewer: `plan_review`
- Verdict: APPROVE (스키마·코드 및 SQL 문법 대조 범위)
- 요청한 DO block 마지막 `END;` 보정을 확인했다. 사용자 역할 필드·폐기 기준·timestamp 컬럼과 일치하고 마지막 관리자 강등 경합을 잠금으로 직렬화한다. 운영 역할 변경을 실행한 것은 아니다. 강한 테이블 잠금은 사용자 쓰기도 일시 차단하므로 트랜잭션을 짧게 유지하고 유한 lock/statement timeout을 쓰는 운영 권고를 부모에게 전달했다.

## 구현 리뷰 — Round 1

- Authors: `backend_impl` (ID조회·DTO·관리자API·경합검증), `frontend_impl` (ID페이지·공유·proxy·관리자화면), 부모 세션 (운영 검증/도구/문서)
- Reviewer: `plan_review` 별도 세션
- Verdict: CHANGES_REQUESTED
- 발견/수정 요청: 관리자 `requireAdmin`이 기존 `getActiveUserId`를 거쳐 세션 cutoff 조회 실패를 soft-fail로 허용한다. revoked admin의 cutoff 조회만 실패하고 역할 조회가 성공하는 경우 privileged data 접근이 가능하다. 일반 사용자 가용성 정책은 유지하되 관리자 경계는 폐기 검증 실패 시 거부하도록 최소한의 strict 경로와 회귀 검증을 요청했다.
- 발견/수정 요청: trend proxy가 canonical로 인정하는 path shape가 길이3이상 전체여서 존재하지 않는 하위 suffix도 전체 상세 DB/API 조회를 발생시킨다. 실제 page/metadata 이미지 path만 사전 조회하도록 제한을 요청했다.
- 비용·캐시 확인: [Next 공식 Proxy 문서](https://nextjs.org/docs/app/getting-started/proxy)는 fetch의 cache/next.revalidate/tags가 Proxy에서 효과가 없다고 명시한다. 현재 fetchApi의60초 설정은 proxy preflight를 캐시하지 않는다. 반복 canonical 요청마다 상세 조회가 추가되고 render Data Cache와 공유되지 않으므로 plan의 proxy 캐시 가정을 정정하고 반복실측·명시적 선택을 부모에게 요청했다. 개인 권한은 캐시하면 안 되고 공개 identity 조회에만 제한적 보완을 검토한다.
- 확인: 실제 pipeline 상태는 running/success/partial/error이며 admin 표시 enum과 맞는다. ID 정본은 별도 namespace로 숫자 slug와 `id/history` 의미를 보존한다. ID DB 조회는 int4 범위를 검사한다. DTO ID는 additive이며 mock에 안정 ID를 명시한다. admin 저장소/서비스는 allowlist projection으로 사용자메일·원본오류·API로그를 제외하고 실패를 mock 정상으로 바꾸지 않는다. 권한 거부시 서비스 미호출과 no-store HTTP 테스트가 있다. 실제 watchlist 저장소의 INSERT경합→빈SELECT 결과를 주입한 회귀 테스트를 확인했다.
- 검증 잔여: production Next에서 정확한301·query보존·없는ID404·생성OG metadata route·관리자SSR/거부/개인캐시와 proxy 비용 관측을 부모가 진행한다. 단위테스트만으로 실행 결과를 단정하지 않는다.

## 구현 리뷰 — Round 2 백엔드

- Author: `backend_impl`; Reviewer: `plan_review`
- Verdict: APPROVE (백엔드 코드와 회귀 검증 범위)
- 관리자 가드와 `/api/auth/permissions`에서 `failClosed:true`를 실제 `getActiveUserId`→`isSessionRevoked`까지 전달한다. privileged 검증은 DB 미설정/조회 실패를 폐기로 취급하고 일반 사용자 기본 동작은 유지한다. 실제 인증 함수와 session service에 DB cutoff 실패를 주입한 HTTP 회귀에서 privileged 경로401·역할/overview 미호출을 검증한다.
- watchlist GET은 인증 후 read limiter를 적용하고 인증 ID를 response.locals로 넘겨 중복 DB 인증을 피한다. admin overview도 requireAdmin 후 limiter를 적용한다. 서명된 세션 쿠키의 사용자 budget을 SSR HMAC보다 우선하여 개인 SSR이 private read budget을 우회하지 않는다. cross-read cooldown과 logout/health 접근 유지 테스트를 확인했다.
- 신규 `/api/keyword-identity/{id,slug}/:value`는 기존 slug/API 의미와 충돌하지 않는 namespace다. DB는 명시적 필드와 snapshot EXISTS를 단일 조회하고 상세/history/contents를 조립하지 않는다. snapshot 없는 ID는404다. 프록시 메모 및 최종 production 전송 검증은 프론트 보정 완료 후 확정한다.
- 작성자 보고: focused41/41와TypeScript PASS. 전체테스트·build는 부모 세션 최종검증으로 별도 기록한다.

## 실제 Redis 검증 — 부모 세션 실행 결과

격리된 Redis7에서 실제 RATE_LIMIT_LUA를 실행했다. 독립 client 두 개의 공용 rolling minute·burst·cooldown·subject 분리와 실제60초 TTL 만료를 기다린 재허용까지 PASS했다. 이전 transport 시뮬레이션과 다른 실제 Lua 검증이며 운영 Redis에 연결하거나 설정을 변경한 것은 아니다.

## 실제 PostgreSQL 검증 — 부모 세션 실행 결과

격리된 PostgreSQL16에서 기존 SQL migration6개 적용 PASS. 실제 DB 서비스·HTTP의 숫자 legacy slug/ID분리, 이름·slug 변경후 동일ID조회, snapshot 없는 identity404, admin counts/status와PII미노출, 실제 DB cutoff 적용뒤 admin/permissions/docs 세션거부를 검증했다.

관리자 운영 문서 SQL도 실제 PostgreSQL에서 승격·강등·없는대상rollback·마지막관리자거부 PASS했다. END세미콜론 보정과 유한timeout을 반영한 절차다. 운영계정 역할을 바꾼 결과로 해석하지 않는다.

## WAF 상태

부모가 확인한 현재 Hobby UI는 규칙1개를 지원하고 기존 게시 규칙은 없다. document GET 100회/10초/IP 429 및 API/RSC/prefetch 제외 규칙은 검토용 초안이며 저장/게시하지 않았다. 브라우저 동작이 dispatch 전 중단되었으므로 F5 보호 적용 완료로 기록하지 않는다.

## 구현 리뷰 — Round 2 프론트 및 최종 설정 대조

- Author: `frontend_impl`; Reviewer: `plan_review`
- Verdict: APPROVE (코드·focused 회귀 범위, 최종 production 검증 대기)
- `PublicKeywordIdentityCache`는 공개 identity만 origin+path key로 최대1,000항목·60초 보관하고 동일 pending을 합친다. pending도1,000개로 제한하며 TTL만료·capacity eviction이 있다. 반환값 복사로 외부변경을 막고 payload의 양의 안전ID/문자열slug를 검증한다. Cookie/권한/오류는 저장하지 않는다. lookup은 명시적인 identity 경로만 허용하고 server HMAC을 사용한다. 이는 인스턴스별 최적화이며 전역 보호나 Next Data Cache가 아니다.
- Proxy는 page 및 단일 metadata ID suffix를 포함한 OG 경로만 허용하고 그 외 하위 경로는 API 조회 없이404다. legacy slug `id`의 OG 분기를 먼저 판정하며 숫자 slug도 기존 slug identity로 조회한다. query는 원본 URL clone에 그대로 두고301 Location만 canonical ID로 바꾼다. canonical 존재 확인도 경량ID조회와 같은 memo를 사용한다.
- 작성자 focused8/8 PASS 보고. 테스트에서 fakeclock TTL·capacity·origin분리·pendingcoalescing·오류미캐시, 반복legacyquery변경 시 backend1회, 지원하지않는경로0회, 관리권한no-store를 확인했다. 생성된 production OG metadata suffix와 전체 HTTP 검증은 부모 실행 결과로 별도 기록한다.
- `.env.example`의 미사용 VERDICT_MODEL/VERDICT_EFFORT 제거는 실제 pipeline/lib/backend/server/app/workflow 검색에서 reader가 없어 APPROVE. OAuth4변수 추가는 이전리뷰와 같다. db/schema.ts는 role 주석만 admin 운영문서로 연결하며 SQL schema 변경이 없다. docs allowlist에 관리자 운영/정책 문서를 추가한 변경은 기존 docs 관리자 가드 뒤에서 제공된다.

## 최종 운영 probe 독립 리뷰

- Author: `frontend_impl`; Reviewer: `plan_review`
- Verdict: APPROVE (malformed response 보정 및 focused 4/4·TypeScript PASS 확인)
- `scripts/probe-runtime.mjs`는 origin에 HTTPS 또는 HTTP loopback만 허용하고 사용자정보·path·query·fragment를 거부한다. CLI는 환경변수만 받고 추가인자를 거부하며 Cookie에 CR/LF/과도길이를 금지한다.1~5개표본·5초timeout·redirect error·no-store로 제한한다.
- 401/403에서 원문body를 읽지 않고 즉시 실패한다. UUID/IP/최대16개chain과 제한된trust값만projection하며 세션·토큰·서명·예외원문을 출력하지 않는다. 표본의processID수를 동시인스턴스수로 단정하지 않는다.
- 새스크립트 Round1 발견:200data{}가 성공으로 표시될 수 있음. Round2는 validUUID instanceId와 requestIp가 없으면 invalidresponse로 실패하도록 보정한 것을 확인했다. 작성자의 최종 focused 4/4 및 TypeScript PASS 보고를 확인했다. 앱source나Nextbuild에는 영향을 주지 않는 별도CLI이다.

## 최종 검증 — 전체 테스트

부모 세션의 최종 Node24 전체 테스트 257/257 PASS. 운영 probe 응답 검증 보정 후 전체를 재실행한 결과다. 별도 focused 4/4 및 TypeScript 재검증도 PASS했다.

## 최종 검증 — TypeScript

부모 세션 TypeScript PASS. int4범위초과 ID는 backend400·서비스미호출, 웹404·identity조회미호출로 일관되게 검증한다.

## 최종 검증 — lint

부모 세션 오류0·기존 navigation 경고2. OAuth 및 로그아웃의 전체문서이동 동작이다.

## 최종 검증 — production build

부모 세션 앱소스freeze후 production build PASS. BUILD_ID9:18:38이keywordhelper/proxy9:17:35와backend9:17:39보다 나중임을 확인했다. 최종probeCLI 보정은 앱import에 속하지 않는다.

## 최종 검증 — SQL 및 diff

마이그레이션검사6SQL PASS·diffcheck PASS. 실제 PostgreSQL16 migration6개적용과 역할/세션/조회 검증은 앞의 독립실DB기록을 함께 본다.

## 최종 검증 — 실제 production Next와 브라우저

부모 세션 productionNext3117+Express+실제격리PostgreSQL에서 legacy숫자456·변경된textslug의정확한301/queryback보존, legacyidOG301, canonicalIDpage200/canonical/sitemap/PNG를 검증했다. absent99999999·overflow2147483648·스냅샷없는ID3·unknownsuffix는404였다. 관리자비로그인/일반사용자404·관리자200/no-store/noPII와runtimeprobe3개표본redaction도통과했다.

브라우저에서 실제관리자화면의사용자2명·키워드4개·상태카드·링크와운영문서내용을확인했다. QA루프백서버와일회용Docker컨테이너3개는종료·제거했다. 운영데이터나역할을변경한결과가아니다.

## 최종 상태와 운영 대기

코드교차리뷰 APPROVE. 플랜03-qa-pending: #144/#139/#95 로컬코드·QA완료이며 #52/#155/#118의사람인증리뷰·운영Redis연결·배포·callback등록/실제OAuth·프론트secret제거·WAF게시·운영instance/proxy실측은남았다.

Redis이슈이력은#118의Firewall/Upstash검토안외기존선택/연결승인을찾지못했다. Upstash Vercel설치화면의Accept and Create는VercelMarketplace약관추가조항·UpstashTerms/Privacy동의와VercelID/이메일/사용량공유가필요하다. 부모는이를누르지않았고수동진행handoff를준비했다. 이번작업은이동의나새연결을대신승인하지않았다. 기존재사용Storage연결도없었다.

WAF초안은미저장·미게시이며F5보호완료로기록하지않는다. 새커밋·푸시·배포·운영환경변수변경·권한부여·병합은없었다. 실제사람인증리뷰전병합하지않는다.

운영 probe 추가 회귀의 실행 결과: focused 4/4 PASS, TypeScript PASS. HTTP200의 빈 body/data, 잘못된 UUID/IP는 모두 실패로 처리하며 비밀 원문을 출력하지 않는다. 이 추가 검증은 앞서 통과한 앱 production build를 변경하지 않는다.
