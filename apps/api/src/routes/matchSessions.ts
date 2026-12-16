import express from "express";
import {
  compareMatchesByRecordedAtDesc,
  getMatchRecordedAt,
  getWinningTeamIndex,
  resolveMatchRatingExcluded,
} from "@pkpkdupr/shared/match";
import {
  addKstDays,
  canOpenRegularSession,
  getRegularSessionDateKeys,
  isMatchSessionEditable,
  isSessionFull,
  isSessionOnToday,
  kstDateKeyToDate,
  MATCH_SESSION_LOCATION_MAX_LENGTH,
  MATCH_SESSION_NAME_MAX_LENGTH,
  SESSION_FULL_MESSAGE,
  REGULAR_SESSION_LOOKAHEAD_DAYS,
  toKstDateKey,
  type AddMatchSessionGuestRequest,
  type AddMatchSessionParticipantRequest,
  type CreateMatchSessionRequest,
  type MatchSessionMember,
  type StartSessionMatchRequest,
  type TodayMatchSessionsResponse,
  type UpcomingMatchSessionsResponse,
  type UpdateMatchSessionRequest,
} from "@pkpkdupr/shared/session";
import { isEntityId } from "@pkpkdupr/shared/entityId";
import {
  MATCHMAKING_DEFAULT_COURTS,
  getMatchmakingSeed,
  recommendDoublesMatches,
  type MatchmakingPlayedMatch,
  type StartRecommendedMatchesRequest,
  type StartRecommendedMatchesResponse,
} from "@pkpkdupr/shared/matchmaking";
import { GUEST_FORBIDDEN_MESSAGE } from "@pkpkdupr/shared/auth";
import { MatchRepositoryError } from "../repositories/MatchRepository";
import {
  AccountRequestError,
  type AuthenticatedSession,
} from "../services/AuthService";
import { attachMatchRatingChanges } from "../services/PlayerRatingChartProjectionService";
import { buildSpecialMatchCandidatePlayers } from "../services/SpecialMatchService";
import {
  attachTournamentPlacements,
  authService,
  compareSessionDetailsByDay,
  findUpcomingSessions,
  loadActivePlayersById,
  matchRepository,
  toMatchSessionDetail,
} from "../appContext";
import {
  getAuthPayload,
  getAuthSession,
  getMemberAuthPayload,
  sendAccountRequestFailure,
  sendAuthError,
} from "../http/auth";
import {
  isMatchType,
  normalizeNullableCourtName,
  normalizeOptionalName,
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
  toInProgressMatchInput,
  toPlayerBusyError,
  toRevengeHistoryScope,
} from "../http/matchLineup";
import {
  MatchSessionRequestError,
  parseCreateMatchSessionRequest,
  parseSessionCapacity,
  requireMatchSessionDetail,
  requireMatchSessionText,
  resolveSessionScheduleUpdate,
  sendMatchSessionFailure,
} from "../http/matchSessionRequests";
import { loadRankingSource } from "../http/rankingRequests";

// GET /api/match-sessions/today·upcoming은 /api/match-sessions/:sessionId보다 먼저 등록한다
export const matchSessionsRouter: express.Router = express.Router();

/** 참여자 추가·삭제 대상 세션을 확인한다. 오늘·미래 세션만 되고 지난 세션은 403 */
const requireOpenSessionForParticipants = async (
  sessionId: string,
  now: Date,
) => {
  if (!isEntityId(sessionId, "session")) {
    throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
  }
  const session = await matchRepository.findSessionById(sessionId);
  if (!session) {
    throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
  }
  // YYYY-MM-DD 날짜 키는 문자열 비교가 날짜 순서와 같다. 자정을 넘긴 진행 중 세션은 아직 오늘 세션이다
  if (
    toKstDateKey(session.date) < toKstDateKey(now) &&
    !isSessionOnToday(session, now)
  ) {
    throw new MatchSessionRequestError(
      "지난 세션은 참여자를 바꿀 수 없습니다.",
      403,
    );
  }
  return session;
};

/** 게스트는 세션 참여자 추가·빼기를 본인에게만 한다 */
const canGuestChangeParticipant = (
  session: AuthenticatedSession,
  playerId: string,
) => !session.player.isGuest || session.payload.playerId === playerId;

