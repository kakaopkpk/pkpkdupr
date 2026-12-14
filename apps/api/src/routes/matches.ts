import express from "express";
import { randomUUID } from "crypto";
import {
  getMatchTopLevelType,
  hasGuestPlayer,
  resolveRatingExcludedAfterEdit,
  isMatchInProgress,
  isMatchRecordDeletable,
  isMatchScoreBelowWinMinimum,
  isWithinMatchEditWindow,
  MATCH_WIN_MIN_SCORE,
  matchTopLevelTypeValues,
  type Match,
  type MatchTopLevelType,
  type MatchDetailResponse,
  type RecordMatchRequest,
  type RecordedMatchResponse,
  type StartMatchRequest,
  type InProgressMatchesResponse,
  type Team,
  type ManagedMatchSession,
} from "@pkpkdupr/shared/match";
import {
  DEFAULT_MATCH_LOCATION,
  EXPIRED_IN_PROGRESS_MATCH_MESSAGE,
  isInProgressMatchExpired,
  isRegularSessionTime,
  isSessionOnToday,
  toKstDateKey,
} from "@pkpkdupr/shared/session";
import {
  isEntityId,
} from "@pkpkdupr/shared/entityId";
import {
  hasSpecialMatchOutcome,
  type RevengeHistoryScope,
  type SpecialMatch,
  type SpecialMatchCelebration,
  type SpecialMatchPreviewResponse,
} from "@pkpkdupr/shared/specialMatch";
import {
  findNewAchievements,
  sumEarnedAchievementPoints,
  type AchievementMatch,
  type EarnedAchievement,
  type EndedSessions,
} from "@pkpkdupr/shared/achievements";
import type {
  Player,
  PlayerRatingChangeLog,
} from "@pkpkdupr/shared/player";
import {
  MATCH_STALE_UPDATE_ERROR_MESSAGE,
} from "@pkpkdupr/db";
import {
  MATCH_ALREADY_STARTED_MESSAGE,
} from "../repositories/MatchRepository";
import {
  attachMatchRatingChanges,
} from "../services/PlayerRatingChartProjectionService";
import {
  judgeSpecialMatchOutcome,
  settleSpecialMatch,
} from "../services/SpecialMatchService";
import {
  findAchievementsEarnedByMatches,
  findEndedSessions,
  findPlayerEarnedAchievements,
  toContextAchievementMatches,
} from "../services/RankingService";
import {
  authService,
  matchRepository,
} from "../appContext";
import {
  getAuthPayload,
  getMemberAuthPayload,
} from "../http/auth";
import {
  isMatchType,
  MATCH_SESSION_NOT_FOUND_MESSAGE,
  normalizeMatchScores,
  normalizeOptionalName,
  type MatchTeamRequest,
} from "../http/matchTeams";
import {
  getTeamPlayerIds,
  judgeSpecialMatchForLineup,
  loadPlayerWinStreaks,
  MatchRecordRequestError,
  parseRatedFlag,
  prepareMatchLineup,
  resolveNewMatchRatingExcluded,
  resolveSessionForNewMatch,
  sendMatchRecordFailure,
  startInProgressMatch,
  toPlayerBusyError,
  toRevengeHistoryScope,
  type PreparedMatchLineup,
} from "../http/matchLineup";
import {
  loadRankingSource,
} from "../http/rankingRequests";
import {
  loadCompletedMatches,
  recalculateRatingsAfterMatchDelete,
} from "../http/ratingRecalculation";

export const matchesRouter: express.Router = express.Router();

const MATCH_RATING_APPLY_FAILURE_MESSAGE =
  "경기는 저장됐지만 평점 반영에 실패했습니다. 관리자에게 평점 재계산을 요청해 주세요.";

const SCORE_BELOW_WIN_MINIMUM_MESSAGE = `이긴 팀 점수는 ${MATCH_WIN_MIN_SCORE}점 이상이어야 해요.`;

/**
 * 경기 기록·수정 요청(RecordMatchRequest)을 검증해 저장할 값으로 바꾼다.
 * 요청자는 active여야 한다. 팀 구성에 본인이 없어도 된다.
 * keptPlayers는 active가 아니어도 팀에 둘 수 있는 선수다(관리자 정정에서 경기에 이미 있던 선수).
 * allowScoreBelowWinMinimum이 true면 이긴 팀 11점 미만 점수도 받는다(관리자 정정. 옛 경기에 그런 점수가 있다).
 */
const prepareRecordedMatch = async (
  body: Partial<RecordMatchRequest> | undefined,
  requesterPlayerId: string,
  {
    keptPlayers = [],
    allowScoreBelowWinMinimum = false,
  }: { keptPlayers?: Player[]; allowScoreBelowWinMinimum?: boolean } = {},
) => {
  const { name, type, teams, location, scores } = body ?? {};
  if (type != null && !isMatchType(type)) {
    throw new MatchRecordRequestError("유효한 매치 타입이 필요합니다.", 400);
  }
  if (!Array.isArray(teams) || teams.length !== 2) {
    throw new MatchRecordRequestError("두 팀 구성이 필요합니다.", 400);
  }

  const normalizedLocation = normalizeOptionalName(location);
  if (!normalizedLocation) {
    throw new MatchRecordRequestError("장소를 입력해주세요.", 400);
  }

  const normalizedScores = normalizeMatchScores(scores);
  if (
    !allowScoreBelowWinMinimum &&
    normalizedScores.some(isMatchScoreBelowWinMinimum)
  ) {
    throw new MatchRecordRequestError(SCORE_BELOW_WIN_MINIMUM_MESSAGE, 400);
  }

  const lineup = await prepareMatchLineup(
    type,
    teams as [MatchTeamRequest, MatchTeamRequest],
    requesterPlayerId,
    keptPlayers,
  );

  return {
    name: normalizeOptionalName(name),
    type: lineup.type,
    teams: lineup.teams,
    location: normalizedLocation,
    scores: normalizedScores,
  };
};

