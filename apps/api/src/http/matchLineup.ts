import type express from "express";
import {
  getMatchTopLevelType,
  hasGuestPlayer,
  matchTypeLabels,
  resolveMatchRatingExcluded,
  type ManagedMatchSession,
  type Match,
  type MatchType,
  type Team,
} from "@pkpkdupr/shared/match";
import {
  isRegularSessionTime,
  isSessionOnToday,
  toKstDateKey,
} from "@pkpkdupr/shared/session";
import {
  computeCurrentWinStreaks,
  WIN_STREAK_MIN,
} from "@pkpkdupr/shared/streak";
import {
  judgeSpecialMatch,
  selectRevengeHistory,
  type RevengeHistoryScope,
  type SpecialMatch,
} from "@pkpkdupr/shared/specialMatch";
import type { Player } from "@pkpkdupr/shared/player";
import { MatchRepositoryError } from "../repositories/MatchRepository";
import { buildSpecialMatchCandidatePlayers } from "../services/SpecialMatchService";
import {
  authService,
  loadRankingContext,
  matchRepository,
} from "../appContext";
import {
  buildMatchTeamsFromRequests,
  inferMatchTypeFromTeams,
  normalizeRequestedTeamPlayerIds,
  validateCreateMatchTeams,
  type MatchTeamRequest,
} from "./matchTeams";

/** 경기 기록·수정 요청 검증 실패. status로 400·403을 구분한다. */
export class MatchRecordRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MatchRecordRequestError";
  }
}

/**
 * 경기 기록·시작 요청의 팀 구성을 검증한다. 요청자는 active여야 하고 팀에 없어도 된다.
 * 선수는 active 회원(게스트 포함)이거나 keptPlayers여야 하며, type을 생략하면 팀 구성으로 추론한다.
 */
export const prepareMatchLineup = async (
  type: MatchType | undefined,
  requestedTeams: [MatchTeamRequest, MatchTeamRequest],
  requesterPlayerId: string,
  keptPlayers: Player[] = [],
) => {
  const requester = await authService.getPlayerById(requesterPlayerId);
  if (!requester || requester.status !== "active") {
    throw new MatchRecordRequestError("경기를 기록할 수 없는 계정입니다.", 403);
  }

  const publicPlayers = await authService.getPublicPlayers();
  const playersById = new Map<string, Player>(
    [...keptPlayers, requester, ...publicPlayers].map((player) => [
      player.id,
      player,
    ]),
  );
  normalizeRequestedTeamPlayerIds(requestedTeams);
  const matchTeams = buildMatchTeamsFromRequests(requestedTeams, playersById);
  const resolvedMatchType =
    type ??
    inferMatchTypeFromTeams([matchTeams[0].players, matchTeams[1].players]);
  if (
    !validateCreateMatchTeams(resolvedMatchType, [
      matchTeams[0].players,
      matchTeams[1].players,
    ])
  ) {
    throw new MatchRecordRequestError(
      `${matchTypeLabels[resolvedMatchType]}에 맞는 유효한 팀 구성이 필요합니다.`,
      400,
    );
  }

  return { type: resolvedMatchType, teams: matchTeams };
};

/**
 * 새 경기의 세션을 정한다.
 * 회원 세션 id면 경기 시작일(KST)과 같은 날 세션일 때만 쓰고, 그 외에는 정기 시간대 규칙을 따른다.
 * 정기 세션 id를 넘겨도 시작 시각이 정기 시간대가 아니면 세션 없이 저장한다.
 */
