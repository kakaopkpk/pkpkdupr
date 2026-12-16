import { getErrorMessage } from "./saveError";

/** 세션 링크 자동 참여(`useSessionJoinOnOpen`) 토스트 문구와 오류 판정 */

/** 요청 함수가 던진 HTTP 오류(`RequestError`)의 상태 코드 */
const getErrorStatus = (err: unknown): number | null => {
  const status =
    typeof err === "object" && err !== null
      ? (err as { status?: unknown }).status
      : undefined;
  return typeof status === "number" ? status : null;
};

export const SESSION_JOINED_MESSAGE = "참여했어요";
export const SESSION_ALREADY_JOINED_MESSAGE = "이미 참여 중이에요";
export const SESSION_JOIN_FULL_MESSAGE = "정원이 찼어요";
export const SESSION_LEFT_MESSAGE = "참여를 취소했어요";
export const JOIN_FAILED_MESSAGE = "참여하지 못했어요.";
export const LEAVE_FAILED_MESSAGE = "참여를 취소하지 못했어요.";

/**
 * 세션 링크 자동 참여가 서버 오류로 끝났을 때 띄울 토스트 문구. null이면 아무것도 띄우지 않는다.
 * 정원 마감(409)은 "정원이 찼어요", 지난 세션(403)은 세션 상세만 보이고 알리지 않는다
 */
export const getJoinOnOpenErrorMessage = (err: unknown): string | null => {
  const status = getErrorStatus(err);
  if (status === 409) return SESSION_JOIN_FULL_MESSAGE;
  if (status === 403) return null;
  return getErrorMessage(err, JOIN_FAILED_MESSAGE);
};
