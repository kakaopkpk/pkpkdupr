import {
  MATCHMAKING_DEFAULT_COURTS,
  MATCHMAKING_PLAYERS_PER_COURT,
  type RecommendedMatchPlayerStats,
} from "@pkpkdupr/shared/matchmaking";
import type { SpecialMatch } from "@pkpkdupr/shared/specialMatch";
import type { AvatarPlayer } from "@/components/ui/PlayerAvatar";
import type { MatchInfo } from "@/types/match";

/**
 * 추천으로 채울 수 있는 빈 코트 수. 기본 코트 수에서 이 세션의 진행 중 경기 수를 뺀 값이고 0보다 작지 않다.
 * 다른 세션·세션 없는 진행 중 경기는 세지 않는다(서버의 추천 매칭 시작과 같은 계산)
 */
export const getFreeCourtCount = (
  sessionId: string | null,
  inProgressMatches: readonly Pick<MatchInfo, "session">[],
): number => {
  if (!sessionId) return 0;
  const sessionMatchCount = inProgressMatches.filter(
    (match) => match.session?.id === sessionId,
  ).length;
  return Math.max(0, MATCHMAKING_DEFAULT_COURTS - sessionMatchCount);
};

/** 홈 추천 매칭 자리의 상태. 누를 수 없을 때는 꺼진 버튼 대신 이유 한 줄을 보인다 */
export type RecommendationAvailability =
  | "available"
  | "courts_full"
  | "too_few_waiting";

/** 코트가 모두 차 있으면 대기 인원과 상관없이 courts_full이다 */
export const getRecommendationAvailability = (
  waitingCount: number,
  freeCourtCount: number,
): RecommendationAvailability => {
  if (freeCourtCount <= 0) return "courts_full";
  return waitingCount < MATCHMAKING_PLAYERS_PER_COURT
    ? "too_few_waiting"
    : "available";
};

/** 결과 판의 선수. 순위·연승을 모르면 null·0이다 */
export interface BoardPlayer extends AvatarPlayer {
  /** 복식 평점. 게스트·NR이면 null */
  doublesRating: number | null;
  doublesRank: number | null;
  winStreak: number;
}

/** 결과 판 하나(시작한 경기 하나) */
export interface BoardCourt {
  matchId: string;
  teams: readonly [readonly BoardPlayer[], readonly BoardPlayer[]];
  specialMatch: SpecialMatch | null;
}

/**
 * 진행 중 경기를 결과 판 모양으로 바꾼다. 순위·연승은 playerStats(내가 시작한 응답)에서 읽고,
 * 없으면(남이 시작한 경기) 순위는 모르고 연승은 진행 중 경기 연승(winStreaks)으로 채운다
 */
export const toBoardCourt = (
  match: Pick<MatchInfo, "id" | "teams" | "specialMatch">,
  playerStats: Readonly<Record<string, RecommendedMatchPlayerStats>> | null,
  winStreaks: ReadonlyMap<string, number>,
): BoardCourt => {
  const toPlayers = (teamIndex: 0 | 1): BoardPlayer[] =>
    match.teams[teamIndex].players.map((player) => ({
      id: player.id,
      username: player.username,
      avatarUrl: player.avatarUrl,
      doublesRating: player.isGuest
        ? null
        : (player.duprRating?.doubles ?? null),
      doublesRank: playerStats?.[player.id]?.doublesRank ?? null,
      winStreak:
        playerStats?.[player.id]?.winStreak ?? winStreaks.get(player.id) ?? 0,
    }));
  return {
    matchId: match.id,
    teams: [toPlayers(0), toPlayers(1)],
    specialMatch: match.specialMatch ?? null,
  };
};

/** 내가 든 코트를 맨 위로 올린다. 나머지 순서는 그대로다 */
export const orderMyCourtFirst = (
  courts: readonly BoardCourt[],
  playerId: string | undefined,
): BoardCourt[] => {
  const isMine = (court: BoardCourt) =>
    court.teams.some((team) => team.some((player) => player.id === playerId));
  return [...courts.filter(isMine), ...courts.filter((court) => !isMine(court))];
};

type SessionMatch = Pick<MatchInfo, "id" | "session" | "creatorPlayerId">;

/**
 * 시트를 연 뒤 이 세션에 새로 생긴 남의 진행 중 경기. knownMatchIds는 시트를 열 때 있던 경기 id다.
 * 내가 만든 경기는 내 요청의 결과로 보이므로 뺀다
 */
export const findOthersNewSessionMatches = <T extends SessionMatch>(
  inProgressMatches: readonly T[],
  sessionId: string,
  knownMatchIds: ReadonlySet<string>,
  playerId: string | undefined,
): T[] =>
  inProgressMatches.filter(
    (match) =>
      match.session?.id === sessionId &&
      !knownMatchIds.has(match.id) &&
      match.creatorPlayerId !== playerId,
  );

/** 진행 중 경기에 든 선수 id */
export const getBusyPlayerIds = (
  inProgressMatches: readonly Pick<MatchInfo, "teams">[],
): Set<string> =>
  new Set(
    inProgressMatches.flatMap((match) =>
      match.teams.flatMap((team) => team.players.map((player) => player.id)),
    ),
  );

/** 연출 시점(ms). index.css의 pk-match-* 애니메이션 지연과 같아야 한다 */
const REVEAL_FIRST_FLIP_MS = 1000;
const REVEAL_FLIP_STEP_MS = 300;
const REVEAL_VS_AFTER_LAST_FLIP_MS = 150;
const REVEAL_RESULT_AFTER_VS_MS = 150;

/**
 * 연출이 끝나 결과(제목·쉬는 사람·닫기)를 보일 때까지의 시간. 선수는 코트 순서대로 한 명씩 같은 간격으로 뒤집히고,
 * 마지막 코트의 VS가 나온 직후 끝난다(코트 1개면 2.2초)
 */
export const getRevealDurationMs = (courts: readonly BoardCourt[]): number => {
  const playerCount = courts.reduce(
    (sum, court) => sum + court.teams[0].length + court.teams[1].length,
    0,
  );
  return (
    REVEAL_FIRST_FLIP_MS +
    Math.max(0, playerCount - 1) * REVEAL_FLIP_STEP_MS +
    REVEAL_VS_AFTER_LAST_FLIP_MS +
    REVEAL_RESULT_AFTER_VS_MS
  );
};