/** RecordMatchRequest.sessionId를 읽는다. 생략·null·빈 문자열은 지정하지 않은 것으로 본다. */
const parseRequestedSessionId = (value: unknown): string | undefined => {
  if (value == null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new MatchRecordRequestError("유효한 세션 ID가 필요합니다.", 400);
  }
  return value.trim() || undefined;
};

const ADMIN_ONLY_MATCH_EDIT_FIELDS_MESSAGE =
  "세션·경기 시각은 관리자만 바꿀 수 있어요.";
const ADMIN_ONLY_RATING_EXCLUDED_MESSAGE =
  "평점 반영 여부는 관리자만 바꿀 수 있어요.";
const GUEST_MATCH_RATED_MESSAGE =
  "게스트가 낀 경기는 평점에 반영할 수 없어요.";

interface AdminMatchEditFields {
  sessionId?: string | null;
  matchStartsAt?: Date;
  ratingExcluded?: boolean;
}

/**
 * 경기 수정(PUT /api/matches/:matchId) 본문의 관리자 전용 필드(sessionId·matchStartsAt·ratingExcluded)를 읽는다.
 * 관리자가 아닌 회원이 하나라도 넣으면 값이 null이어도 403이다. 생략한 필드는 결과에 키가 없다.
 */
const parseAdminMatchEditFields = (
  body: Partial<RecordMatchRequest> | undefined,
  isAdmin: boolean,
): AdminMatchEditFields => {
  if (!body || typeof body !== "object") {
    return {};
  }
  const has = (key: keyof RecordMatchRequest) =>
    Object.prototype.hasOwnProperty.call(body, key);
  const hasSessionId = has("sessionId");
  const hasMatchStartsAt = has("matchStartsAt");
  const hasRatingExcluded = has("ratingExcluded");
  if (!hasSessionId && !hasMatchStartsAt && !hasRatingExcluded) {
    return {};
  }
  if (!isAdmin) {
    throw new MatchRecordRequestError(
      hasSessionId || hasMatchStartsAt
        ? ADMIN_ONLY_MATCH_EDIT_FIELDS_MESSAGE
        : ADMIN_ONLY_RATING_EXCLUDED_MESSAGE,
      403,
    );
  }

  const fields: AdminMatchEditFields = {};
  if (hasSessionId) {
    if (body.sessionId !== null && typeof body.sessionId !== "string") {
      throw new MatchRecordRequestError("유효한 세션 ID가 필요합니다.", 400);
    }
    fields.sessionId = body.sessionId;
  }
  if (hasMatchStartsAt) {
    const matchStartsAt =
      typeof body.matchStartsAt === "string" && body.matchStartsAt.trim()
        ? new Date(body.matchStartsAt)
        : null;
    if (!matchStartsAt || Number.isNaN(matchStartsAt.getTime())) {
      throw new MatchRecordRequestError("유효한 경기 시각이 필요해요.", 400);
    }
    fields.matchStartsAt = matchStartsAt;
  }
  if (hasRatingExcluded) {
    if (typeof body.ratingExcluded !== "boolean") {
      throw new MatchRecordRequestError(
        "평점 반영 여부는 true나 false여야 해요.",
        400,
      );
    }
    fields.ratingExcluded = body.ratingExcluded;
  }
  return fields;
};

/**
 * 진행 중 경기 시작(POST /api/matches/start)의 세션을 정한다.
 * 요청 세션이 오늘(KST) 회원 세션이면 그 세션, 그 밖(정기 세션·지난 세션·없는 세션·생략)은 기록과 같은 시간 규칙을 따른다.
 */
const resolveSessionForStartedMatch = async (
  requestedSessionId: string | undefined,
  now: Date,
): Promise<ManagedMatchSession | undefined> => {
  if (requestedSessionId && isEntityId(requestedSessionId, "session")) {
    const requested = await matchRepository.findSessionById(requestedSessionId);
    if (
      requested &&
      requested.kind !== "regular" &&
      isSessionOnToday(requested, now)
    ) {
      return requested;
    }
  }
  return await resolveSessionForNewMatch(undefined, now);
};

/**
 * 세션 find-or-create 같은 쓰기 전에 진행 중 경기에 있는 선수를 미리 막는다.
 * 동시 요청의 최종 판정은 createInProgress의 잠금 트랜잭션이 한다.
 */
const assertPlayersNotInProgress = async (
  lineup: PreparedMatchLineup,
  now: Date,
): Promise<void> => {
  const inProgressPlayerIds = new Set(
    await matchRepository.findInProgressPlayerIds(now),
  );
  const busyPlayerId = getTeamPlayerIds(lineup.teams).find((playerId) =>
    inProgressPlayerIds.has(playerId),
  );
  if (busyPlayerId) {
    throw toPlayerBusyError(lineup, busyPlayerId);
  }
};

