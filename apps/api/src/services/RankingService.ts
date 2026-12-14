import {
  ACHIEVEMENTS,
  compareEarnedAchievements,
  computeAchievements,
  getAchievementPoints,
  isEarnedByCountedMatch,
  sumEarnedAchievementPoints,
  toEarnedAchievements,
  type AchievementMatch,
  type EarnedAchievement,
  type EndedSessions,
  type PlacedSession,
  type PraisedSession,
} from "@pkpkdupr/shared/achievements";
import {
  findPraiseReachedSessions,
  type SessionPraiseRecord,
} from "@pkpkdupr/shared/sessionPraise";
import { isEntityId } from "@pkpkdupr/shared/entityId";
import type { SpecialMatchOutcome } from "@pkpkdupr/shared/specialMatch";
import {
  getMatchTopLevelType,
  getWinningTeamIndex,
  type MatchScore,
  type MatchTopLevelType,
  type MatchType,
} from "@pkpkdupr/shared/match";
import {
  DUPR_DEFAULT_RATING,
  roundDuprRating,
  type Player,
  type PlayerRatingChangeLog,
} from "@pkpkdupr/shared/player";
import type {
  AchievementRankingEntry,
  AchievementRankingResponse,
  MatchSessionHistoryItem,
  MatchSessionReport,
  RankingEntry,
  RankingEntryPlayer,
  RankingPlayer,
  RankingResponse,
  RecordSessionItem,
  SessionPlayerReport,
  UnratedRankingEntry,
} from "@pkpkdupr/shared/ranking";
import {
  getEmptySessionExpiresAt,
  getSessionEndsAt,
  toKstDateKey,
  type MatchSessionKind,
} from "@pkpkdupr/shared/session";
import {
  rankTournamentRatingRise,
  type TournamentPlacementMethod,
  type TournamentRatingRiseCandidate,
  type TournamentRatingRiseEntry,
} from "@pkpkdupr/shared/tournament";
import { computeCurrentWinStreaks } from "@pkpkdupr/shared/streak";

/**
 * 랭킹·세션 리포트 계산. 순위 스냅샷을 저장하지 않고 평점 변경 로그로
 * 조회 시점에 시점 평점·순위를 다시 계산한다. 모든 함수는 DB 없이 동작한다.
 */

export const SESSION_HISTORY_DEFAULT_LIMIT = 20;
export const SESSION_HISTORY_MAX_LIMIT = 100;

/** 완료 경기 요약. 진행 중·취소 경기는 넣지 않는다 */
export interface RankingMatch {
  id: string;
  type: MatchType;
  sessionId: string | null;
  matchStartsAt: Date;
  completedAt: Date;
  teamPlayerIds: [string[], string[]];
  scores: MatchScore[];
  /**
   * 게스트가 낀 경기. 평점에 묶인 순위 변동 기준 세션·평점 업적 복식 경기 수·도전자에서만 빼고,
   * 랭킹 경기 수·연승·세션 지배자·업적에는 센다
   */
  ratingExcluded?: boolean;
  /** 정기 세션 경기인지(개근상 업적) */
  regularSession?: boolean;
  /** 대회 세션 경기인지(출사표 업적) */
  tournamentSession?: boolean;
  /** 특수 매치 결과(세션 칭찬 복수자). 특수 매치가 아니거나 결과가 없으면 null */
  specialMatchOutcome?: SpecialMatchOutcome | null;
}

export interface RankingSession {
  id: string;
  name: string;
  kind: MatchSessionKind;
  date: Date;
  /**
   * 시작·종료 시각("HH:MM", KST). 정기 세션은 18:00~21:00, 시각 없는 회원 세션은 null.
   * 종료 ≤ 시작이면 자정을 넘겨 만료가 다음 날 종료 시각으로 늦춰진다
   */
  startTime: string | null;
  endTime: string | null;
  /** 회원이 세션을 완료한 시각. 있으면 그 시각에 만료된다(세션 지배자·무패 세션 확정) */
  completedAt?: Date | null;
  location: string;
  participantIds: string[];
  /** 이 세션에 보낸 칭찬(칭찬 후보 칭찬 수·칭찬 업적). 없으면 칭찬이 없는 것으로 본다 */
  praises?: readonly SessionPraiseRecord[];
  /**
   * 저장한 대회 최종 순위에 든 선수(순위 업적). 대회 세션만 쓰고, 없으면 순위가 없는 것으로 본다.
   * 평점 상승 방식이고 정정이 없으면 쓰지 않는다(`resolveAutoTournamentPlacements`)
   */
  placements?: readonly { playerId: string; place: number }[];
  /** 대회 순위 방식. 없으면 관리자 입력(manual)으로 본다 */
  placementMethod?: TournamentPlacementMethod;
  /** 관리자가 순위를 직접 저장했으면 true. 없으면 정정이 없는 것으로 본다 */
  placementsOverridden?: boolean;
}

export type RankingSourcePlayer = Pick<
  Player,
  | "id"
  | "username"
  | "avatarUrl"
  | "duprRating"
  | "status"
  | "isGuest"
  | "statusMessage"
  | "statusMessageBackgroundColor"
  | "rulesGuideCompletedAt"
>;

/** 시점 평점·순위 계산에 쓰는 데이터 묶음 */
export interface RankingContext {
  /** 활성·비활성 모두. 순위 대상은 활성 회원뿐이다 */
  playersById: Map<string, RankingSourcePlayer>;
  /** 선수별 로그(createdAt 오름차순) */
  logsByPlayerId: Map<string, PlayerRatingChangeLog[]>;
  matches: RankingMatch[];
  categoryByMatchId: Map<string, MatchTopLevelType>;
}

interface RatingAtInput {
  logs: PlayerRatingChangeLog[];
  currentRating: number | null;
  category: MatchTopLevelType;
  at: Date;
  /** true면 createdAt <= at 로그까지, false면 createdAt < at 로그까지 반영한다 */
  inclusive?: boolean;
  categoryByMatchId?: Map<string, MatchTopLevelType>;
}

/** `match-completed-<matchId>-<completedAtMs>`에서 경기 id를 꺼낸다 */
const getLogMatchId = (log: PlayerRatingChangeLog) =>
  log.source === "match_completed"
    ? log.sourceLogId.replace(/^match-completed-/, "").replace(/-[^-]+$/, "")
    : null;

