import {
  type AuthChangeEvent,
  isAuthRetryableFetchError,
} from "@supabase/supabase-js";

/**
 * 세션 없이 온 인증 이벤트를 어떻게 처리할지.
 * - signOut: 로그인 화면으로 보낸다(첫 방문·재시도할 수 없는 오류·로그아웃)
 * - retryRestore: 로딩을 유지하고 세션 복원을 다시 시도한다
 */
export type NullSessionAction = "signOut" | "retryRestore";

/**
 * 앱을 켤 때(`INITIAL_SESSION`) 세션이 null이면 `getSession()` 오류로 원인을 가른다.
 * 저장된 세션이 있는데 토큰 갱신이 네트워크 오류로 실패한 경우만 재시도할 수 있는 오류(`AuthRetryableFetchError`)이고,
 * supabase-js는 이때 저장된 세션을 지우지 않으므로 신호가 돌아오면 다시 로그인하지 않고 복원된다.
 */
export const decideNullSessionAction = (
  sessionError: unknown,
): NullSessionAction =>
  isAuthRetryableFetchError(sessionError) ? "retryRestore" : "signOut";

/**
 * 세션 null 이벤트에서 `getSession()` 오류를 확인해야 하는지.
 * 앱을 켤 때(`INITIAL_SESSION`)만 확인하고, `SIGNED_OUT` 등은 바로 로그인 화면이다.
 */
export const shouldCheckSessionError = (event: AuthChangeEvent): boolean =>
  event === "INITIAL_SESSION";
