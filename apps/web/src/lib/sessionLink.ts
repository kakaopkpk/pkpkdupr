/**
 * 세션 링크 경로(라우터 기준). 로그인 회원 전용이라 공개 화면이 없고, 로그인·비밀번호 변경을 거쳐도 주소가 남아 이어서 연다.
 * App.tsx 라우트·vite.config.ts 서비스워커 허용 목록과 같아야 한다.
 * 카카오톡 초대 카드의 "참여하기"는 `?join=1`을 붙여 열고, 세션 상세가 열리면서 참여한다
 */
export const SESSION_LINK_PATH = "/sessions/:sessionId";

/** 세션 링크 쿼리의 참여 표시. 카카오톡 초대 템플릿(140046) 버튼 링크와 같아야 한다 */
const SESSION_JOIN_PARAM = "join";

/** 세션 링크 쿼리(`location.search`)가 참여 표시(`join=1`)를 담았는지 */
export const isSessionJoinSearch = (search: string): boolean =>
  new URLSearchParams(search).get(SESSION_JOIN_PARAM) === "1";

export interface OpenSessionRequest {
  sessionId: string;
  /** true면 세션 상세를 열면서 로그인 회원 본인을 참여시킨다 */
  join: boolean;
}

/** 셸(BottomNav)이 location.state로 받아 세션 상세를 여는 표시. 로그인한 회원이 세션 링크로 들어온 경우다 */
export const toOpenSessionState = (sessionId: string, join = false) => ({
  openSessionId: sessionId,
  ...(join ? { joinSession: true } : {}),
});

export const getOpenSessionFromState = (state: unknown): OpenSessionRequest | null => {
  if (typeof state !== "object" || state === null) return null;
  const { openSessionId, joinSession } = state as {
    openSessionId?: unknown;
    joinSession?: unknown;
  };
  return typeof openSessionId === "string" && openSessionId.length > 0
    ? { sessionId: openSessionId, join: joinSession === true }
    : null;
};
