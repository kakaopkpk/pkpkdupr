import {
  isMatchInProgress,
  isMatchScoreBelowWinMinimum,
  MATCH_WIN_MIN_SCORE,
  type Match,
  type MatchScore,
} from "@pkpkdupr/shared/match";
import { isInProgressMatchExpired } from "@pkpkdupr/shared/session";

/** 자리 [A, B, C, D]. A·B가 왼쪽 팀, C·D가 오른쪽 팀이다. 값은 플레이어 id */
export type RecordSlots = [
  string | null,
  string | null,
  string | null,
  string | null,
];

export const EMPTY_SLOTS: RecordSlots = [null, null, null, null];

export const slotsFromTeams = (
  teams: readonly [readonly string[], readonly string[]],
): RecordSlots => [
  teams[0][0] ?? null,
  teams[0][1] ?? null,
  teams[1][0] ?? null,
  teams[1][1] ?? null,
];

export const getSlotPlayerIds = (slots: RecordSlots) =>
  slots.filter((id): id is string => id !== null);

/**
 * 목록에서 고른 플레이어가 들어갈 자리. 사용자가 고른 빈자리(preferredIndex)가 있으면 그 자리,
 * 없으면 왼쪽부터 첫 빈자리다. 빈자리가 없으면 null
 */
export const getNextSlotIndex = (
  slots: RecordSlots,
  preferredIndex: number | null = null,
): number | null => {
  if (preferredIndex !== null && slots[preferredIndex] === null) {
    return preferredIndex;
  }
  const index = slots.indexOf(null);
  return index === -1 ? null : index;
};

export const addSlotPlayer = (
  slots: RecordSlots,
  playerId: string,
  preferredIndex: number | null = null,
): RecordSlots => {
  if (slots.includes(playerId)) return slots;

  const index = getNextSlotIndex(slots, preferredIndex);
  if (index === null) return slots;

  const next = [...slots] as RecordSlots;
  next[index] = playerId;
  return next;
};

/** 그 플레이어 자리만 비운다. 다른 플레이어는 움직이지 않는다 */
export const removeSlotPlayer = (
  slots: RecordSlots,
  playerId: string,
): RecordSlots =>
  slots.map((id) => (id === playerId ? null : id)) as RecordSlots;

/** 두 자리를 맞바꾼다. 한쪽이 빈자리면 그 자리로 옮기는 것과 같다 */
export const swapSlots = (
  slots: RecordSlots,
  fromIndex: number,
  toIndex: number,
): RecordSlots => {
  if (fromIndex === toIndex) return slots;

  const next = [...slots] as RecordSlots;
  next[fromIndex] = slots[toIndex];
  next[toIndex] = slots[fromIndex];
  return next;
};

/** 단식(1:1)이나 복식(2:2)이면 두 팀 id, 아니면 null */
export const getSlotTeams = (
  slots: RecordSlots,
): [string[], string[]] | null => {
  const teamA = [slots[0], slots[1]].filter(
    (id): id is string => id !== null,
  );
  const teamB = [slots[2], slots[3]].filter(
    (id): id is string => id !== null,
  );

  return teamA.length === teamB.length && teamA.length > 0
    ? [teamA, teamB]
    : null;
};

export interface ScoreDraft {
  scoreA: number | null;
  scoreB: number | null;
}

export const EMPTY_SCORE: ScoreDraft = { scoreA: null, scoreB: null };

export const isScoreTie = (score: ScoreDraft) =>
  score.scoreA !== null && score.scoreA === score.scoreB;

export const toDecidedScore = (score: ScoreDraft): MatchScore | null =>
  score.scoreA !== null && score.scoreB !== null && score.scoreA !== score.scoreB
    ? { scoreA: score.scoreA, scoreB: score.scoreB }
    : null;

/**
 * 저장할 수 없는 점수면 하단 버튼 위에 보일 안내 문구. 저장할 수 있거나 아직 다 고르지 않았으면 null.
 * 이긴 팀 11점 미만은 서버도 거절한다(isMatchScoreBelowWinMinimum).
 */
export const getScoreBlockMessage = (score: ScoreDraft): string | null => {
  if (isScoreTie(score)) return "같은 점수는 저장할 수 없어요";
  const decidedScore = toDecidedScore(score);
  return decidedScore && isMatchScoreBelowWinMinimum(decidedScore)
    ? `이긴 팀은 ${MATCH_WIN_MIN_SCORE}점 이상이어야 해요`
    : null;
};

export interface PickListPlayer {
  id: string;
  username: string;
  status: string;
  lastPlayedAt: string | null;
}

const getLastPlayedAtMs = (lastPlayedAt: string | null) => {
  const value = lastPlayedAt ? new Date(lastPlayedAt).getTime() : Number.NaN;
  return Number.isNaN(value) ? Number.NEGATIVE_INFINITY : value;
};

/** 오름차순 비교. 양쪽이 같은 무한대여도 NaN 대신 0을 돌려준다 */
const compareNumbers = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 플레이어 선택 목록. 활성 회원을 아이디 부분 일치로 거른 뒤
 * 나 → 세션 참여자(경기 중 아님) → 경기 중인 사람 → 나머지(최근 경기 순) 한 목록으로 세운다.
 */
export const buildPickList = <T extends PickListPlayer>(
  players: readonly T[],
  {
    query,
    participantIds,
    busyIds,
    currentPlayerId = null,
  }: {
    query: string;
    /** 진행 중 세션 참여자 id(세션 순서). 세션이 없으면 빈 배열 */
    participantIds: readonly string[];
    busyIds: ReadonlySet<string>;
    /** 나. 경기 중이어도 맨 위에 둔다 */
    currentPlayerId?: string | null;
  },
): T[] => {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const participantOrder = new Map(
    participantIds.map((id, index) => [id, index]),
  );
  const getGroup = (player: T) => {
    if (player.id === currentPlayerId) return -1;
    if (busyIds.has(player.id)) return 1;
    return participantOrder.has(player.id) ? 0 : 2;
  };

  return players
    .filter(
      (player) =>
        player.status === "active" &&
        (!normalizedQuery ||
          player.username.toLocaleLowerCase().includes(normalizedQuery)),
    )
    .sort(
      (a, b) =>
        compareNumbers(getGroup(a), getGroup(b)) ||
        compareNumbers(
          participantOrder.get(a.id) ?? Number.POSITIVE_INFINITY,
          participantOrder.get(b.id) ?? Number.POSITIVE_INFINITY,
        ) ||
        compareNumbers(
          getLastPlayedAtMs(b.lastPlayedAt),
          getLastPlayedAtMs(a.lastPlayedAt),
        ) ||
        a.username.localeCompare(b.username),
    );
};

export const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * 점수 입력 시트가 불러온 경기가 시작 2시간을 넘겨 사라졌을(삭제 대상인) 진행 중 경기면 true.
 * 서버 정리가 행을 먼저 지우면 PUT 404만으로는 이유를 알 수 없어, 시트가 가진 경기로 판정한다.
 * 라운드 있는 대진 경기는 지우지 않고 예정으로 되돌리므로 해당하지 않는다.
 */
export const isExpiredInProgressEditMatch = (
  match: Pick<Match, "status" | "round" | "scores"> & {
    matchStartsAt: string;
  },
  now: Date,
): boolean =>
  isMatchInProgress(match) &&
  match.round == null &&
  (match.scores?.length ?? 0) === 0 &&
  isInProgressMatchExpired(new Date(match.matchStartsAt), now);
