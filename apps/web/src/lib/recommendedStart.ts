import type { MatchSessionDetailInfo } from "@/lib/matchSessions";
import type { MatchInfo } from "@/types/match";

type LastRecommendedStartInfo = NonNullable<
  MatchSessionDetailInfo["lastRecommendedStart"]
>;

/** 추천 매칭 시작 후 이 시간 안에 앱을 보고 있거나 들어온 참여자에게만 토스트를 띄운다 */
export const RECOMMENDED_START_TOAST_WINDOW_MS = 2 * 60_000;

const SHOWN_STORAGE_KEY = "pkpkdupr:recommended-start-toast-shown";

/** 서버는 시각을 초 단위로 저장해, 시작 응답의 경기 시각(ms)과 다시 읽은 값이 초 아래에서 다를 수 있다 */
const toSeconds = (value: string | Date) =>
  Math.floor(new Date(value).getTime() / 1000);

/**
 * 그 추천 매칭 시작으로 만든 이 세션의 진행 중 경기. 시작한 회원이 만들었고 시작 시각이 기록과 같은 경기다
 * (그 회원이 직접 시작한 다른 경기는 시각이 달라 빠진다)
 */
export const findRecommendedStartMatches = <
  T extends Pick<
    MatchInfo,
    "session" | "creatorPlayerId" | "matchStartsAt" | "status"
  >,
>(
  inProgressMatches: readonly T[],
  sessionId: string,
  start: Pick<LastRecommendedStartInfo, "playerId" | "startedAt">,
): T[] => {
  const startedAtSeconds = toSeconds(start.startedAt);
  return inProgressMatches.filter(
    (match) =>
      match.status === "created" &&
      match.session?.id === sessionId &&
      match.creatorPlayerId === start.playerId &&
      toSeconds(match.matchStartsAt) === startedAtSeconds,
  );
};

/** 이 기기에서 이미 띄운 추천 매칭 시작과 구분하는 값 */
export const getRecommendedStartKey = (
  sessionId: string,
  start: Pick<LastRecommendedStartInfo, "startedAt">,
) => `${sessionId}:${toSeconds(start.startedAt)}`;

/**
 * 세션 참여자에게 띄울 추천 매칭 시작 토스트. 띄우지 않으면 null이다.
 * 내가 그 세션 참여자이고, 시작한 사람이 내가 아니고, 시작 후 2분 안이고, 이 기기에서 아직 띄우지 않았고,
 * 그때 시작한 경기가 하나라도 진행 중으로 남아 있을 때만 띄운다(바로 지운 추천 경기는 알리지 않는다)
 */
export const getRecommendedStartToast = ({
  session,
  playerId,
  inProgressMatches,
  now,
  lastShownKey,
}: {
  session: Pick<
    MatchSessionDetailInfo,
    "id" | "participants" | "lastRecommendedStart"
  > | null;
  playerId: string | undefined;
  inProgressMatches: readonly Pick<
    MatchInfo,
    "session" | "creatorPlayerId" | "matchStartsAt" | "status"
  >[];
  now: Date;
  lastShownKey: string | null;
}): { key: string; message: string } | null => {
  const start = session?.lastRecommendedStart;
  if (!session || !start || !playerId || start.playerId === playerId) {
    return null;
  }
  if (!session.participants.some((member) => member.id === playerId)) {
    return null;
  }
  const elapsedMs = now.getTime() - new Date(start.startedAt).getTime();
  if (elapsedMs >= RECOMMENDED_START_TOAST_WINDOW_MS) return null;
  const key = getRecommendedStartKey(session.id, start);
  if (key === lastShownKey) return null;
  if (
    findRecommendedStartMatches(inProgressMatches, session.id, start)
      .length === 0
  ) {
    return null;
  }
  return { key, message: `${start.username}님이 추천 매칭을 시작했어요` };
};

/** 저장소를 쓸 수 없으면(사생활 보호 모드 등) 기억하지 않는다 */
export const readShownRecommendedStartKey = (): string | null => {
  try {
    return localStorage.getItem(SHOWN_STORAGE_KEY);
  } catch {
    return null;
  }
};

export const writeShownRecommendedStartKey = (key: string) => {
  try {
    localStorage.setItem(SHOWN_STORAGE_KEY, key);
  } catch {
    // 기억하지 못해도 토스트는 띄운다
  }
};

let isRecommendedMatchSheetOpen = false;

/** 추천 매칭 시트가 열려 있는지. 열려 있으면 시트가 남의 매칭 화면으로 바뀌므로 토스트를 띄우지 않는다 */
export const setRecommendedMatchSheetOpen = (isOpen: boolean) => {
  isRecommendedMatchSheetOpen = isOpen;
};

export const getIsRecommendedMatchSheetOpen = () => isRecommendedMatchSheetOpen;