/** 이 로그가 해당 분류 평점을 정한 이벤트(그 분류 경기 완료·평점 조정)인지 */
const touchesCategory = (
  log: PlayerRatingChangeLog,
  category: MatchTopLevelType,
  categoryByMatchId?: Map<string, MatchTopLevelType>,
) => {
  const matchId = getLogMatchId(log);
  const matchCategory = matchId ? categoryByMatchId?.get(matchId) : undefined;
  return matchCategory ? matchCategory === category : log.delta[category] !== 0;
};

const byCreatedAtAsc = (
  left: PlayerRatingChangeLog,
  right: PlayerRatingChangeLog,
) => left.createdAt.getTime() - right.createdAt.getTime();

/**
 * 시점 at의 분류 평점.
 * - at 이전 마지막 로그의 next 값, 그런 로그가 없으면 첫 로그의 previous 값, 로그가 없으면 현재 평점
 * - 현재 NR(null)인 분류는 과거 시점도 null이다. 로그에는 NR 분류도 기본값 숫자로 남기 때문이다.
 * - 그 분류의 첫 평점 이벤트가 아직 없고 그 직전 값이 기본 평점이면 그때는 NR이었으므로 null이다.
 */
export const getRatingAt = ({
  logs,
  currentRating,
  category,
  at,
  inclusive = false,
  categoryByMatchId,
}: RatingAtInput): number | null => {
  if (currentRating == null) return null;

  const atMs = at.getTime();
  const isApplied = (log: PlayerRatingChangeLog) =>
    inclusive
      ? log.createdAt.getTime() <= atMs
      : log.createdAt.getTime() < atMs;
  const sorted = [...logs].sort(byCreatedAtAsc);

  const firstTouch = sorted.find((log) =>
    touchesCategory(log, category, categoryByMatchId),
  );
  if (
    firstTouch &&
    !isApplied(firstTouch) &&
    firstTouch.previousRating[category] === DUPR_DEFAULT_RATING
  ) {
    return null;
  }

  const lastApplied = sorted.filter(isApplied).at(-1);
  if (lastApplied) return lastApplied.nextRating[category];
  if (sorted[0]) return sorted[0].previousRating[category];
  return currentRating;
};

/**
 * 세션 리포트용 세션 전 복식 평점. 세션 전에 NR이던 회원(첫 복식 평점 이벤트가 세션 중)은
 * 그 첫 평점 로그의 시작값(기본 3.0)을 세션 전 평점으로 본다.
 * 세션 후에도 NR(첫 복식 이벤트가 세션 이후)이면 null이다.
 */
const getSessionRatingBefore = (
  context: RankingContext,
  playerId: string,
  before: RankingPoint,
  ratingAfter: number | null,
): number | null => {
  const ratingBefore = getPlayerRatingAt(context, playerId, "doubles", before);
  if (ratingBefore != null || ratingAfter == null) return ratingBefore;

  const firstDoublesLog = (context.logsByPlayerId.get(playerId) ?? []).find(
    (log) => touchesCategory(log, "doubles", context.categoryByMatchId),
  );
  return firstDoublesLog?.previousRating.doubles ?? null;
};

export const createRankingContext = (
  players: RankingSourcePlayer[],
  logs: PlayerRatingChangeLog[],
  matches: RankingMatch[],
): RankingContext => {
  const logsByPlayerId = new Map<string, PlayerRatingChangeLog[]>();
  for (const log of logs) {
    const playerLogs = logsByPlayerId.get(log.playerId) ?? [];
    playerLogs.push(log);
    logsByPlayerId.set(log.playerId, playerLogs);
  }
  for (const playerLogs of logsByPlayerId.values()) {
    playerLogs.sort(byCreatedAtAsc);
  }

  return {
    playersById: new Map(players.map((player) => [player.id, player])),
    logsByPlayerId,
    matches,
    categoryByMatchId: new Map(
      matches.map((match) => [match.id, getMatchTopLevelType(match.type)]),
    ),
  };
};

/** 평점에 반영된 완료 경기만(게스트가 낀 경기 제외) */
export const getRatedMatches = (matches: RankingMatch[]) =>
  matches.filter((match) => !match.ratingExcluded);

/** 업적을 받는 회원: 게스트가 아닌 회원. 게스트(`isGuest`)는 어느 응답에서도 업적을 받지 않는다 */
export const canEarnAchievements = (
  context: RankingContext,
  playerId: string,
): boolean => context.playersById.get(playerId)?.isGuest !== true;

/** 랭킹 대상 회원: 활성 정회원. 게스트는 랭킹에 나오지 않는다 */
export const isRankablePlayer = (player: RankingSourcePlayer) =>
  player.status === "active" && !player.isGuest;

/** 시점. null이면 현재 */
export interface RankingPoint {
  at: Date;
  inclusive: boolean;
}

const isMatchApplied = (match: RankingMatch, point: RankingPoint | null) => {
  if (!point) return true;
  const completedAtMs = match.completedAt.getTime();
  const atMs = point.at.getTime();
  return point.inclusive ? completedAtMs <= atMs : completedAtMs < atMs;
};

const countCategoryMatches = (
  context: RankingContext,
  category: MatchTopLevelType,
  point: RankingPoint | null,
) => {
  const counts = new Map<string, number>();
  // 게스트가 낀 경기도 센다
  for (const match of context.matches) {
    if (context.categoryByMatchId.get(match.id) !== category) continue;
    if (!isMatchApplied(match, point)) continue;
    for (const playerId of new Set(match.teamPlayerIds.flat())) {
      counts.set(playerId, (counts.get(playerId) ?? 0) + 1);
    }
  }
  return counts;
};

export const getPlayerRatingAt = (
  context: RankingContext,
  playerId: string,
  category: MatchTopLevelType,
  point: RankingPoint | null,
): number | null => {
  const currentRating =
    context.playersById.get(playerId)?.duprRating?.[category] ?? null;
  if (!point) return currentRating;
  return getRatingAt({
    logs: context.logsByPlayerId.get(playerId) ?? [],
    currentRating,
    category,
    at: point.at,
    inclusive: point.inclusive,
    categoryByMatchId: context.categoryByMatchId,
  });
};

export interface RankedPlayer {
  rank: number;
  player: RankingSourcePlayer;
  rating: number;
  matchCount: number;
}

