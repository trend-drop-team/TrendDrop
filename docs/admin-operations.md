# 관리자 운영과 권한 절차 (#144)

검토일: 2026-11-30. 관리자 화면은 `/admin`이며 수집·랭킹의 최신 실행 상태, 사용자·키워드 수와 운영 문서/진단 연결을 제공한다. 일반 사용자 서비스와 경로를 분리하고 noindex·no-store를 적용한다. 사용자 목록의 이메일, 실행 원본 오류, API 호출 로그, 비밀키를 화면으로 보내지 않는다.

## 권한 경계

권한은 `users.role`이 정확히 `admin`인 사용자에게만 부여한다. 미로그인 API 요청은 401, 로그인한 일반 사용자는 403이다. UI 메뉴가 보이지 않아도 `/api/admin/*`와 `/api/docs`의 서버 검사를 우회할 수 없다. 페이지의 SSR 검사와 백엔드 API 검사를 모두 수행한다. 세션 서명·만료·폐기 확인은 백엔드가 맡는다.

`/api/admin/overview`는 개수와 최소 실행 메타데이터만 반환한다. `/api/admin/runtime`은 인증된 관리자가 프록시 관측에만 사용한다. 공개 health와 달리 운영 진단은 관리자만 호출할 수 있으며 인스턴스 ID, 선택 IP, socket과 전달 체인을 관측한다. 이 응답은 공유하거나 영구 저장하지 않는다. 시간에 걸쳐 나타난 서로 다른 process ID를 동시 인스턴스 수로 해석하지 않는다.

## 초기 관리자 지정·해제

관리자 역할을 설정하는 공개 API는 제공하지 않는다. DB 접근 권한이 있는 지정 운영자만 아래 절차를 실행한다. 실행자·대상 사용자 ID·사유·실행 시각과 변경 전후 역할을 운영 기록에 남긴다. 이 문서의 SQL은 예시이며 실제 계정의 역할을 자동 변경하지 않는다.

1. 허가된 DB 콘솔에서 대상 사용자 ID와 본인 확인 정보를 대조한다. 화면에 나온 이메일만 믿고 임의 승격하지 않는다. 대상이 없으면 중단한다.
2. 아래 `target_id`, `desired_role`, `operator_name`, `change_reason`을 실제 승인 건으로 바꾼다. 비밀키나 비밀번호를 사유에 넣지 않는다.
3. 트랜잭션 안에서 테이블 잠금과 대상 행 잠금을 획득하고, 마지막 관리자 해제를 거부한다. 여러 운영자가 동시에 해제해 관리자 0명이 되는 경합도 테이블 잠금으로 방지한다.
4. 변경 전후를 확인하고 예상한 한 행이 아니면 `ROLLBACK`한다. 검토 후 `COMMIT`한다. 세션 폐기 기준도 갱신하므로 대상은 다시 로그인해야 한다.

이 테이블 잠금은 OAuth의 사용자 정보 갱신 같은 일반 쓰기도 대기시킨다. 실행 전 승인·대상 확인을 마치고 트랜잭션을 짧게 유지하며, 결과 확인 뒤 즉시 COMMIT 또는 ROLLBACK한다. 대기/실행 시간도 아래처럼 제한한다.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;

DO $admin_change$
DECLARE
  target_id bigint := 123; -- 확인한 실제 사용자 ID
  desired_role text := 'admin'; -- 'admin' 또는 'user'
  operator_name text := '승인된 운영자';
  change_reason text := '승인 기록 번호와 변경 사유';
  previous_role text;
  admin_count bigint;
  changed_count integer;
BEGIN
  IF desired_role NOT IN ('admin', 'user') THEN
    RAISE EXCEPTION 'Unsupported role';
  END IF;
  SELECT role INTO previous_role FROM users WHERE id = target_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Target user does not exist'; END IF;
  IF previous_role = 'admin' AND desired_role = 'user' THEN
    SELECT count(*) INTO admin_count FROM users WHERE role = 'admin';
    IF admin_count <= 1 THEN RAISE EXCEPTION 'Cannot remove the last administrator'; END IF;
  END IF;
  UPDATE users
     SET role = desired_role, session_token_min_iat = clock_timestamp(), updated_at = clock_timestamp()
   WHERE id = target_id;
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  IF changed_count <> 1 THEN RAISE EXCEPTION 'Unexpected affected row count'; END IF;
  RAISE NOTICE 'Admin role change: actor=%, target=%, old=%, new=%, reason=%, time=%',
    operator_name, target_id, previous_role, desired_role, change_reason, clock_timestamp();
END;
$admin_change$;

-- 변경 대상을 확인한 뒤 COMMIT. 잘못되었으면 ROLLBACK.
SELECT id, role, session_token_min_iat FROM users WHERE id = 123;
-- COMMIT;
-- ROLLBACK;
```

SQL의 대상 ID와 확인 SELECT의 ID는 같은 값으로 바꾼다. 실행 후 대상자의 재로그인, `/admin` 허용·거부, 기존 세션 거부를 확인한다.

## 장애 대응

DB나 백엔드 권한 판정이 실패하면 관리자 접근은 거부한다. 개수를 0으로 꾸미거나 mock 정상값을 대신 표시하지 않는다. 관리자 화면 오류와 서비스 공개 오류는 내부 접속 정보 대신 고정 안내를 사용한다. 원인은 접근이 통제된 서버 로그에서 확인한다.

## 인스턴스·프록시 관측 도구

배포 후 `node scripts/probe-runtime.mjs`를 사용한다. 대상은 `RUNTIME_API_ORIGIN`, 관리자 전체 Cookie 헤더는 `RUNTIME_SESSION_COOKIE` 환경 변수로만 전달한다. 인자로 비밀값을 넘기지 않는다. `RUNTIME_SAMPLES`는1~5, 기본3이다. HTTPS를 사용하며 로컬 테스트 주소만 HTTP를 허용한다.

```powershell
$env:RUNTIME_API_ORIGIN = 'https://trenddrop-api.vercel.app'
$runtimeCookie = Read-Host '관리자 Cookie 헤더 (td-session=...)' -AsSecureString
try {
  $env:RUNTIME_SESSION_COOKIE = [System.Net.NetworkCredential]::new('', $runtimeCookie).Password
  node scripts/probe-runtime.mjs
} finally {
  Remove-Item Env:\RUNTIME_SESSION_COOKIE -ErrorAction SilentlyContinue
  $runtimeCookie.Dispose()
}
```

401·403이나 접속 실패는 실패로 종료한다. 원본 응답·Cookie·Authorization·서명은 출력하지 않고 허용된 진단 필드만 요약한다. 출력에 사용자 IP가 포함될 수 있으므로 이슈나 커밋에 그대로 첨부하지 않는다. API 직접 경로와 웹 origin 경로를 각각 확인하고, 알려진 출구 IP 및 플랫폼이 덮어쓴 헤더와 비교한다. `observedProcessIds`는 표본에서 관측한 프로세스 ID이며 정확한 동시 인스턴스 수가 아니다. 동시 실행 지표와 함께 판단한다.

## 사람 리뷰와 운영 확인

인증·권한 변경은 병합 전에 사람 리뷰를 받는다. 비로그인·일반 사용자 거부, 관리자 허용, 거부 시 저장소 미호출, no-store, 역할 해제 및 폐기 세션을 확인한다. 프로덕션 역할 변경이나 배포는 이 문서 작성만으로 실행되지 않는다.
