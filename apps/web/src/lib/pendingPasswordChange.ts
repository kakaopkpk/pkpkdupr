/**
 * 강제 비밀번호 변경에서 updateUser까지 성공했고 POST /api/me/password-changed가 아직 끝나지 않은 사용자(Supabase user id).
 * 새로고침·앱 종료·로그아웃 뒤에도 같은 사용자가 같은 비밀번호로 다시 제출하면 same_password를 성공으로 보려고 남긴다.
 * 로그아웃에서는 지우지 않고 password-changed가 성공하면 지운다
 */
export const PENDING_PASSWORD_CHANGE_STORAGE_KEY =
  "pkpkdupr:pending-password-change-user";

// 저장소에 쓰지 못하는 환경(사생활 보호 모드 등)에서도 이 실행 동안은 기억한다
let memoryUserId: string | null = null;

const readUserId = (): string | null => {
  try {
    return (
      localStorage.getItem(PENDING_PASSWORD_CHANGE_STORAGE_KEY) ?? memoryUserId
    );
  } catch {
    return memoryUserId;
  }
};

/** userId가 비밀번호를 바꾸고 완료 알림만 남은 사용자인지 */
export const isPasswordChangePending = (userId: string | null): boolean =>
  userId !== null && readUserId() === userId;

export const markPasswordChangePending = (userId: string | null): void => {
  if (userId === null) return;
  memoryUserId = userId;
  try {
    localStorage.setItem(PENDING_PASSWORD_CHANGE_STORAGE_KEY, userId);
  } catch {
    // 메모리 값으로 이 실행 동안만 기억한다
  }
};

/** password-changed가 성공하면 부른다. 다른 사용자의 표시는 그대로 둔다 */
export const clearPasswordChangePending = (userId: string | null): void => {
  if (userId === null || readUserId() !== userId) return;
  memoryUserId = null;
  try {
    localStorage.removeItem(PENDING_PASSWORD_CHANGE_STORAGE_KEY);
  } catch {
    // 지우지 못해도 같은 사용자만 쓰므로 그대로 둔다
  }
};