/** 이름 비교는 런타임 로케일에 따라 달라지지 않도록 코드 포인트 순으로 한다 */
export const compareText = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * 시점의 순위. 활성 정회원 중 평점이 있는 사람을 평점 내림차순 → 분류 완료 경기 수
 * 내림차순 → 아이디(username) 오름차순으로 세우고 1부터 연속 번호를 붙인다.
 */
export const rankPlayersAt = (
  context: RankingContext,
  category: MatchTopLevelType,
  point: RankingPoint | null,
): RankedPlayer[] => {
  const matchCounts = countCategoryMatches(context, category, point);
  return [...context.playersById.values()]
    .filter(isRankablePlayer)
    .flatMap((player) => {
      const rating = getPlayerRatingAt(context, player.id, category, point);
      return rating == null
        ? []
        : [{ player, rating, matchCount: matchCounts.get(player.id) ?? 0 }];
    })
    .sort(
      (left, right) =>
        right.rating - left.rating ||
        right.matchCount - left.matchCount ||
        compareText(left.player.username, right.player.username) ||
        compareText(left.player.id, right.player.id),
    )
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
};

const toRankMap = (ranked: RankedPlayer[]) =>
  new Map(ranked.map((entry) => [entry.player.id, entry.rank]));

export const toRankingPlayer = (player: RankingSourcePlayer): RankingPlayer => ({
  id: player.id,
  username: player.username,
  avatarUrl: player.avatarUrl,
});

/** 상태메시지 필드는 값이 있을 때만 넣는다(Player와 같은 규칙) */
const toRankingEntryPlayer = (
  player: RankingSourcePlayer,
): RankingEntryPlayer => ({
  ...toRankingPlayer(player),
  ...(player.statusMessage ? { statusMessage: player.statusMessage } : {}),
  ...(player.statusMessageBackgroundColor
    ? { statusMessageBackgroundColor: player.statusMessageBackgroundColor }
    : {}),
});

export const groupMatchesBySession = (matches: RankingMatch[]) => {
  const bySession = new Map<string, RankingMatch[]>();
  for (const match of matches) {
    if (!match.sessionId) continue;
    const sessionMatches = bySession.get(match.sessionId) ?? [];
    sessionMatches.push(match);
    bySession.set(match.sessionId, sessionMatches);
  }
  return bySession;
};

/** 세션 시작 직전 시점 = min(세션 date, 세션 완료 경기 completedAt 최솟값) */
export const getSessionStartAt = (
  session: Pick<RankingSession, "date">,
  sessionMatches: RankingMatch[],
): Date =>
  new Date(
    Math.min(
      session.date.getTime(),
      ...sessionMatches.map((match) => match.completedAt.getTime()),
    ),
  );

/** 세션 마지막 완료 경기 시각. 완료 경기가 없으면 null */
export const getSessionEndAt = (sessionMatches: RankingMatch[]): Date | null =>
  sessionMatches.length
    ? new Date(
        Math.max(...sessionMatches.map((match) => match.completedAt.getTime())),
      )
    : null;

/**
 * 순위 변동 기준 세션. 완료 경기가 있는 세션 중 시작 직전 시점이 now 이하이면서 가장
 * 늦은 세션이다. 진행 중인 오늘 세션도 완료 경기가 있으면 대상이다.
 */
export const selectBaselineSession = (
  sessions: RankingSession[],
  matches: RankingMatch[],
  now: Date,
): { session: RankingSession; startAt: Date } | null => {
  const matchesBySession = groupMatchesBySession(matches);
  let baseline: { session: RankingSession; startAt: Date } | null = null;
  for (const session of sessions) {
    const sessionMatches = matchesBySession.get(session.id);
    if (!sessionMatches?.length) continue;
    const startAt = getSessionStartAt(session, sessionMatches);
    if (startAt.getTime() > now.getTime()) continue;
    if (
      !baseline ||
      startAt.getTime() > baseline.startAt.getTime() ||
      (startAt.getTime() === baseline.startAt.getTime() &&
        compareText(session.id, baseline.session.id) > 0)
    ) {
      baseline = { session, startAt };
    }
  }
  return baseline;
};

export const buildRankingResponse = ({
  context,
  category,
  sessions,
  now,
}: {
  context: RankingContext;
  category: MatchTopLevelType;
  sessions: RankingSession[];
  now: Date;
}): RankingResponse => {
  const current = rankPlayersAt(context, category, null);
  const baseline = selectBaselineSession(
    sessions,
    getRatedMatches(context.matches),
    now,
  );
  const baselineRanks = baseline
    ? toRankMap(
        rankPlayersAt(context, category, {
          at: baseline.startAt,
          inclusive: false,
        }),
      )
    : null;

  const winStreaks = computeCurrentWinStreaks(context.matches);
  const entries: RankingEntry[] = current.map((entry) => {
    const baselineRank = baselineRanks?.get(entry.player.id);
    return {
      rank: entry.rank,
      player: toRankingEntryPlayer(entry.player),
      rating: entry.rating,
      matchCount: entry.matchCount,
      rankChange: baselineRank == null ? null : baselineRank - entry.rank,
      winStreak: winStreaks.get(entry.player.id) ?? 0,
    };
  });

  const matchCounts = countCategoryMatches(context, category, null);
  const unrated: UnratedRankingEntry[] = [...context.playersById.values()]
    .filter(
      (player) =>
        isRankablePlayer(player) && player.duprRating?.[category] == null,
    )
    .map((player) => ({
      player: toRankingEntryPlayer(player),
      matchCount: matchCounts.get(player.id) ?? 0,
      winStreak: winStreaks.get(player.id) ?? 0,
    }))
    .sort(
      (left, right) =>
        right.matchCount - left.matchCount ||
        compareText(left.player.username, right.player.username) ||
        compareText(left.player.id, right.player.id),
    );

  return {
    category,
    baselineSessionId: baseline?.session.id ?? null,
    entries,
    unrated,
  };
};

export const toSessionHistoryItem = (
  session: RankingSession,
  completedMatchCount: number,
  activePlayerIds: Set<string>,
): MatchSessionHistoryItem => ({
  id: session.id,
  name: session.name,
  kind: session.kind,
  date: session.date,
  dateKey: toKstDateKey(session.date),
  startTime: session.startTime,
  location: session.location,
  participantCount: new Set(
    session.participantIds.filter((playerId) => activePlayerIds.has(playerId)),
  ).size,
  matchCount: completedMatchCount,
});