/** 새 업적을 받은 참가자별 지금 업적 점수 합(만료 세션으로 받은 무패 세션·세션 지배자 업적 포함) */
const findAchievementPointsForNewAchievements = (
  newAchievements: readonly EarnedAchievement[],
  matches: readonly AchievementMatch[],
  endedSessions: EndedSessions,
): Record<string, number> => {
  const playerIds = [...new Set(newAchievements.map((item) => item.playerId))];
  return Object.fromEntries(
    playerIds.map((playerId) => [
      playerId,
      sumEarnedAchievementPoints(
        findPlayerEarnedAchievements(matches, endedSessions, playerId),
      ),
    ]),
  );
};

/**
 * 경기 상세 응답의 업적: 이 경기로 참가자 전원이 받은 업적(세션 리포트 achievements와 같은 규칙).
 * 경기 상세를 막지 않도록 계산이 실패하면 빈 배열로 응답한다
 */
const findAchievementsEarnedByMatch = async (
  match: Match,
): Promise<EarnedAchievement[]> => {
  // 진행 중 경기는 업적 계산에서 빠져 결과가 늘 비므로 원천을 읽지 않는다
  if (match.status !== "completed") return [];
  try {
    const { context, sessions } = await loadRankingSource();
    return findAchievementsEarnedByMatches(
      context,
      findEndedSessions(context, sessions, new Date()),
      new Set([match.id]),
      getTeamPlayerIds(match.teams),
      // 경기 상세는 경기 출처 업적만 보인다
      null,
    );
  } catch (err) {
    console.error("[MATCH] 경기 업적 계산 실패", err);
    return [];
  }
};

/** 두 팀 구성이 팀별 선수 집합까지 같은지(팀 안 순서는 상관없음) */
const hasSameTeamPlayers = (
  left: readonly Team[],
  right: readonly Team[],
): boolean =>
  left.length === right.length &&
  left.every((team, index) => {
    const leftIds = new Set(team.players.map((player) => player.id));
    const rightIds = right[index].players.map((player) => player.id);
    return (
      leftIds.size === new Set(rightIds).size &&
      rightIds.every((id) => leftIds.has(id))
    );
  });

/**
 * 평점 반영이 끝난 특수 매치의 결과를 정해 저장하고, 결과가 이번 저장으로 처음 라이벌전 승리·연승 저지·최강자전 승리로
 * 정해졌으면 큰 연출 데이터를 돌려준다. completed 특수 매치는 저장할 때마다 다시 정한다(승패가 같아도 점수 차로
 * 순위가 달라질 수 있고, 첫 판정이 실패해 결과가 null인 경기도 이때 채운다).
 * 평점 잠금 밖에서 반영 직후 랭킹을 다시 읽는다(동호회 규모라 그사이 다른 반영이 끼는 경우는 무시한다).
 * 저장은 이미 끝났으므로 실패하면 결과를 바꾸지 않고 연출 없이 응답한다.
 */
const settleSpecialMatchForSavedMatch = async (
  match: Match,
): Promise<{
  match: Match;
  specialMatchCelebration: SpecialMatchCelebration | null;
}> => {
  const specialMatch = match.specialMatch;
  const completedAt = match.completedAt;
  // 결과가 없는 유형(남복·여복·혼복 매치)은 랭킹을 읽지 않는다
  if (
    !specialMatch ||
    !hasSpecialMatchOutcome(specialMatch.kind) ||
    match.status !== "completed" ||
    !completedAt
  ) {
    return { match, specialMatchCelebration: null };
  }
  try {
    const { context } = await loadRankingSource();
    const target = { ...match, completedAt };
    // 결과가 이미 정해져 있던 경기는 연출하지 않으므로 결과만 다시 정한다
    const { outcome, celebration } =
      specialMatch.outcome == null
        ? settleSpecialMatch(context, specialMatch, target)
        : {
            outcome: judgeSpecialMatchOutcome(context, specialMatch, target),
            celebration: null,
          };
    const settled: SpecialMatch = { ...specialMatch, outcome };
    if (outcome !== specialMatch.outcome) {
      await matchRepository.updateSpecialMatch(match.id, settled);
    }
    return {
      match: { ...match, specialMatch: settled },
      specialMatchCelebration: celebration,
    };
  } catch (err) {
    console.error("[MATCH] 특수 매치 결과 판정 실패", match.id, err);
    return { match, specialMatchCelebration: null };
  }
};

/**
 * 기록·수정 응답의 업적 부분: 새 업적과 그 회원들의 업적 점수 합.
 * 랭킹 원천(전체 완료 경기·전원의 평점 로그·세션)을 한 번 읽어 둘 다 계산한다.
 * 저장은 이미 끝났으므로 계산이 실패하면 빈 값으로 응답한다(축하 연출이 "+N점"만 보인다).
 */
const findAchievementsForSavedMatch = async (
  match: Match,
  previous: Match | null,
): Promise<
  Pick<RecordedMatchResponse, "newAchievements" | "achievementPoints">
> => {
  try {
    const { context, sessions } = await loadRankingSource();
    const after = toContextAchievementMatches(context);
    const newAchievements = findNewAchievementsForSavedMatch(
      match,
      previous,
      after,
    );
    return {
      newAchievements,
      achievementPoints:
        newAchievements.length > 0
          ? findAchievementPointsForNewAchievements(
              newAchievements,
              after,
              findEndedSessions(context, sessions, new Date()),
            )
          : {},
    };
  } catch (err) {
    console.error("[MATCH] 새 업적 계산 실패", match.id, err);
    return { newAchievements: [], achievementPoints: {} };
  }
};

