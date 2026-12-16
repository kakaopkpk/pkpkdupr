import { getAppUrl } from "@/lib/appUrl";

/**
 * 세션 링크 경로(라우터 기준). 로그인 회원 전용이라 공개 화면이 없고, 로그인·비밀번호 변경을 거쳐도 주소가 남아 이어서 연다.
 * App.tsx 라우트·vite.config.ts 서비스워커 허용 목록과 같아야 한다
 */
export const SESSION_LINK_PATH = "/sessions/:sessionId";
const SESSION_LINK_PREFIX = SESSION_LINK_PATH.slice(0, SESSION_LINK_PATH.indexOf(":"));

/** 셸(BottomNav)이 location.state로 받아 세션 상세를 여는 표시. 로그인한 회원이 세션 링크로 들어온 경우다 */
export const toOpenSessionState = (sessionId: string) => ({ openSessionId: sessionId });

export const getOpenSessionIdFromState = (state: unknown): string | null => {
  if (typeof state !== "object" || state === null) return null;
  const sessionId = (state as { openSessionId?: unknown }).openSessionId;
  return typeof sessionId === "string" && sessionId.length > 0 ? sessionId : null;
};

/** 복사할 세션 링크. 배포 base를 붙인 절대 주소다 */
export const getSessionLinkUrl = (
  sessionId: string,
  origin?: string,
  baseUrl?: string,
): string => getAppUrl(`${SESSION_LINK_PREFIX}${encodeURIComponent(sessionId)}`, origin, baseUrl);

/** 세션 상세 머리 링크 아이콘의 이름과 복사 토스트. 끝나기 전 세션은 초대 링크다 */
export const getSessionLinkCopyText = (isEnded: boolean) =>
  isEnded
    ? { label: "세션 링크 복사", copiedMessage: "링크를 복사했어요" }
    : { label: "초대 링크 복사", copiedMessage: "초대 링크를 복사했어요" };