export const resolveSessionForNewMatch = async (
  requestedSessionId: string | undefined,
  matchStartsAt: Date,
): Promise<ManagedMatchSession | undefined> => {
  if (requestedSessionId) {
    const requested = await matchRepository.findSessionById(requestedSessionId);
    if (!requested) {
      throw new MatchRecordRequestError("세션을 찾을 수 없습니다.", 404);
    }
    if (requested.kind !== "regular") {
      if (!isSessionOnToday(requested, matchStartsAt)) {
        throw new MatchRecordRequestError(
          "오늘 세션에서만 경기를 기록할 수 있습니다.",
          403,
        );
      }
      return requested;
    }
  }

  if (!isRegularSessionTime(matchStartsAt)) {
    return undefined;
  }
  const regular = await matchRepository.findOrCreateRegularSession(
    toKstDateKey(matchStartsAt),
  );
  // 회원이 완료한 정기 세션에는 그 뒤 경기를 붙이지 않고 세션 없이 저장한다
  return regular && isSessionOnToday(regular, matchStartsAt)
    ? regular
    : undefined;
};

export type PreparedMatchLineup = Awaited<ReturnType<typeof prepareMatchLineup>>;

/** 요청 rated 값. 생략·null은 false, boolean이 아니면 MatchRecordRequestError(400) */
export const parseRatedFlag = (value: unknown): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean") {
    throw new MatchRecordRequestError("rated는 true나 false여야 합니다.", 400);
  }
  return value;
};

/**
 * 새로 기록·시작하는 경기의 ratingExcluded(resolveMatchRatingExcluded). 경기가 실제로 묶일 세션을 정한 뒤 부른다.
 * startsAt은 시작 시각이고, 직접 기록은 기록 시각이다
 */
export const resolveNewMatchRatingExcluded = (
  lineup: Pick<PreparedMatchLineup, "teams">,
  session: Pick<ManagedMatchSession, "kind"> | undefined,
  startsAt: Date,
  rated: boolean,
): boolean =>
  resolveMatchRatingExcluded({
    hasGuest: hasGuestPlayer(lineup.teams),
    sessionKind: session?.kind ?? null,
    startsAt,
    rated,
  });

export interface InProgressMatchStart {
  requesterPlayerId: string;
  lineup: PreparedMatchLineup;
  session: ManagedMatchSession | undefined;
  location: string;
  courtName?: string;
  /** 시작 때 판정한 특수 매치. 생략하면 null */
  specialMatch?: SpecialMatch | null;
  /** 시작 때 정한 평점 미반영 여부(resolveNewMatchRatingExcluded). 첫 점수 때 고정 규칙을 다시 적용한다 */
  ratingExcluded: boolean;
  now: Date;
}

/** 점수 없는 진행 중 경기의 저장 입력 */
export const toInProgressMatchInput = ({
  requesterPlayerId,
  lineup,
  session,
  location,
  courtName,
  specialMatch = null,
  ratingExcluded,
  now,
}: InProgressMatchStart) => ({
  type: lineup.type,
  teams: lineup.teams,
  scores: [],
  session: session
    ? {
        id: session.id,
        name: session.name,
        date: session.date,
        location: session.location,
      }
    : undefined,
  source: "player_created" as const,
  creatorPlayerId: requesterPlayerId,
  status: "created" as const,
  resultSubmittedByPlayerId: null,
  resultSubmittedAt: null,
  location,
  courtName,
  matchStartsAt: now,
  completedAt: null,
  ratingExcluded,
  specialMatch,
});

/**
 * 점수 없는 진행 중 경기를 만든다. 세션이 있으면 선수를 참여자로 넣는다.
 * 선수 중 누구든 이미 진행 중 경기에 있으면 아무것도 만들지 않고 409로 막는다.
 */
export const startInProgressMatch = async (
  start: InProgressMatchStart,
): Promise<Match> => {
  const result = await matchRepository.createInProgress(
    toInProgressMatchInput(start),
    start.now,
  );
  if ("conflictPlayerId" in result) {
    throw toPlayerBusyError(start.lineup, result.conflictPlayerId);
  }
  return result.match;
};