/**
 * 경기 저장으로 참가자 전원이 새로 받은 업적. 저장 후 완료 경기 전체(after)와, 그중 이 경기만
 * 저장 전 상태(previous, 완료 경기가 아니었으면 뺌)로 되돌린 목록의 계산 차이로 구한다.
 */
const findNewAchievementsForSavedMatch = (
  match: Match,
  previous: Match | null,
  after: readonly AchievementMatch[],
): EarnedAchievement[] => {
  // 수정 전 평점 로그는 재계산으로 덮어써져 없으므로, 이미 완료였던 경기는 지금 평점을 그대로 붙인다.
  // 그래서 완료 경기 수정으로는 평점 업적·도전자가 새 업적으로 나오지 않는다(미확인 업적 조회로 축하한다).
  const saved = after.find((candidate) => candidate.id === match.id);
  // 저장 전 경기의 세션 표시(개근상 정기·출사표 대회)는 저장 후 목록의 같은 세션 값으로 맞춘다
  const sessionById = new Map(
    after.flatMap((candidate) =>
      candidate.session ? [[candidate.session.id, candidate.session] as const] : [],
    ),
  );
  const before = [
    ...after.filter((candidate) => candidate.id !== match.id),
    ...(previous?.status === "completed"
      ? [
          {
            ...previous,
            session: previous.session
              ? (sessionById.get(previous.session.id) ?? {
                  id: previous.session.id,
                })
              : null,
            doublesRatingAfter: saved?.doublesRatingAfter,
            ratingBefore: saved?.ratingBefore,
            specialMatchOutcome: previous.specialMatch?.outcome ?? null,
          },
        ]
      : []),
  ];
  return findNewAchievements({
    // 게스트는 업적을 받지 않는다
    playerIds: match.teams.flatMap((team) =>
      team.players.flatMap((player) => (player.isGuest ? [] : [player.id])),
    ),
    before,
    after,
  });
};

/** 분류 필터용으로 한 선수의 경기를 한 번에 읽는 상한. 넘는 경기는 필터·total에서 빠진다(동호회 규모라 닿지 않는다). */
const MAX_CATEGORY_FILTER_SCAN = 10_000;

/** 선수 경기를 모두 읽어 메모리에서 분류로 거른 뒤 페이지를 나눈다(동호회 규모). */
const findPlayerMatchesByCategory = async (
  playerId: string,
  category: MatchTopLevelType,
  page: number,
  limit: number,
) => {
  const { matches } = await matchRepository.findByPlayerId(
    playerId,
    0,
    MAX_CATEGORY_FILTER_SCAN,
  );
  const filtered = matches.filter(
    (match) => getMatchTopLevelType(match.type) === category,
  );
  const start = page * limit;
  return {
    matches: filtered.slice(start, start + limit),
    total: filtered.length,
  };
};