export const getActivePlayerIds = (context: RankingContext) =>
  new Set(
    [...context.playersById.values()]
      .filter((player) => player.status === "active")
      .map((player) => player.id),
  );

/** 세션 date 내림차순 → id 내림차순 */
export const compareSessionsLatestFirst = (
  left: Pick<RankingSession, "id" | "date">,
  right: Pick<RankingSession, "id" | "date">,
) => right.date.getTime() - left.date.getTime() || compareText(right.id, left.id);

/** 완료 경기가 있는 세션 목록(세션 date 내림차순). playerId를 주면 그 선수가 완료 경기를 뛴 세션만 */
export const buildSessionHistory = ({
  context,
  sessions,
  limit = SESSION_HISTORY_DEFAULT_LIMIT,
  playerId,
}: {
  context: RankingContext;
  sessions: RankingSession[];
  limit?: number;
  playerId?: string;
}): MatchSessionHistoryItem[] => {
  const matchesBySession = groupMatchesBySession(context.matches);
  const activePlayerIds = getActivePlayerIds(context);
  return sessions
    .filter((session) => {
      const sessionMatches = matchesBySession.get(session.id);
      if (!sessionMatches?.length) return false;
      return (
        !playerId ||
        sessionMatches.some((match) =>
          match.teamPlayerIds.some((team) => team.includes(playerId)),
        )
      );
    })
    .sort(compareSessionsLatestFirst)
    .slice(0, limit)
    .map((session) =>
      toSessionHistoryItem(
        session,
        matchesBySession.get(session.id)?.length ?? 0,
        activePlayerIds,
      ),
    );
};

/** 순위를 뺀 세션 참가자 보고 */
type SessionPlayerStats = Omit<SessionPlayerReport, "rankBefore" | "rankAfter">;

/** ratingDelta 내림차순 → 경기 수 내림차순 → 아이디(username) 오름차순 */
const compareSessionPlayerReports = (
  left: SessionPlayerStats,
  right: SessionPlayerStats,
) =>
  right.ratingDelta - left.ratingDelta ||
  right.matchCount - left.matchCount ||
  compareText(left.player.username, right.player.username) ||
  compareText(left.player.id, right.player.id);

/**
 * 그 세션 경기들의 경기 완료 평점 로그 복식 delta 합.
 * 세션 전후 시점 평점의 차는 같은 날 세션 밖 경기·재계산 로그까지 섞이므로 쓰지 않는다.
 */
const sumSessionDoublesDelta = (
  context: RankingContext,
  playerId: string,
  sessionMatchIds: ReadonlySet<string>,
) =>
  roundDuprRating(
    (context.logsByPlayerId.get(playerId) ?? []).reduce((total, log) => {
      const matchId = getLogMatchId(log);
      return matchId && sessionMatchIds.has(matchId)
        ? total + log.delta.doubles
        : total;
    }, 0),
  );

/**
 * 세션 참가자별 경기·승패와 복식 평점 전후(순위 제외). ratingDelta 내림차순(topRiser와 같은 기준)이다.
 * 평점은 복식 기준, 경기 수·승패는 세션의 완료 경기 전체 기준이다. 완료 경기가 없으면 null.
 * ratingDelta는 그 세션 경기로 바뀐 복식 평점 합이고, 세션 뒤에도 NR이면 0이다.
 */
const buildSessionPlayerStats = (
  context: RankingContext,
  session: Pick<RankingSession, "date">,
  sessionMatches: RankingMatch[],
): {
  before: RankingPoint;
  after: RankingPoint;
  players: SessionPlayerStats[];
} | null => {
  const endAt = getSessionEndAt(sessionMatches);
  if (!endAt) return null;

  const before: RankingPoint = {
    at: getSessionStartAt(session, sessionMatches),
    inclusive: false,
  };
  const after: RankingPoint = { at: endAt, inclusive: true };
  const sessionMatchIds = new Set(sessionMatches.map((match) => match.id));

  const statsByPlayerId = new Map<
    string,
    { matchCount: number; wins: number; losses: number }
  >();
  for (const match of sessionMatches) {
    const winner = getWinningTeamIndex(match);
    match.teamPlayerIds.forEach((team, teamIndex) => {
      for (const playerId of new Set(team)) {
        const stats = statsByPlayerId.get(playerId) ?? {
          matchCount: 0,
          wins: 0,
          losses: 0,
        };
        stats.matchCount += 1;
        if (winner === teamIndex) stats.wins += 1;
        else if (winner !== null) stats.losses += 1;
        statsByPlayerId.set(playerId, stats);
      }
    });
  }

  const players = [...statsByPlayerId.entries()]
    .flatMap(([playerId, stats]): SessionPlayerStats[] => {
      const player = context.playersById.get(playerId);
      if (!player) return [];
      const ratingAfter = getPlayerRatingAt(
        context,
        playerId,
        "doubles",
        after,
      );
      const ratingAtSessionStart = getSessionRatingBefore(
        context,
        playerId,
        before,
        ratingAfter,
      );
      const ratingDelta =
        ratingAtSessionStart == null || ratingAfter == null
          ? 0
          : sumSessionDoublesDelta(context, playerId, sessionMatchIds);
      return [
        {
          player: toRankingPlayer(player),
          ...stats,
          // 전 → 후 표시가 ratingDelta와 맞도록 세션 전 평점은 세션 뒤 평점에서 거꾸로 구한다
          ratingBefore:
            ratingAtSessionStart == null || ratingAfter == null
              ? ratingAtSessionStart
              : roundDuprRating(ratingAfter - ratingDelta),
          ratingAfter,
          ratingDelta,
        },
      ];
    })
    .sort(compareSessionPlayerReports);

  return { before, after, players };
};

/** 세션 참가자 보고(복식 순위 전후 포함, ratingDelta 내림차순). 완료 경기가 없으면 null */
export const buildSessionPlayerReports = (
  context: RankingContext,
  session: RankingSession,
  sessionMatches: RankingMatch[],
): SessionPlayerReport[] | null => {
  const stats = buildSessionPlayerStats(context, session, sessionMatches);
  if (!stats) return null;

  const ranksBefore = toRankMap(
    rankPlayersAt(context, "doubles", stats.before),
  );
  const ranksAfter = toRankMap(rankPlayersAt(context, "doubles", stats.after));
  return stats.players.map((report) => ({
    ...report,
    rankBefore: ranksBefore.get(report.player.id) ?? null,
    rankAfter: ranksAfter.get(report.player.id) ?? null,
  }));
};

