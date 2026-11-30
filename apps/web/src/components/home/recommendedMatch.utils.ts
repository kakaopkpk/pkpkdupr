import {
  MATCHMAKING_PLAYERS_PER_COURT,
  type RecommendedMatchPlayerStats,
} from "@pkpkdupr/shared/matchmaking";
import type { SpecialMatch } from "@pkpkdupr/shared/specialMatch";
import type { AvatarPlayer } from "@/components/ui/PlayerAvatar";
import type { MatchInfo } from "@/types/match";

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

/** 시트를 연 뒤 이 세션에 새로 생긴 진행 중 경기. knownMatchIds는 시트를 열 때 있던 경기 id다 */
export const findNewSessionMatches = <T extends Pick<MatchInfo, "id" | "session">>(
  inProgressMatches: readonly T[],
  sessionId: string,
  knownMatchIds: ReadonlySet<string>,
): T[] =>
  inProgressMatches.filter(
    (match) => match.session?.id === sessionId && !knownMatchIds.has(match.id),
  );

/** 연출 시점(ms). index.css의 pk-match-* 애니메이션 지연과 같아야 한다 */
const REVEAL_FIRST_FLIP_MS = 1000;
const REVEAL_FLIP_STEP_MS = 300;
const REVEAL_VS_AFTER_LAST_FLIP_MS = 150;
const REVEAL_RESULT_AFTER_VS_MS = 150;

/**
 * 결과가 보인 뒤에도 판의 연출 클래스를 남겨 두는 시간. 결과와 함께 시작하는 마지막 판의 VS 원(450ms)이 끝까지 튀어나오게 한다
 */
export const REVEAL_SETTLE_MS = 500;

/**
 * 연출이 끝나 결과(제목·쉬는 사람·닫기)를 보일 때까지의 시간. 선수는 코트 순서대로 한 명씩 같은 간격으로 뒤집히고,
 * 마지막 코트의 VS 원이 튀어나오기 시작할 때 결과를 보인다(코트 1개면 2.2초)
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