matchesRouter.get("/api/matches", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const page = Number(req.query.page ?? 0);
    const limit = Number(req.query.limit ?? 20);
    const playerId =
      typeof req.query.playerId === "string" ? req.query.playerId : undefined;
    const rawCategory = req.query.category;
    let category: MatchTopLevelType | undefined;
    if (rawCategory !== undefined) {
      if (
        typeof rawCategory !== "string" ||
        !(matchTopLevelTypeValues as readonly string[]).includes(rawCategory)
      ) {
        return res
          .status(400)
          .json({ error: "category는 singles 또는 doubles여야 합니다." });
      }
      if (!playerId) {
        return res
          .status(400)
          .json({ error: "category 필터는 playerId와 함께 써야 합니다." });
      }
      category = rawCategory as MatchTopLevelType;
    }

    await matchRepository.cleanupExpired();
    let result: { matches: Match[]; total: number };
    if (!playerId) {
      result = await matchRepository.findAll(page, limit);
    } else if (category) {
      result = await findPlayerMatchesByCategory(playerId, category, page, limit);
    } else {
      result = await matchRepository.findByPlayerId(playerId, page, limit);
    }

    if (playerId) {
      const ratingChangeLogs = await matchRepository.getPlayerRatingChangeLogs(
        playerId,
      );
      result.matches = attachMatchRatingChanges(
        result.matches,
        ratingChangeLogs,
      );
      return res.json(result);
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

matchesRouter.post("/api/matches/start", async (req, res) => {
  const decoded = await getMemberAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  try {
    const body = req.body as Partial<StartMatchRequest> | undefined;
    const { type, teams, location } = body ?? {};
    const requestedSessionId = parseRequestedSessionId(body?.sessionId);
    const rated = parseRatedFlag(body?.rated);
    if (type != null && !isMatchType(type)) {
      throw new MatchRecordRequestError("유효한 매치 타입이 필요합니다.", 400);
    }
    if (!Array.isArray(teams) || teams.length !== 2) {
      throw new MatchRecordRequestError("두 팀 구성이 필요합니다.", 400);
    }

    // 시작 시각은 진행 중 만료(2시간)·24시간 수정 기한·정기 세션 판정의 기준이라 서버 now로 정한다.
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const lineup = await prepareMatchLineup(type, teams, decoded.playerId);
    await assertPlayersNotInProgress(lineup, now);
    const session = await resolveSessionForStartedMatch(requestedSessionId, now);
    const ratingExcluded = resolveNewMatchRatingExcluded(
      lineup,
      session,
      now,
      rated,
    );
    const specialMatch = await judgeSpecialMatchForLineup(
      lineup,
      toRevengeHistoryScope(session, now),
      ratingExcluded,
    );
    const match = await startInProgressMatch({
      requesterPlayerId: decoded.playerId,
      lineup,
      session,
      location:
        normalizeOptionalName(location) ??
        session?.location ??
        DEFAULT_MATCH_LOCATION,
      specialMatch,
      ratingExcluded,
      now,
    });
    res.status(201).json(match);
  } catch (err) {
    sendMatchRecordFailure(res, err);
  }
});

/** 쉼표로 나눈 선수 id 쿼리를 팀 요청으로 바꾼다. 없거나 문자열이 아니면 빈 팀 */
const parsePreviewTeam = (value: unknown, name: string): MatchTeamRequest => ({
  name,
  playerIds:
    typeof value === "string"
      ? value.split(",").map((id) => id.trim()).filter(Boolean)
      : [],
});

interface PreviewSessionTarget {
  scope: RevengeHistoryScope;
  /** 리벤지 범위를 정할 때 찾은 세션. 평점 반영 여부 판정의 세션 종류로 쓰고, 못 찾으면 undefined(세션 없음) */
  session: Pick<ManagedMatchSession, "kind"> | undefined;
}

/**
 * 미리보기 경기가 들어갈 세션과 리벤지 범위. 경기 시작(resolveSessionForStartedMatch)과 같은 규칙이지만 정기 세션을 만들지 않는다.
 * 정기 시간대인데 오늘 정기 세션이 아직 없으면 새로 만들 세션이라 볼 경기가 없고 세션 없음으로 본다.
 */
const resolvePreviewSessionTarget = async (
  requestedSessionId: string | undefined,
  now: Date,
): Promise<PreviewSessionTarget> => {
  if (requestedSessionId && isEntityId(requestedSessionId, "session")) {
    const requested = await matchRepository.findSessionById(requestedSessionId);
    if (
      requested &&
      requested.kind !== "regular" &&
      isSessionOnToday(requested, now)
    ) {
      return {
        scope: { kind: "session", sessionId: requested.id },
        session: requested,
      };
    }
  }
  if (!isRegularSessionTime(now)) {
    return { scope: toRevengeHistoryScope(undefined, now), session: undefined };
  }
  const regular = (
    await matchRepository.findSessionsByDateKey(toKstDateKey(now))
  ).find((session) => session.kind === "regular");
  if (!regular) {
    return { scope: { kind: "empty" }, session: undefined };
  }
  // 회원이 완료한 정기 세션에는 새 경기를 붙이지 않고 세션 없이 저장한다
  const session = isSessionOnToday(regular, now) ? regular : undefined;
  return { scope: toRevengeHistoryScope(session, now), session };
};

/**
 * 기록 시트 특수 매치 미리보기. 쿼리 teamA·teamB(쉼표로 나눈 선수 id), 선택 type·sessionId·rated.
 * 기록·시작과 같은 판정(judgeSpecialMatch)을 저장 없이 돌려준다. 팀 구성이 맞지 않으면 400.
 * rated는 GET 쿼리라 엄격히 검증하지 않고 "true"만 참이며, 기록·시작과 같은 고정 규칙으로 반영 여부를 정한다.
 */
matchesRouter.get("/api/special-match-preview", async (req, res) => {
  const decoded = await getAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  try {
    const { type, sessionId } = req.query;
    if (type != null && !isMatchType(type)) {
      throw new MatchRecordRequestError("유효한 매치 타입이 필요합니다.", 400);
    }
    const now = new Date();
    const lineup = await prepareMatchLineup(
      type ?? undefined,
      [
        parsePreviewTeam(req.query.teamA, "Team A"),
        parsePreviewTeam(req.query.teamB, "Team B"),
      ],
      decoded.playerId,
    );
    const { scope, session } = await resolvePreviewSessionTarget(
      typeof sessionId === "string" && sessionId ? sessionId : undefined,
      now,
    );
    const ratingExcluded = resolveNewMatchRatingExcluded(
      lineup,
      session,
      now,
      req.query.rated === "true",
    );
    const response: SpecialMatchPreviewResponse = {
      specialMatch: await judgeSpecialMatchForLineup(
        lineup,
        scope,
        ratingExcluded,
      ),
    };
    res.json(response);
  } catch (err) {
    sendMatchRecordFailure(res, err);
  }
});

/**
 * 대진 예정 경기를 시작한다(created, matchStartsAt=지금). 활성 회원 누구나, 경기 세션이 오늘 세션일 때만.
 * 상태·"다른 경기 중" 최종 판정은 진행 중 경기 시작과 같은 잠금 안에서 저장소가 한다.
 */
matchesRouter.post("/api/matches/:matchId/start", async (req, res) => {
  const decoded = await getMemberAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  try {
    const requester = await authService.getPlayerById(decoded.playerId);
    if (!requester || requester.status !== "active") {
      throw new MatchRecordRequestError("경기를 시작할 수 없는 계정입니다.", 403);
    }

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const existing = await matchRepository.findById(req.params.matchId);
    if (!existing) {
      throw new MatchRecordRequestError("매치를 찾을 수 없습니다.", 404);
    }
    if (existing.status !== "scheduled") {
      throw new MatchRecordRequestError(MATCH_ALREADY_STARTED_MESSAGE, 409);
    }
    const session = existing.session
      ? await matchRepository.findSessionById(existing.session.id)
      : undefined;
    if (!session || !isSessionOnToday(session, now)) {
      throw new MatchRecordRequestError(
        "대회 날에만 경기를 시작할 수 있어요.",
        409,
      );
    }

    const result = await matchRepository.startScheduled(existing.id, now);
    if ("conflictPlayerId" in result) {
      throw toPlayerBusyError(existing, result.conflictPlayerId);
    }
    res.json(result.match);
  } catch (err) {
    sendMatchRecordFailure(res, err);
  }
});

// "/api/matches/:matchId"보다 먼저 등록해야 "in-progress"를 경기 id로 읽지 않는다.
matchesRouter.get("/api/matches/in-progress", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const matches = await matchRepository.findInProgress(now);
    const response: InProgressMatchesResponse = {
      matches,
      winStreaks: await loadPlayerWinStreaks(
        matches.flatMap((match) => match.teams.flatMap((team) => team.players)),
        "IN_PROGRESS",
      ),
    };
    res.json(response);
  } catch (err) {
    sendMatchRecordFailure(res, err);
  }
});

