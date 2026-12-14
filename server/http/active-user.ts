import { getUserIdAndIssuedAt, type AuthRequest } from "./auth.ts";
import { isSessionRevoked } from "../services/session.service.ts";

/**
 * 백엔드가 td-session 서명·만료와 폐기를 함께 확인한다. Next는 이 함수를 호출하거나
 * 세션을 해독하지 않고 백엔드 권한 API를 사용한다. 관리자 경계는 failClosed를 지정한다.
 */
export async function getActiveUserId(
  request: AuthRequest,
  options: { failClosed?: boolean } = {},
  checkRevoked: typeof isSessionRevoked = isSessionRevoked,
): Promise<number | null> {
  const decoded = getUserIdAndIssuedAt(request);
  if (!decoded) return null;
  if (await checkRevoked(decoded.userId, decoded.issuedAt, options)) return null;
  return decoded.userId;
}