/** 세션 지배자: 복식 평점이 가장 많이 오른 참가자. 오른 사람이 없으면 null */
export const pickTopRiser = <T extends SessionPlayerStats>(players: T[]): T | null =>
  players[0] && players[0].ratingDelta > 0 ? players[0] : null;

/** 그 회원이 뛴 경기마다 (내 팀 점수 합 − 상대 팀 점수 합)을 더한다 */
const sumPointDiff = (matches: readonly RankingMatch[], playerId: string) =>
  matches.reduce((total, match) => {
    const teamIndex = match.teamPlayerIds.findIndex((team) =>
      team.includes(playerId),
    );
    if (teamIndex < 0) return total;
    const diff = match.scores.reduce(
      (sum, score) => sum + score.scoreA - score.scoreB,
      0,
    );
    return total + (teamIndex === 0 ? diff : -diff);
  }, 0);

/**
 * 대회 평점 상승 순위. 그 세션 완료 경기(라운드 없는 경기·게스트가 낀 경기 포함) 전부로 센다.
 * ratingDelta·wins는 세션 리포트(`buildSessionPlayerStats`)와 같은 값이다.
 * 게스트와 세션 뒤에도 복식 평점이 없는 회원(ratingAfter null)은 빼고, 비활성 회원은 넣는다.
 * 완료 경기가 없거나 대상이 없으면 빈 배열이다.
 */
export const buildTournamentRatingRiseRanking = (
  context: RankingContext,
  session: Pick<RankingSession, "date">,
  sessionMatches: RankingMatch[],
): TournamentRatingRiseEntry[] => {
  const stats = buildSessionPlayerStats(context, session, sessionMatches);
  if (!stats) return [];
  const candidates = stats.players.flatMap(
    (report): TournamentRatingRiseCandidate[] => {
      if (report.ratingAfter == null) return [];
      if (context.playersById.get(report.player.id)?.isGuest) return [];
      return [
        {
          player: report.player,
          ratingDelta: report.ratingDelta,
          wins: report.wins,
          pointDiff: sumPointDiff(sessionMatches, report.player.id),
        },
      ];
    },
  );
  return rankTournamentRatingRise(candidates);
};

/** 자동 순위 판정에 쓰는 세션 정보 */
export type TournamentPlacementSession = Pick<
  RankingSession,
  | "kind"
  | "date"
  | "startTime"
  | "endTime"
  | "completedAt"
  | "placementMethod"
  | "placementsOverridden"
>;

/** 자동 순위로 세는 순위 수(1~3위) */
const AUTO_TOURNAMENT_PLACEMENT_COUNT = 3;

/**
 * 대회 최종 순위를 저장값 대신 평점 상승 순위로 정할 때 그 순위 줄(1명 단위, place = rank)을 돌려준다.
 * 세션 응답 placements와 순위 업적이 이 함수 하나로 정한다.
 * - 관리자 입력 방식이거나 관리자가 정정했으면 null(저장한 순위를 쓴다). 대회가 아닌 세션도 null이다.
 * - 평점 상승 방식이고 정정이 없으면 세션이 끝난 뒤(`getSessionEndsAt` ≤ now) 순위 앞 1~3위, 끝나기 전이면 빈 배열이다.
 * getRanking은 끝난 세션에서만 부른다.
 */
export const resolveAutoTournamentPlacements = (
  session: TournamentPlacementSession,
  now: Date,
  getRanking: () => readonly TournamentRatingRiseEntry[],
): TournamentRatingRiseEntry[] | null => {
  if (
    session.kind !== "tournament" ||
    session.placementMethod !== "rating_rise" ||
    session.placementsOverridden
  ) {
    return null;
  }
  if (getSessionEndsAt(session.kind, session.date, session) > now) return [];
  return getRanking().filter(
    (entry) => entry.rank <= AUTO_TOURNAMENT_PLACEMENT_COUNT,
  );
};

/**
 * 만료된 세션(`getEmptySessionExpiresAt` ≤ now)과 그 세션들의 지배자를 모은다.
 * 진행 중이거나 오늘 아직 끝나지 않은 세션은 무패 여부·지배자가 바뀔 수 있어 넣지 않는다.
 * 다른 업적처럼 조회 때마다 계산하므로, 끝난 뒤 경기를 수정·삭제하면 결과도 다시 정해진다.
 */
export const findEndedSessions = (
  context: RankingContext,
  sessions: RankingSession[],
  now: Date,
): EndedSessions => {
  // 세션 리포트 topRiser와 같은 경기 집합(게스트가 낀 경기 포함)으로 지배자를 정한다
  const matchesBySession = groupMatchesBySession(context.matches);
  const endedSessions = new Map<string, string | null>();
  for (const session of sessions) {
    if (getEmptySessionExpiresAt(session.kind, session.date, session) > now) {
      continue;
    }
    const sessionMatches = matchesBySession.get(session.id);
    const stats =
      sessionMatches &&
      buildSessionPlayerStats(context, session, sessionMatches);
    const topRiser = stats ? pickTopRiser(stats.players) : null;
    endedSessions.set(session.id, topRiser?.player.id ?? null);
  }
  return Object.assign(endedSessions, {
    praisedSessionsByPlayerId: findPraisedSessions(matchesBySession, sessions),
    placedSessionsByPlayerId: findPlacedSessions(
      context,
      matchesBySession,
      sessions,
      now,
    ),
    rulesGuideCompletedAtByPlayerId: findRulesGuideCompletions(context),
  });
};

/**
 * 모범생 업적 입력: 회원 id → 규칙 안내를 처음 끝까지 읽은 시각.
 * 게스트는 완독을 저장해도 업적을 받지 않으므로 넣지 않는다(정회원으로 승급하면 그 시각으로 받는다)
 */
const findRulesGuideCompletions = (context: RankingContext) =>
  new Map(
    [...context.playersById.values()].flatMap((player) =>
      player.rulesGuideCompletedAt && canEarnAchievements(context, player.id)
        ? [[player.id, player.rulesGuideCompletedAt] as const]
        : [],
    ),
  );