export const toPlayerBusyError = (
  lineup: Pick<PreparedMatchLineup, "teams">,
  busyPlayerId: string,
): MatchRecordRequestError => {
  const busyPlayer = lineup.teams
    .flatMap((team) => team.players)
    .find((player) => player.id === busyPlayerId);
  return new MatchRecordRequestError(
    `${busyPlayer?.username ?? busyPlayerId}님이 다른 경기 중이에요`,
    409,
  );
};

export const toRevengeHistoryScope = (
  session: Pick<ManagedMatchSession, "id"> | undefined,
  now: Date,
): RevengeHistoryScope =>
  session
    ? { kind: "session", sessionId: session.id }
    : { kind: "day", dateKey: toKstDateKey(now) };

/**
 * 회원이 기록·시작하는 경기의 특수 매치(judgeSpecialMatch). 지금 그 경기 종류 랭킹·연승과 리벤지 범위의 완료 경기로 판정한다.
 * ratingExcluded는 그 경기의 평점 미반영 여부(resolveNewMatchRatingExcluded)이고, true면 라이벌전·도전 매치가 아니다.
 * 판정하지 못하면 null이다(기록·시작 요청은 실패시키지 않는다).
 */
export const judgeSpecialMatchForLineup = async (
  lineup: Pick<PreparedMatchLineup, "type" | "teams">,
  scope: RevengeHistoryScope,
  ratingExcluded: boolean,
): Promise<SpecialMatch | null> => {
  try {
    const context = await loadRankingContext();
    const candidates = buildSpecialMatchCandidatePlayers(
      context,
      getMatchTopLevelType(lineup.type),
      lineup.teams.flatMap((team) => team.players),
    );
    // 빠진 선수가 있으면 줄어든 팀으로 판정하지 않고 판정 실패(null)로 둔다
    const toCandidates = (team: Team) =>
      team.players.map((player) => {
        const candidate = candidates.get(player.id);
        if (!candidate) {
          throw new Error(`특수 매치 판정 후보 없음: ${player.id}`);
        }
        return candidate;
      });
    const history = selectRevengeHistory(context.matches, scope);
    return judgeSpecialMatch(
      [toCandidates(lineup.teams[0]), toCandidates(lineup.teams[1])],
      history,
      { ratingExcluded },
    );
  } catch (error) {
    console.error("[MATCH] 특수 매치 판정 실패", error);
    return null;
  }
};

export const getTeamPlayerIds = (teams: Team[]) =>
  teams.flatMap((team) => team.players.map((player) => player.id));

/** 검증·저장소 오류는 지정된 상태로, 그 밖의 검증 예외는 400으로 응답한다. */
export const sendMatchRecordFailure = (res: express.Response, error: unknown) => {
  const status =
    error instanceof MatchRecordRequestError ||
    error instanceof MatchRepositoryError
      ? error.status
      : 400;
  res.status(status).json({ error: (error as Error).message });
};

/**
 * players 중 지금 연승이 WIN_STREAK_MIN 이상인 정회원의 선수 id → 연승 수(랭킹 winStreak과 같은 규칙).
 * 연승은 완료 경기만으로 센다. 부가 정보라 완료 경기를 못 읽으면 logTag로 남기고 빈 객체를 돌려주며, players가 없으면 읽지 않는다
 */
export const loadPlayerWinStreaks = async (
  players: readonly { id: string; isGuest?: boolean }[],
  logTag: string,
): Promise<Record<string, number>> => {
  const winStreaks: Record<string, number> = {};
  if (players.length === 0) return winStreaks;
  const completedMatches = await matchRepository
    .findCompletedMatchOutcomes()
    .catch((err) => {
      console.error(`[${logTag}] 완료 경기 조회 실패`, err);
      return null;
    });
  if (!completedMatches) return winStreaks;
  const streaks = computeCurrentWinStreaks(completedMatches);
  for (const player of players) {
    const streak = streaks.get(player.id) ?? 0;
    if (!player.isGuest && streak >= WIN_STREAK_MIN) {
      winStreaks[player.id] = streak;
    }
  }
  return winStreaks;
};
