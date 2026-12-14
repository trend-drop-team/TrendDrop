const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/**
 * 수집은 1시간, 랭크는 2시간 주기로 돌고 서버 데이터 캐시도 60초다.
 * 그보다 짧게 잡으면 서버가 같은 값을 돌려줄 요청만 늘어난다.
 */
export const TRENDS_STALE_TIME = MINUTE;
export const HISTORY_STALE_TIME = 5 * MINUTE;
export const CATEGORIES_STALE_TIME = 5 * MINUTE;

/**
 * 로그인 상태는 다른 탭·세션 만료로 바뀔 수 있어 오래 믿지 않는다.
 * 대신 pathname 변경마다 부르던 걸 막기 위해 짧은 신선도를 두고, 탭 포커스 때 재검증한다.
 */
export const AUTH_STALE_TIME = 30 * SECOND;

/** 화면을 떠난 뒤에도 A→B→A 같은 되돌아가기에 쓸 만큼만 들고 있는다. */
export const DEFAULT_GC_TIME = 10 * MINUTE;