/**
 * 같은 요청자가 같은 팀·같은 점수로 이 시간(초) 안에 다시 기록하면 새로 만들지 않고 방금 만든 경기로 응답한다.
 * 저장은 됐는데 응답이 유실돼 "다시 시도"한 경우와 저장 버튼 연타를 막는다.
 */
const RECORDED_MATCH_DUPLICATE_WINDOW_SECONDS = 60;

matchesRouter.post("/api/matches", async (req, res) => {
  const decoded = await getMemberAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  let match: Match;
  try {
    const body = req.body as Partial<RecordMatchRequest> | undefined;
    const requestedSessionId = parseRequestedSessionId(body?.sessionId);
    const rated = parseRatedFlag(body?.rated);
    const prepared = await prepareRecordedMatch(body, decoded.playerId);
    // 시작 시각은 24시간 수정 기한·정기 세션 판정의 기준이므로 클라이언트 값을 받지 않고 서버 now로 정한다.
    const now = new Date();
    const session = await resolveSessionForNewMatch(requestedSessionId, now);
    // 직접 기록은 기록 시각으로 정기 세션 20시 판정을 한다
    const ratingExcluded = resolveNewMatchRatingExcluded(
      prepared,
      session,
      now,
      rated,
    );
    // 이 경기 평점 반영 전 랭킹·연승과 같은 세션(없으면 같은 날) 경기로 판정한다
    const specialMatch = await judgeSpecialMatchForLineup(
      prepared,
      toRevengeHistoryScope(session, now),
      ratingExcluded,
    );
    // 세션이 있으면 저장소가 경기 저장과 같은 트랜잭션에서 팀 선수를 세션 참여자로 넣는다.
    // 같은 기록을 방금 저장했으면(응답 유실 뒤 다시 시도·연타) 새로 만들지 않고 그 경기로 아래 단계를 거친다.
    const recorded = await matchRepository.createRecordedMatch(
      {
        ...prepared,
        session: session
          ? {
              id: session.id,
              name: session.name,
              date: session.date,
              location: session.location,
            }
          : undefined,
        source: "player_created",
        creatorPlayerId: decoded.playerId,
        status: "completed",
        resultSubmittedByPlayerId: decoded.playerId,
        resultSubmittedAt: now,
        matchStartsAt: now,
        completedAt: now,
        ratingExcluded,
        specialMatch,
      },
      RECORDED_MATCH_DUPLICATE_WINDOW_SECONDS,
    );
    match = recorded.match;
    if (recorded.duplicate) {
      console.info("[MATCH] 같은 경기 기록 재전송, 기존 경기로 응답", match.id);
    }
  } catch (err) {
    return sendMatchRecordFailure(res, err);
  }

  try {
    const { ratingChangeLogs } =
      await authService.applyMatchResultToRatings(match);
    // 업적(리벤지)이 특수 매치 결과를 읽으므로 결과를 먼저 정해 저장한다
    const settled = await settleSpecialMatchForSavedMatch(match);
    const response: RecordedMatchResponse = {
      ...settled.match,
      ratingChanges: ratingChangeLogs,
      ...(await findAchievementsForSavedMatch(match, null)),
      specialMatchCelebration: settled.specialMatchCelebration,
    };
    res.status(201).json(response);
  } catch (err) {
    console.error("[MATCH] 경기 기록 후 평점 반영 실패", match.id, err);
    res.status(500).json({ error: MATCH_RATING_APPLY_FAILURE_MESSAGE });
  }
});

matchesRouter.get("/api/matches/:matchId", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    await matchRepository.cleanupExpired();
    const result = await matchRepository.findByIdWithRatingChanges(
      req.params.matchId,
    );
    if (!result) {
      return res.status(404).json({ error: "매치를 찾을 수 없습니다." });
    }

    const response: MatchDetailResponse = {
      ...result.match,
      ratingChanges: result.ratingChanges,
      achievements: await findAchievementsEarnedByMatch(result.match),
    };
    res.json(response);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/**
 * 점수 없는 created 경기가 시작 후 2시간을 넘겨 무효가 됐으면 true.
 * 라운드 있는 대진 경기는 지우지 않고 예정으로 되돌리므로 해당하지 않는다.
 */
const isExpiredInProgressMatch = (match: Match, now: Date) =>
  isMatchInProgress(match) &&
  match.round == null &&
  (match.scores?.length ?? 0) === 0 &&
  isInProgressMatchExpired(match.matchStartsAt, now);

const MATCH_ALREADY_DELETED_MESSAGE = "다른 회원이 지운 경기예요";

/** 요청의 expectedUpdatedAt(ISO 문자열). 없으면 undefined, 형식이 틀리면 400 */
const parseExpectedUpdatedAt = (value: unknown): Date | undefined => {
  if (value == null || value === "") {
    return undefined;
  }
  const date = typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) {
    throw new MatchRecordRequestError(
      "expectedUpdatedAt은 ISO 날짜 문자열이어야 합니다.",
      400,
    );
  }
  return date;
};