/** 그 세션에서 그 회원의 마지막 완료 경기(게스트가 낀 경기 포함). 없으면 undefined */
const findLastSessionMatch = (
  sessionMatches: readonly RankingMatch[],
  playerId: string,
) =>
  sessionMatches
    .filter((match) =>
      match.teamPlayerIds.some((team) => team.includes(playerId)),
    )
    .sort(
      (left, right) =>
        right.completedAt.getTime() - left.completedAt.getTime() ||
        compareText(right.id, left.id),
    )[0];

/**
 * 순위 업적 입력: 회원별 대회 최종 순위에 든 대회. 지금 대회 세션인 세션의 순위만 센다(종류가 바뀌어 남은 행은 뺀다).
 * 순위는 세션 응답 placements와 같은 판정(`resolveAutoTournamentPlacements`)으로 정한다.
 * 저장한 순위는 세션 만료 여부를 보지 않고, 평점 상승 자동 순위는 세션이 끝난 뒤에만 센다.
 * 받은 시각은 그 대회에서 그 회원의 마지막 완료 경기 시각이고, 그 대회에서 경기를 하지 않은 회원은 세지 않는다.
 */
const findPlacedSessions = (
  context: RankingContext,
  matchesBySession: ReadonlyMap<string, RankingMatch[]>,
  sessions: RankingSession[],
  now: Date,
): Map<string, PlacedSession[]> => {
  const result = new Map<string, PlacedSession[]>();
  for (const session of sessions) {
    if (session.kind !== "tournament") continue;
    const sessionMatches = matchesBySession.get(session.id) ?? [];
    const autoPlacements = resolveAutoTournamentPlacements(session, now, () =>
      buildTournamentRatingRiseRanking(context, session, sessionMatches),
    );
    const placements =
      autoPlacements?.map((entry) => ({
        playerId: entry.player.id,
        place: entry.rank,
      })) ??
      session.placements ??
      [];
    for (const { playerId, place } of placements) {
      const lastMatch = findLastSessionMatch(sessionMatches, playerId);
      if (!lastMatch) continue;
      const items = result.get(playerId) ?? [];
      items.push({
        sessionId: session.id,
        place,
        completedAt: lastMatch.completedAt,
      });
      result.set(playerId, items);
    }
  }
  return result;
};

/**
 * 칭찬 업적 입력: 회원별 칭찬을 기준 수 이상 받은 세션. 칭찬은 세션이 끝난 뒤에만 받으므로 만료 여부는 보지 않는다.
 * 그 세션에서 완료 경기(게스트가 낀 경기 포함)를 하지 않은 회원은 세지 않는다.
 */
const findPraisedSessions = (
  matchesBySession: ReadonlyMap<string, RankingMatch[]>,
  sessions: RankingSession[],
): Map<string, PraisedSession[]> => {
  const praises = sessions.flatMap((session) => session.praises ?? []);
  const result = new Map<string, PraisedSession[]>();
  if (praises.length === 0) return result;
  for (const [playerId, reached] of findPraiseReachedSessions(praises)) {
    const items = reached.flatMap(({ sessionId, reachedAt }) => {
      const lastMatch = findLastSessionMatch(
        matchesBySession.get(sessionId) ?? [],
        playerId,
      );
      return lastMatch ? [{ sessionId, reachedAt }] : [];
    });
    if (items.length > 0) result.set(playerId, items);
  }
  return result;
};

/**
 * 세션 리포트. 완료 경기가 없으면 null.
 * 평점·순위는 복식 기준, 경기 수·승패는 세션의 완료 경기 전체 기준이다.
 * players는 ratingDelta 내림차순(topRiser와 같은 기준)이다.
 */
export const buildSessionReport = ({
  context,
  session,
  endedSessions,
}: {
  context: RankingContext;
  session: RankingSession;
  endedSessions: EndedSessions;
}): MatchSessionReport | null => {
  const sessionMatches = context.matches.filter(
    (match) => match.sessionId === session.id,
  );
  const players = buildSessionPlayerReports(context, session, sessionMatches);
  const endAt = getSessionEndAt(sessionMatches);
  if (!players || !endAt) return null;

  return {
    session: toSessionHistoryItem(
      session,
      sessionMatches.length,
      getActivePlayerIds(context),
    ),
    players,
    topRiser: pickTopRiser(players),
    achievements: findAchievementsEarnedByMatches(
      context,
      endedSessions,
      new Set(sessionMatches.map((match) => match.id)),
      players.map((report) => report.player.id),
      session.id,
    ),
  };
};

/** map[matchId][playerId] = rating */
const setMatchRating = (
  map: Map<string, Record<string, number>>,
  matchId: string,
  playerId: string,
  rating: number,
) => {
  const ratings = map.get(matchId) ?? {};
  ratings[playerId] = rating;
  map.set(matchId, ratings);
};

/**
 * 경기 id별 선수별 업적 평점 입력. 같은 경기·선수의 로그가 여럿이면 가장 늦게 쓴 로그를 쓴다.
 * - doublesAfter: 경기 직후 복식 평점(평점 업적)
 * - before: 경기 직전 평점(그 경기 분류, 도전자). categoryByMatchId에 없는 경기는 넣지 않는다
 */
const buildMatchRatingInputs = (
  logs: readonly PlayerRatingChangeLog[],
  categoryByMatchId?: ReadonlyMap<string, MatchTopLevelType>,
) => {
  const doublesAfter = new Map<string, Record<string, number>>();
  const before = new Map<string, Record<string, number>>();
  // createdAt 순으로 덮어써 마지막 값이 가장 늦게 쓴 로그가 된다
  for (const log of [...logs].sort(byCreatedAtAsc)) {
    const matchId = getLogMatchId(log);
    if (!matchId) continue;
    setMatchRating(doublesAfter, matchId, log.playerId, log.nextRating.doubles);
    const category = categoryByMatchId?.get(matchId);
    if (category) {
      setMatchRating(before, matchId, log.playerId, log.previousRating[category]);
    }
  }
  return { doublesAfter, before };
};

/** 경기 id별 그 경기 직전 선수별 평점(그 경기 분류, 도전자 입력) */
export const buildRatingBeforeByMatchId = (
  logs: readonly PlayerRatingChangeLog[],
  categoryByMatchId: ReadonlyMap<string, MatchTopLevelType>,
): Map<string, Record<string, number>> =>
  buildMatchRatingInputs(logs, categoryByMatchId).before;

/** 경기 id별 그 경기 직후 선수별 복식 평점(평점 업적 입력) */
export const buildDoublesRatingAfterByMatchId = (
  logs: readonly PlayerRatingChangeLog[],
): Map<string, Record<string, number>> =>
  buildMatchRatingInputs(logs).doublesAfter;