matchSessionsRouter.get("/api/match-sessions/:sessionId/matches", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const sessionId = req.params.sessionId;
    if (!isEntityId(sessionId, "session")) {
      return res.status(400).json({ error: "유효한 세션 ID가 필요합니다." });
    }

    await matchRepository.cleanupExpired();
    const [matches, ratingChangeLogs] = await Promise.all([
      matchRepository.findBySession(sessionId),
      matchRepository.getPlayerRatingChangeLogs(decoded.playerId),
    ]);
    // 웹 "내 경기" 보기가 경기별 내 평점 변화로 쓴다
    res.json(attachMatchRatingChanges(matches, ratingChangeLogs));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

matchSessionsRouter.get("/api/match-sessions/today", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const dateKey = toKstDateKey(now);
    const [todaySessions, yesterdaySessions, activePlayersById] =
      await Promise.all([
        matchRepository.findSessionsByDateKey(dateKey),
        matchRepository.findSessionsByDateKey(addKstDays(dateKey, -1)),
        loadActivePlayersById(),
      ]);
    // 전날 시작해 자정을 넘긴 회원 세션은 끝나기 전까지 오늘 세션으로 함께 준다
    const sessions = [
      ...yesterdaySessions.filter((session) => isSessionOnToday(session, now)),
      ...todaySessions,
    ];
    // 저장소가 시각 오름차순으로 주므로 정기 세션만 맨 앞으로 옮긴다(정렬은 안정적이다).
    const ordered = [...sessions].sort(
      (a, b) => Number(b.kind === "regular") - Number(a.kind === "regular"),
    );
    const details = ordered.map((session) =>
      toMatchSessionDetail(session, activePlayersById, now),
    );
    const [sessionsWithPlacements, winStreaks] = await Promise.all([
      attachTournamentPlacements(details, now),
      loadPlayerWinStreaks(
        details.flatMap((session) => session.participants),
        "TODAY_SESSIONS",
      ),
    ]);
    const response: TodayMatchSessionsResponse = {
      dateKey,
      regularSessionOpen: canOpenRegularSession(now),
      sessions: sessionsWithPlacements,
      winStreaks,
    };
    res.json(response);
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

matchSessionsRouter.get("/api/match-sessions/upcoming", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    // 예약 작업이 실패해도 다음 정기 회차 1개는 조회 때 보장한다(날짜당 하나는 regular_date_key 유니크가 보장).
    // 공휴일·정기 쉬는 날은 만들어지지 않으므로 그다음 정기 회차로 넘어간다.
    for (const regularDateKey of getRegularSessionDateKeys(
      now,
      REGULAR_SESSION_LOOKAHEAD_DAYS,
    )) {
      if (await matchRepository.findOrCreateRegularSession(regularDateKey)) {
        break;
      }
    }
    const dateKey = toKstDateKey(now);
    const [sessions, activePlayersById] = await Promise.all([
      findUpcomingSessions(now),
      loadActivePlayersById(),
    ]);
    const details = await attachTournamentPlacements(
      sessions.map((session) =>
        toMatchSessionDetail(session, activePlayersById, now),
      ),
      now,
    );
    // 저장소가 시각 오름차순으로 주므로 날짜 키·정기 여부로만 다시 정렬한다(정렬은 안정적이다).
    details.sort(compareSessionDetailsByDay);
    const response: UpcomingMatchSessionsResponse = {
      dateKey,
      sessions: details,
    };
    res.json(response);
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

matchSessionsRouter.post("/api/match-sessions/regular/today", async (req, res) => {
  try {
    if (!(await getMemberAuthPayload(req, res))) {
      return;
    }

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    if (!canOpenRegularSession(now)) {
      throw new MatchSessionRequestError(
        "지금은 정기 세션을 열 수 없습니다.",
        409,
      );
    }
    const session = await matchRepository.findOrCreateRegularSession(
      toKstDateKey(now),
    );
    if (!session) {
      throw new MatchSessionRequestError(
        "오늘은 공휴일이거나 취소되어 정기 세션이 없습니다.",
        409,
      );
    }
    res.json(await requireMatchSessionDetail(session.id, now));
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

matchSessionsRouter.post("/api/match-sessions", async (req, res) => {
  try {
    if (!(await getMemberAuthPayload(req, res))) {
      return;
    }

    const now = new Date();
    const { name, location, dateKey, startTime, endTime, capacity } =
      parseCreateMatchSessionRequest(
        req.body as Partial<CreateMatchSessionRequest> | undefined,
        now,
      );

    await matchRepository.cleanupExpired(now);
    // 회원 세션 시각(date)은 시작 시각과 상관없이 고른 날 00:00 KST로 고정해
    // 같은 날 같은 이름은 (name, date) 유니크로 막는다.
    const created = await matchRepository.createSession(
      { name, date: kstDateKeyToDate(dateKey), location, startTime, endTime },
      { conflictOnDuplicate: true, capacity },
    );
    res.status(201).json(await requireMatchSessionDetail(created.id, now));
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

matchSessionsRouter.get("/api/match-sessions/:sessionId", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const sessionId = req.params.sessionId;
    if (!isEntityId(sessionId, "session")) {
      throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
    }
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    res.json(await requireMatchSessionDetail(sessionId, now));
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

/**
 * 회원 세션 수정. 활성 정회원 누구나(게스트 403), 끝나기 전·완료 전 회원 세션만(isMatchSessionEditable) 이름·장소·날짜·시각·정원을 고친다.
 * 날짜·시각 규칙은 관리자 수정과 같은 resolveSessionScheduleUpdate다. 생략한 필드는 그대로 둔다
 */
matchSessionsRouter.patch("/api/match-sessions/:sessionId", async (req, res) => {
  try {
    if (!(await getMemberAuthPayload(req, res))) {
      return;
    }
    const sessionId = req.params.sessionId;
    if (!isEntityId(sessionId, "session")) {
      throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
    }
    const body = (req.body ?? {}) as UpdateMatchSessionRequest;
    const name =
      body.name === undefined
        ? undefined
        : requireMatchSessionText(
            body.name,
            "이름",
            MATCH_SESSION_NAME_MAX_LENGTH,
          );
    const location =
      body.location === undefined
        ? undefined
        : requireMatchSessionText(
            body.location,
            "장소",
            MATCH_SESSION_LOCATION_MAX_LENGTH,
          );
    const capacity = parseSessionCapacity(body.capacity);

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const session = await matchRepository.findSessionById(sessionId);
    if (!session) {
      throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
    }
    if (session.kind !== "custom") {
      throw new MatchSessionRequestError(
        "회원 세션만 고칠 수 있어요.",
        409,
      );
    }
    if (!isMatchSessionEditable(session, now)) {
      throw new MatchSessionRequestError(
        "끝난 세션은 고칠 수 없어요.",
        409,
      );
    }
    const schedule = resolveSessionScheduleUpdate(session, body, "custom", now);
    await matchRepository.updateSession(sessionId, {
      name,
      location,
      ...schedule,
      capacity,
    });
    res.json(await requireMatchSessionDetail(sessionId, now));
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

/** 추천 매칭 입력의 복식 평점. 게스트는 isGuest로 게스트 평점을 쓰므로 null로 넘긴다 */
const getRecommendationDoublesRating = (member: MatchSessionMember) =>
  member.isGuest ? null : (member.duprRating?.doubles ?? null);

/** excludedPlayerIds: 생략·null이면 빈 목록, 문자열 배열이 아니면 400 */
const parseExcludedPlayerIds = (value: unknown): string[] => {
  if (value == null) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    value.some((id) => typeof id !== "string")
  ) {
    throw new MatchSessionRequestError(
      "excludedPlayerIds는 선수 id 배열이어야 합니다.",
      400,
    );
  }
  return value as string[];
};

const RECOMMENDED_MATCH_UNAVAILABLE_MESSAGE =
  "지금은 추천 매칭을 시작할 수 없어요.";

/**
 * 추천 매칭 시작. 세션 단위 잠금 안에서 지금 상태를 다시 읽어 대기자(참여자 − 진행 중 − 제외)로 추천을 계산하고,
 * 빈 코트(MATCHMAKING_DEFAULT_COURTS − 이 세션 진행 중 경기 수)를 채울 수 있는 만큼 진행 중 경기를 한 번에 만든다.
 */
matchSessionsRouter.post(
  "/api/match-sessions/:sessionId/recommended-matches",
  async (req, res) => {
    const decoded = await getMemberAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    try {
      const sessionId = req.params.sessionId;
      if (!isEntityId(sessionId, "session")) {
        throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
      }
      const body = req.body as
        | Partial<StartRecommendedMatchesRequest>
        | undefined;
      const excludedPlayerIds = parseExcludedPlayerIds(body?.excludedPlayerIds);
      // 한 값을 이번에 만드는 코트 전부에 적용한다(게스트 코트는 고정 규칙으로 미반영)
      const rated = parseRatedFlag(body?.rated);

      await matchRepository.cleanupExpired(new Date());

      const response = await matchRepository.withRecommendedMatchStartLock(
        sessionId,
        async (): Promise<StartRecommendedMatchesResponse> => {
          // 시작 시각은 진행 중 만료(2시간)·24시간 수정 기한·정기 세션 판정의 기준이라 서버 now로 정한다.
          // 잠금을 얻은 뒤에 잡아야, 앞 요청이 만든 경기(앞 요청의 now로 시작)를 진행 중으로 보고 시작 기록도 시간 순서대로 덮어쓴다.
          const now = new Date();
          const requestedSession =
            await matchRepository.findSessionById(sessionId);
          if (!requestedSession) {
            throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
          }
          if (!isSessionOnToday(requestedSession, now)) {
            throw new MatchSessionRequestError(
              "오늘 세션에서만 경기를 시작할 수 있습니다.",
              403,
            );
          }
          // 정기 시간대가 아닌 정기 세션처럼 새 경기가 이 세션에 붙지 않는 때는 시작하지 않는다
          const session = await resolveSessionForNewMatch(sessionId, now);
          if (session?.id !== sessionId) {
            throw new MatchSessionRequestError(
              RECOMMENDED_MATCH_UNAVAILABLE_MESSAGE,
              409,
            );
          }

          const [detail, busyPlayerIds, sessionMatches, rankingSource] =
            await Promise.all([
              requireMatchSessionDetail(sessionId, now),
              matchRepository.findInProgressPlayerIds(now),
              matchRepository.findBySession(sessionId),
              // 특수 유형은 부가 정보라 원천 조회가 실패하면 가산점·판정 없이 추천한다
              loadRankingSource().catch((err) => {
                console.error(
                  "[RECOMMENDATION] 랭킹 원천 조회 실패",
                  sessionId,
                  err,
                );
                return null;
              }),
            ]);
          const freeCourts =
            MATCHMAKING_DEFAULT_COURTS -
            sessionMatches.filter((match) => match.status === "created")
              .length;
          if (freeCourts <= 0) {
            throw new MatchSessionRequestError(
              "코트가 모두 경기 중이에요.",
              409,
            );
          }

          // 추천은 복식만이라 특수 유형 판정은 복식 랭킹 기준이다
          const specialPlayers = rankingSource
            ? buildSpecialMatchCandidatePlayers(
                rankingSource.context,
                "doubles",
                detail.participants,
              )
            : undefined;
          // 같은 팀·맞대결 감쇠와 선발용 경기 수 보정이 경기 순서를 쓰므로 완료 시각 오름차순으로 넘긴다
          const completedMatches: MatchmakingPlayedMatch[] = sessionMatches
            .filter((match) => match.status === "completed")
            .sort((a, b) => compareMatchesByRecordedAtDesc(b, a))
            .map((match) => ({
              teams: [
                match.teams[0].players.map((player) => player.id),
                match.teams[1].players.map((player) => player.id),
              ],
              winningTeamIndex: getWinningTeamIndex(match),
              startedAt: match.matchStartsAt.getTime(),
              completedAt: getMatchRecordedAt(match).getTime(),
            }));
          const plan = recommendDoublesMatches({
            participants: detail.participants.map((member) => ({
              id: member.id,
              doublesRating: getRecommendationDoublesRating(member),
              isGuest: member.isGuest,
              gender: member.gender,
            })),
            busyPlayerIds,
            excludedPlayerIds,
            completedMatches,
            courts: freeCourts,
            seed: getMatchmakingSeed(sessionId, completedMatches.length),
            specialPlayers,
            // 게스트 없는 코트의 반영 여부(세션 단위). 게스트 코트는 판정이 선수 isGuest로 뺀다
            ratingExcluded: resolveMatchRatingExcluded({
              hasGuest: false,
              sessionKind: session.kind,
              startsAt: now,
              rated,
            }),
          });
          if (plan.courts.length === 0) {
            throw new MatchSessionRequestError(
              "추천할 대기 인원이 4명보다 적어요.",
              409,
            );
          }

          const lineups = await Promise.all(
            plan.courts.map((court) =>
              prepareMatchLineup(
                undefined,
                [
                  { name: "Team A", playerIds: court.teams[0] },
                  { name: "Team B", playerIds: court.teams[1] },
                ],
                decoded.playerId,
              ),
            ),
          );
          const result = await matchRepository.createInProgressBatch(
            lineups.map((lineup, index) =>
              toInProgressMatchInput({
                requesterPlayerId: decoded.playerId,
                lineup,
                session,
                location: session.location,
                specialMatch: plan.courts[index].specialMatch,
                ratingExcluded: resolveNewMatchRatingExcluded(
                  lineup,
                  session,
                  now,
                  rated,
                ),
                now,
              }),
            ),
            now,
          );
          if ("conflictPlayerId" in result) {
            const lineup =
              lineups.find((candidate) =>
                getTeamPlayerIds(candidate.teams).includes(
                  result.conflictPlayerId,
                ),
              ) ?? lineups[0];
            throw toPlayerBusyError(lineup, result.conflictPlayerId);
          }
          // 경기는 이미 만들어졌으므로 안내용 기록이 실패해도 시작은 성공으로 응답한다
          await matchRepository
            .recordRecommendedStart(sessionId, decoded.playerId, now)
            .catch((err) => {
              console.error(
                "[RECOMMENDATION] 추천 매칭 시작 기록 실패",
                sessionId,
                err,
              );
            });
          return {
            matches: result.matches,
            restingPlayerIds: plan.restingPlayerIds,
            playerStats: Object.fromEntries(
              plan.courts
                .flatMap((court) => court.teams.flat())
                .flatMap((id) => {
                  const special = specialPlayers?.get(id);
                  return special
                    ? [
                        [
                          id,
                          {
                            doublesRank: special.rank,
                            winStreak: special.winStreak,
                          },
                        ],
                      ]
                    : [];
                }),
            ),
          };
        },
      );
      res.status(201).json(response);
    } catch (err) {
      const status =
        err instanceof MatchSessionRequestError ||
        err instanceof MatchRecordRequestError ||
        err instanceof MatchRepositoryError
          ? err.status
          : 500;
      res.status(status).json({ error: (err as Error).message });
    }
  },
);

matchSessionsRouter.post("/api/match-sessions/:sessionId/participants", async (req, res) => {
  try {
    const session = await getAuthSession(req, res);
    if (!session) {
      return;
    }

    const body = req.body as
      | Partial<AddMatchSessionParticipantRequest>
      | undefined;
    const playerId =
      typeof body?.playerId === "string" ? body.playerId.trim() : "";
    if (!playerId) {
      throw new MatchSessionRequestError("참여할 회원이 필요합니다.", 400);
    }
    if (!canGuestChangeParticipant(session, playerId)) {
      return sendAuthError(res, "FORBIDDEN", GUEST_FORBIDDEN_MESSAGE);
    }

    const sessionId = req.params.sessionId;
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    await requireOpenSessionForParticipants(sessionId, now);
    const player = await authService.getPlayerById(playerId);
    if (!player || player.status !== "active") {
      throw new MatchSessionRequestError(
        "활성 회원만 참여자로 추가할 수 있습니다.",
        400,
      );
    }
    // 한 명만 추가(ON CONFLICT DO NOTHING)하므로 동시에 다른 회원을 추가해도 서로 덮어쓰지 않는다.
    // 회원 세션 정원이 찼으면 409(이미 참여자면 그대로 성공)
    await matchRepository.addSessionParticipantWithinCapacity(sessionId, playerId);
    res.json(await requireMatchSessionDetail(sessionId, now));
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

// 세션 완료: 종료 10분 전부터 자동 완료(정기 22:00, 종료 시각이 있는 회원·대회는 종료 1시간 뒤) 전까지 활성 회원 누구나, 이미 완료됐으면 그대로 돌려준다. 시각 없는 회원·대회 세션은 완료할 수 없다
matchSessionsRouter.post("/api/match-sessions/:sessionId/complete", async (req, res) => {
  try {
    if (!(await getMemberAuthPayload(req, res))) {
      return;
    }
    const sessionId = req.params.sessionId;
    if (!isEntityId(sessionId, "session")) {
      throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
    }
    const now = new Date();
    const [session, activePlayersById] = await Promise.all([
      matchRepository.completeSession(sessionId, now),
      loadActivePlayersById(),
    ]);
    const [detail] = await attachTournamentPlacements(
      [toMatchSessionDetail(session, activePlayersById, now)],
      now,
    );
    res.json(detail);
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

matchSessionsRouter.post("/api/match-sessions/:sessionId/guests", async (req, res) => {
  try {
    const decoded = await getMemberAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const body = req.body as Partial<AddMatchSessionGuestRequest> | undefined;
    const username = typeof body?.username === "string" ? body.username : "";

    const sessionId = req.params.sessionId;
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const session = await requireOpenSessionForParticipants(sessionId, now);
    // 정원이 찼으면 Auth 계정을 만들기 전에 409로 막는다. 동시 요청은 저장소의 조건부 insert가 한 번 더 막는다.
    // 인원은 세션 응답 participants(활성 회원)로 세므로 정원이 있을 때만 상세를 읽는다
    if (
      session.capacity != null &&
      isSessionFull(await requireMatchSessionDetail(sessionId, now))
    ) {
      throw new MatchSessionRequestError(SESSION_FULL_MESSAGE, 409);
    }
    const guest = await authService.createGuestPlayer({
      username,
      addedByPlayerId: decoded.playerId,
      sessionId,
    });
    matchRepository.notifySessionsChanged([sessionId]);
    res.status(201).json(guest);
  } catch (err) {
    if (err instanceof AccountRequestError) {
      return sendAccountRequestFailure(res, err);
    }
    sendMatchSessionFailure(res, err);
  }
});

matchSessionsRouter.delete(
  "/api/match-sessions/:sessionId/participants/:playerId",
  async (req, res) => {
    try {
      const session = await getAuthSession(req, res);
      if (!session) {
        return;
      }

      const { sessionId, playerId } = req.params;
      if (!canGuestChangeParticipant(session, playerId)) {
        return sendAuthError(res, "FORBIDDEN", GUEST_FORBIDDEN_MESSAGE);
      }
      const now = new Date();
      await matchRepository.cleanupExpired(now);
      await requireOpenSessionForParticipants(sessionId, now);
      const inProgressMatches = await matchRepository.findInProgress(now);
      const isPlayingInSession = inProgressMatches.some(
        (match) =>
          match.session?.id === sessionId &&
          getTeamPlayerIds(match.teams).includes(playerId),
      );
      if (isPlayingInSession) {
        throw new MatchSessionRequestError(
          "경기 중에는 참여를 취소할 수 없어요.",
          409,
        );
      }
      await matchRepository.removeSessionParticipant(sessionId, playerId);
      res.json(await requireMatchSessionDetail(sessionId, now));
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);

matchSessionsRouter.post("/api/match-sessions/:sessionId/matches", async (req, res) => {
  const decoded = await getMemberAuthPayload(req, res);
  if (!decoded) {
    return;
  }

  try {
    const sessionId = req.params.sessionId;
    if (!isEntityId(sessionId, "session")) {
      throw new MatchRecordRequestError("유효한 세션 ID가 필요합니다.", 400);
    }
    const body = req.body as Partial<StartSessionMatchRequest> | undefined;
    const { type, teams, location, courtName } = body ?? {};
    const rated = parseRatedFlag(body?.rated);
    if (type != null && !isMatchType(type)) {
      throw new MatchRecordRequestError("유효한 매치 타입이 필요합니다.", 400);
    }
    if (!Array.isArray(teams) || teams.length !== 2) {
      throw new MatchRecordRequestError("두 팀 구성이 필요합니다.", 400);
    }
    // 참여자 추가 같은 쓰기 전에 400을 내도록 코트명은 먼저 검증한다.
    const normalizedCourtName = normalizeNullableCourtName(courtName);

    // 시작 시각은 진행 중 만료(2시간)·24시간 수정 기한·정기 세션 판정의 기준이라 서버 now로 정한다.
    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const requestedSession = await matchRepository.findSessionById(sessionId);
    if (!requestedSession) {
      throw new MatchRecordRequestError("세션을 찾을 수 없습니다.", 404);
    }
    if (!isSessionOnToday(requestedSession, now)) {
      throw new MatchRecordRequestError(
        "오늘 세션에서만 경기를 시작할 수 있습니다.",
        403,
      );
    }

    const lineup = await prepareMatchLineup(type, teams, decoded.playerId);
    const session = await resolveSessionForNewMatch(sessionId, now);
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
      location: normalizeOptionalName(location) ?? requestedSession.location,
      courtName: normalizedCourtName ?? undefined,
      specialMatch,
      ratingExcluded,
      now,
    });
    res.status(201).json(match);
  } catch (err) {
    sendMatchRecordFailure(res, err);
  }
});