/** updated_at은 초 단위로 저장되므로 같은 초면 같은 값으로 본다 */
const isSameUpdatedAt = (expected: Date, actual: Date) =>
  Math.floor(expected.getTime() / 1000) === Math.floor(actual.getTime() / 1000);

/** 회원이 지울 수 없는 경기면 그 이유(403 응답 문구), 지울 수 있으면 null */
const getMatchDeleteForbiddenReason = (
  match: Match,
  now: Date,
): string | null => {
  if (isMatchRecordDeletable(match, now)) {
    return null;
  }
  if (match.status === "cancelled") {
    return "취소된 경기는 지울 수 없습니다.";
  }
  if (!isWithinMatchEditWindow(match.matchStartsAt, now)) {
    return "경기 시작 후 24시간이 지나 지울 수 없습니다. 관리자에게 요청해 주세요.";
  }
  if (match.matchStartsAt.getTime() > now.getTime()) {
    return "아직 시작하지 않은 예정 경기는 지울 수 없습니다.";
  }
  return "완료되지 않은 관리자 예정 경기는 회원이 지울 수 없습니다.";
};

/**
 * 회원 경기 삭제. 활성 회원 누구나 isMatchRecordDeletable인 경기를 지울 수 있다.
 * 평점 재계산 여부는 미리 읽은 상태가 아니라 실제로 지운 행의 상태로 정한다.
 * 경기가 없어진 세션은 빈 세션 정리 규칙(조회 시점 cleanupExpired)을 그대로 따른다.
 */
matchesRouter.delete("/api/matches/:matchId", async (req, res) => {
  const decoded = await getMemberAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  const matchId = req.params.matchId;
  let deletedStatus: Match["status"];
  try {
    const expectedUpdatedAt = parseExpectedUpdatedAt(
      req.query.expectedUpdatedAt,
    );
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const existing = await matchRepository.findById(matchId);
    // 정리가 실패해 남아 있어도 만료된 진행 중 경기는 이미 없는 경기로 본다.
    if (!existing || isExpiredInProgressMatch(existing, now)) {
      return res.status(404).json({ error: MATCH_ALREADY_DELETED_MESSAGE });
    }
    if (
      expectedUpdatedAt &&
      !isSameUpdatedAt(expectedUpdatedAt, existing.updatedAt)
    ) {
      return res.status(409).json({ error: MATCH_STALE_UPDATE_ERROR_MESSAGE });
    }
    const forbiddenReason = getMatchDeleteForbiddenReason(existing, now);
    if (forbiddenReason) {
      return res.status(403).json({ error: forbiddenReason });
    }

    ({ status: deletedStatus } = await matchRepository.deleteRecorded(matchId, {
      deletedByPlayerId: decoded.playerId,
      deletedByAdmin: false,
      expectedUpdatedAt,
      notFoundMessage: MATCH_ALREADY_DELETED_MESSAGE,
    }));
  } catch (err) {
    return sendMatchRecordFailure(res, err);
  }

  try {
    if (deletedStatus === "completed") {
      await recalculateRatingsAfterMatchDelete(matchId, "match-delete");
    }
    res.status(204).end();
  } catch (err) {
    console.error("[MATCH] 경기 삭제 후 평점 재계산 실패", matchId, err);
    res.status(500).json({ error: MATCH_RATING_APPLY_FAILURE_MESSAGE });
  }
});