/** 완료 경기 요약을 업적 계산 입력으로 바꾼다 */
export const toAchievementMatch = (
  match: RankingMatch,
  doublesRatingAfter?: Readonly<Record<string, number>>,
  ratingBefore?: Readonly<Record<string, number>>,
): AchievementMatch => ({
  id: match.id,
  type: match.type,
  status: "completed",
  completedAt: match.completedAt,
  teams: [
    { players: match.teamPlayerIds[0].map((id) => ({ id })) },
    { players: match.teamPlayerIds[1].map((id) => ({ id })) },
  ],
  scores: match.scores,
  session: match.sessionId
    ? {
        id: match.sessionId,
        regular: match.regularSession === true,
        tournament: match.tournamentSession === true,
      }
    : null,
  ratingExcluded: match.ratingExcluded ?? false,
  doublesRatingAfter,
  ratingBefore,
  specialMatchOutcome: match.specialMatchOutcome ?? null,
});

/**
 * 완료 경기 요약에 평점 변경 로그로 평점 업적·도전자 입력까지 붙여 업적 계산 입력으로 바꾼다.
 * categoryByMatchId(경기 분류)는 이미 있으면 넘기고, 없으면 matches로 만든다
 */
export const toAchievementMatches = (
  matches: readonly RankingMatch[],
  logs: readonly PlayerRatingChangeLog[],
  categoryByMatchId: ReadonlyMap<string, MatchTopLevelType> = new Map(
    matches.map((match) => [match.id, getMatchTopLevelType(match.type)]),
  ),
): AchievementMatch[] => {
  const { doublesAfter, before } = buildMatchRatingInputs(
    logs,
    categoryByMatchId,
  );
  return matches.map((match) =>
    toAchievementMatch(
      match,
      doublesAfter.get(match.id),
      before.get(match.id),
    ),
  );
};

/** 랭킹 원천의 완료 경기 전체를 업적 계산 입력으로 바꾼다 */
export const toContextAchievementMatches = (context: RankingContext) =>
  toAchievementMatches(
    context.matches,
    [...context.logsByPlayerId.values()].flat(),
    context.categoryByMatchId,
  );

/** 한 회원이 지금 받은 업적(ACHIEVEMENTS 순서). 무패 세션·세션 지배자는 만료 세션 기준이다 */
export const findPlayerEarnedAchievements = (
  matches: readonly AchievementMatch[],
  endedSessions: EndedSessions,
  playerId: string,
): EarnedAchievement[] =>
  toEarnedAchievements(
    playerId,
    computeAchievements(playerId, matches, endedSessions),
  );

/**
 * 주어진 경기들(세션 리포트면 그 세션도)로 참가자들이 받은 업적(세션 리포트·경기 상세 achievements 공통 규칙).
 * 지금 계산에서 받은 출처가 이 경기들 중 하나이거나 sessionId 세션인 업적만 남기고, 업적 기준 시각 전 경기로 받은 업적은 뺀다.
 * 경기 상세는 sessionId를 null로 불러 경기 출처 업적만 고른다.
 * 게스트는 업적을 받지 않는다. 받은 시각 → 업적 정의 순서 → 회원 id 순
 */
export const findAchievementsEarnedByMatches = (
  context: RankingContext,
  endedSessions: EndedSessions,
  matchIds: ReadonlySet<string>,
  playerIds: readonly string[],
  sessionId: string | null,
): EarnedAchievement[] => {
  const matches = toContextAchievementMatches(context);
  return selectAchievementsEarnedByMatches(
    playerIds
      .filter((playerId) => canEarnAchievements(context, playerId))
      .flatMap((playerId) =>
        findPlayerEarnedAchievements(matches, endedSessions, playerId),
      ),
    matchIds,
    sessionId,
  );
};

/**
 * 이미 계산한 받은 업적에서 받은 출처가 matchIds 중 한 경기이거나 sessionId 세션인 업적만 고른다
 * (`findAchievementsEarnedByMatches`와 같은 규칙). 받은 시각 → 업적 정의 순서 → 회원 id 순
 */
export const selectAchievementsEarnedByMatches = (
  earned: readonly EarnedAchievement[],
  matchIds: ReadonlySet<string>,
  sessionId: string | null,
): EarnedAchievement[] =>
  earned
    .filter((item) => {
      const source = item.earnedSource;
      const inScope =
        (source.kind === "match" && matchIds.has(source.matchId)) ||
        (source.kind === "session" && source.sessionId === sessionId);
      return inScope && isEarnedByCountedMatch(item);
    })
    .sort(
      (left, right) =>
        compareEarnedAchievements(left, right) ||
        compareText(left.playerId, right.playerId),
    );

/** 업적 id별 받은 활성 회원 수(게스트 제외). 아무도 받지 않은 업적도 0으로 넣는다 */
export const countAchievementHolders = (
  context: RankingContext,
  endedSessions: EndedSessions,
): Record<string, number> => {
  const counts: Record<string, number> = Object.fromEntries(
    ACHIEVEMENTS.map((definition) => [definition.id, 0]),
  );
  const matches = toContextAchievementMatches(context);
  for (const playerId of getActivePlayerIds(context)) {
    if (!canEarnAchievements(context, playerId)) continue;
    for (const item of computeAchievements(
      playerId,
      matches,
      endedSessions,
    )) {
      if (item.earned) counts[item.id] += 1;
    }
  }
  return counts;
};

/**
 * 업적 점수 순위. 활성 정회원 전원을 점수 내림차순 → 그 점수에 먼저 도달한 순(점수가 있는 받은 업적 중
 * 가장 늦게 받은 시각 오름차순) → 아이디(username) 오름차순으로 세우고 1부터 연속 번호를 붙인다.
 * 0점 회원은 도달 시각이 없어 맨 아래에 아이디 순으로 둔다.
 */