matchesRouter.put("/api/matches/:matchId", async (req, res) => {
  const decoded = await getMemberAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  const matchId = req.params.matchId;
  let wasCompleted: boolean;
  let previous: Match;
  let match: Match;
  try {
    const body = req.body as Partial<RecordMatchRequest> | undefined;
    const expectedUpdatedAt = parseExpectedUpdatedAt(body?.expectedUpdatedAt);
    const { ratingExcluded: adminRatingExcluded, ...adminEdit } =
      parseAdminMatchEditFields(body, decoded.isAdmin);
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const existing = await matchRepository.findById(matchId);
    if (!existing) {
      return res.status(404).json({ error: "매치를 찾을 수 없습니다." });
    }
    // 정리가 실패해 남아 있어도 만료된 진행 중 경기는 없는 경기로 보되, 남아 있으니 이유를 알린다.
    if (isExpiredInProgressMatch(existing, now)) {
      return res
        .status(404)
        .json({ error: EXPIRED_IN_PROGRESS_MATCH_MESSAGE });
    }
    if (
      expectedUpdatedAt &&
      !isSameUpdatedAt(expectedUpdatedAt, existing.updatedAt)
    ) {
      return res.status(409).json({ error: MATCH_STALE_UPDATE_ERROR_MESSAGE });
    }
    // 참가자·생성자 여부와 무관하게 활성 회원이면 누구나 고칠 수 있다(세션 경기 포함).
    // 관리자는 24시간이 지난 경기도 정정할 수 있다.
    if (
      !decoded.isAdmin &&
      !isWithinMatchEditWindow(existing.matchStartsAt, now)
    ) {
      return res.status(403).json({
        error:
          "경기 시작 후 24시간이 지나 수정할 수 없습니다. 관리자에게 요청해 주세요.",
      });
    }
    if (existing.status === "cancelled") {
      return res
        .status(409)
        .json({ error: "취소된 경기는 기록을 수정할 수 없습니다." });
    }
    // 회원은 대진 예정 경기를 POST /api/matches/:matchId/start로 시작한 뒤에만 점수를 넣는다(오늘 세션·다른 경기 중 검사).
    // 예정 경기에 바로 점수를 넣는 것은 관리자 정정뿐이다.
    if (existing.status === "scheduled" && !decoded.isAdmin) {
      return res
        .status(409)
        .json({ error: "경기를 시작한 뒤에 점수를 넣어 주세요." });
    }

    const prepared = await prepareRecordedMatch(body, decoded.playerId, {
      // 관리자 정정은 이 경기에 이미 있던 선수를 지금 비활성이어도 그대로 둘 수 있다
      keptPlayers: decoded.isAdmin
        ? existing.teams.flatMap((team) => team.players)
        : [],
      allowScoreBelowWinMinimum: decoded.isAdmin,
    });
    if (adminRatingExcluded === false && hasGuestPlayer(prepared.teams)) {
      return res.status(400).json({ error: GUEST_MATCH_RATED_MESSAGE });
    }
    const movedSession =
      typeof adminEdit.sessionId === "string"
        ? await matchRepository.findSessionById(adminEdit.sessionId)
        : undefined;
    if (typeof adminEdit.sessionId === "string" && !movedSession) {
      return res.status(400).json({ error: MATCH_SESSION_NOT_FOUND_MESSAGE });
    }
    // 반영 여부 판정은 저장 뒤 경기의 세션 종류·시각으로 한다(관리자가 같은 요청에서 바꾸면 바꾼 값).
    // 회원이 보낸 rated는 읽지 않는다(저장 뒤 반영 여부는 회원이 바꿀 수 없다)
    const nextSessionKind =
      adminEdit.sessionId === undefined
        ? (existing.session?.kind ?? null)
        : (movedSession?.kind ?? null);
    wasCompleted = existing.status === "completed";
    previous = existing;
    // 요청에 없어도 미리 읽은 updatedAt을 조건으로 저장해, 그사이 다른 회원이 고쳤으면 409로 막는다.
    // 그래서 아래 재계산 여부(wasCompleted)는 실제로 고친 행의 이전 상태와 같다.
    // 관리자의 세션·시각 컬럼 변경도 같은 UPDATE로 저장돼 점수·팀과 함께 반영되거나 함께 막힌다.
    // 저장 뒤 경기 세션이 있으면 팀 선수 전원(세션을 옮기면 새 세션)을 같은 트랜잭션에서 세션 참여자로 넣는다.
    // 빠진 선수는 참여자에서 지우지 않는다.
    match = await matchRepository.updateRecordedMatch(matchId, {
      ...prepared,
      ...adminEdit,
      resultSubmittedByPlayerId: decoded.playerId,
      resultSubmittedAt: now,
      // 관리자가 보낸 값은 고정 규칙(대회·정기 20시 이후 반영)보다 우선한다. 게스트 경기 반영은 위에서 막았다
      ratingExcluded:
        adminRatingExcluded ??
        resolveRatingExcludedAfterEdit(existing, {
          teams: prepared.teams,
          sessionKind: nextSessionKind,
          matchStartsAt: adminEdit.matchStartsAt ?? existing.matchStartsAt,
        }),
      // 판정한 선수 구성이 아니게 되면 특수 매치가 아니다
      ...(existing.specialMatch &&
      !hasSameTeamPlayers(existing.teams, prepared.teams)
        ? { specialMatch: null }
        : {}),
      expectedUpdatedAt: expectedUpdatedAt ?? existing.updatedAt,
      // 완료 경기를 고칠 때만 저장소가 수정 기록을 남긴다(첫 점수 입력은 기록이라 남기지 않음)
      editLog: {
        id: `match-edit-${randomUUID()}`,
        editedByAdmin: decoded.isAdmin,
      },
    });
  } catch (err) {
    return sendMatchRecordFailure(res, err);
  }

  try {
    let ratingChanges: PlayerRatingChangeLog[];
    if (wasCompleted) {
      // 증분 반영은 같은 경기의 로그가 이미 있으면 아무것도 하지 않으므로, 반영된 경기를 고치면 전체 재계산한다.
      const { perMatchLogs } = await authService.recalculateDuprRatings(
        loadCompletedMatches,
        {
          source: "manual_recalculation",
          sourceLogId: `match-edit-${matchId}-${Date.now()}-${randomUUID()}`,
          perMatchLogs: true,
        },
      );
      const matchLogPrefix = `match-completed-${matchId}-`;
      ratingChanges = perMatchLogs.filter((log) =>
        log.sourceLogId.startsWith(matchLogPrefix),
      );
    } else {
      ({ ratingChangeLogs: ratingChanges } =
        await authService.applyMatchResultToRatings(match));
    }
    const settled = await settleSpecialMatchForSavedMatch(match);
    const response: RecordedMatchResponse = {
      ...settled.match,
      ratingChanges,
      ...(await findAchievementsForSavedMatch(match, previous)),
      specialMatchCelebration: settled.specialMatchCelebration,
    };
    res.json(response);
  } catch (err) {
    console.error("[MATCH] 경기 기록 수정 후 평점 반영 실패", matchId, err);
    res.status(500).json({ error: MATCH_RATING_APPLY_FAILURE_MESSAGE });
  }
});