export const buildAchievementRankingResponse = (
  context: RankingContext,
  endedSessions: EndedSessions,
): AchievementRankingResponse => {
  const matches = toContextAchievementMatches(context);
  const scored = [...context.playersById.values()]
    .filter(isRankablePlayer)
    .map((player) => {
      const earned = findPlayerEarnedAchievements(
        matches,
        endedSessions,
        player.id,
      ).filter((item) => getAchievementPoints(item.achievementId) > 0);
      return {
        player,
        points: sumEarnedAchievementPoints(earned),
        reachedAtMs:
          earned.length > 0
            ? Math.max(...earned.map((item) => item.earnedAt.getTime()))
            : null,
      };
    })
    .sort(
      (left, right) =>
        right.points - left.points ||
        // 점수가 같으면 도달 시각은 둘 다 있거나(0점 초과) 둘 다 없다(0점)
        (left.reachedAtMs ?? 0) - (right.reachedAtMs ?? 0) ||
        compareText(left.player.username, right.player.username) ||
        compareText(left.player.id, right.player.id),
    );
  const winStreaks = computeCurrentWinStreaks(context.matches);
  const entries: AchievementRankingEntry[] = scored.map(
    ({ player, points }, index) => ({
      rank: index + 1,
      player: toRankingEntryPlayer(player),
      points,
      winStreak: winStreaks.get(player.id) ?? 0,
    }),
  );
  return { category: "achievements", entries };
};

/** 기록 탭 줄의 정렬 키. 세션은 date, 경기는 점수를 입력한 completedAt */
export interface RecordsCursor {
  atMs: number;
  id: string;
}

/** `<정렬 시각 ms>_<세션·경기 id>` */
export const formatRecordsCursor = ({ atMs, id }: RecordsCursor) =>
  `${atMs}_${id}`;

/** 형식이 틀리면 null */
// 15자리면 Number.MAX_SAFE_INTEGER(16자리) 안이라 ms 값이 정확히 복원된다
const MAX_RECORDS_CURSOR_MS_DIGITS = 15;
const RECORDS_CURSOR_PATTERN = new RegExp(
  `^(\\d{1,${MAX_RECORDS_CURSOR_MS_DIGITS}})_([A-Za-z0-9]+)$`,
);

export const parseRecordsCursor = (value: string): RecordsCursor | null => {
  const matched = RECORDS_CURSOR_PATTERN.exec(value);
  if (!matched) return null;
  const id = matched[2];
  if (!isEntityId(id, "session") && !isEntityId(id, "match")) return null;
  return { atMs: Number(matched[1]), id };
};

/** 기록 탭 페이지 줄. 경기는 공개 Match hydrate 전이라 id만 담는다 */
export type RecordsPageEntry =
  | RecordSessionItem
  | { kind: "match"; matchId: string };

type RecordRow = RecordsCursor &
  (
    | { kind: "session"; session: RankingSession; matches: RankingMatch[] }
    | { kind: "match"; match: RankingMatch }
  );

const compareRecordRows = (left: RecordsCursor, right: RecordsCursor) =>
  right.atMs - left.atMs || compareText(right.id, left.id);

/**
 * 기록 줄 후보. 완료 경기가 있는 세션과 세션 없는 완료 경기를 정렬 시각(세션 date·경기 completedAt)
 * 내림차순 → id 내림차순으로 섞는다. playerId를 주면 그 회원이 완료 경기를 뛴 세션·경기만 남긴다.
 */
const collectRecordRows = (
  context: RankingContext,
  sessions: RankingSession[],
  playerId: string | undefined,
): RecordRow[] => {
  const hasPlayer = (match: RankingMatch) =>
    !playerId || match.teamPlayerIds.some((team) => team.includes(playerId));
  const matchesBySession = groupMatchesBySession(context.matches);

  const rows: RecordRow[] = [];
  for (const session of sessions) {
    const sessionMatches = matchesBySession.get(session.id);
    if (!sessionMatches?.length || !sessionMatches.some(hasPlayer)) continue;
    rows.push({
      kind: "session",
      atMs: session.date.getTime(),
      id: session.id,
      session,
      matches: sessionMatches,
    });
  }
  for (const match of context.matches) {
    if (match.sessionId || !hasPlayer(match)) continue;
    rows.push({
      kind: "match",
      atMs: match.completedAt.getTime(),
      id: match.id,
      match,
    });
  }
  return rows.sort(compareRecordRows);
};

/** 세션 줄의 mine은 세션 리포트 players의 requesterId 줄이다(업적·지배자 계산은 하지 않는다) */
const toRecordsPageEntries = (
  context: RankingContext,
  rows: RecordRow[],
  requesterId: string,
): RecordsPageEntry[] => {
  const activePlayerIds = getActivePlayerIds(context);
  return rows.map((row): RecordsPageEntry => {
    if (row.kind === "match") return { kind: "match", matchId: row.id };
    const players = buildSessionPlayerReports(
      context,
      row.session,
      row.matches,
    );
    return {
      kind: "session",
      session: toSessionHistoryItem(
        row.session,
        row.matches.length,
        activePlayerIds,
      ),
      mine:
        players?.find((report) => report.player.id === requesterId) ?? null,
    };
  });
};

/**
 * 기록 탭 목록 한 페이지. 기록 줄 후보(`collectRecordRows`)에서 cursor 뒤의 limit개를 자른다.
 */
export const buildRecordsPage = ({
  context,
  sessions,
  limit = SESSION_HISTORY_DEFAULT_LIMIT,
  cursor,
  playerId,
  requesterId,
}: {
  context: RankingContext;
  sessions: RankingSession[];
  limit?: number;
  cursor?: RecordsCursor | null;
  playerId?: string;
  requesterId: string;
}): { entries: RecordsPageEntry[]; nextCursor: string | null } => {
  const remaining = collectRecordRows(context, sessions, playerId).filter(
    (row) => !cursor || compareRecordRows(row, cursor) > 0,
  );
  const page = remaining.slice(0, limit);
  const last = page.at(-1);

  return {
    entries: toRecordsPageEntries(context, page, requesterId),
    nextCursor:
      remaining.length > limit && last ? formatRecordsCursor(last) : null,
  };
};

/**
 * 정렬 시각이 [from, to)인 기록 줄 전부(일정 탭 한 달). 순서·mine 규칙은 기록 탭 목록과 같다.
 */
export const buildRecordsInRange = ({
  context,
  sessions,
  from,
  to,
  requesterId,
}: {
  context: RankingContext;
  sessions: RankingSession[];
  from: Date;
  to: Date;
  requesterId: string;
}): RecordsPageEntry[] =>
  toRecordsPageEntries(
    context,
    collectRecordRows(context, sessions, undefined).filter(
      (row) => row.atMs >= from.getTime() && row.atMs < to.getTime(),
    ),
    requesterId,
  );
