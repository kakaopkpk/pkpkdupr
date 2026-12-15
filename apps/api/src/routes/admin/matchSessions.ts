import express from "express";
import {
  isValidBracketRound,
  matchTypeLabels,
  type ManagedMatchSession,
  type AdminCreateBracketMatchRequest,
} from "@pkpkdupr/shared/match";
import {
  addKstDays,
  canOpenRegularSession,
  getEmptySessionExpiresAt,
  getKstWeekday,
  isMatchSessionKind,
  isPastSessionStart,
  isValidKstDateKey,
  isValidSessionTimeRange,
  kstDateKeyTimeToDate,
  kstDateKeyToDate,
  MATCH_SESSION_LOCATION_MAX_LENGTH,
  MATCH_SESSION_NAME_MAX_LENGTH,
  REGULAR_SESSION_WEEKDAYS,
  toKstDateKey,
  type AdminAddRegularSessionSkipRequest,
  type AdminRegularSessionSkip,
  type AdminRegularSessionSkipsResponse,
  type AdminRevertRegularSessionSkipResponse,
  type AdminCreateMatchSessionRequest,
  type AdminUpdateMatchSessionRequest,
} from "@pkpkdupr/shared/session";
import {
  isEntityId,
} from "@pkpkdupr/shared/entityId";
import {
  isTournamentPlace,
  isTournamentPlacementMethod,
  type AdminUpdateTournamentPlacementsRequest,
  type TournamentPlace,
} from "@pkpkdupr/shared/tournament";
import type {
  Player,
} from "@pkpkdupr/shared/player";
import {
  MatchRepositoryError,
} from "../../repositories/MatchRepository";
import {
  authService,
  matchRepository,
} from "../../appContext";
import {
  getAuthPayload,
  requireAdmin,
} from "../../http/auth";
import {
  isRatedCompletedMatch,
  recalculateRatingsAfterChange,
} from "../../http/ratingRecalculation";
import {
  buildMatchTeamsFromRequests,
  inferMatchTypeFromTeams,
  MATCH_SESSION_NOT_FOUND_MESSAGE,
  normalizeRequestedTeamPlayerIds,
  validateCreateMatchTeams,
  type MatchTeamRequest,
} from "../../http/matchTeams";
import {
  MatchSessionRequestError,
  parseCreateMatchSessionRequest,
  requireMatchSessionDetail,
  requireMatchSessionText,
  sendMatchSessionFailure,
} from "../../http/matchSessionRequests";

const SESSION_KIND_RATING_RECALCULATION_FAILURE_MESSAGE =
  "세션 종류는 바꿨지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요.";

export const adminMatchSessionsRouter: express.Router = express.Router();

adminMatchSessionsRouter.get("/api/admin/match-sessions", requireAdmin, async (_req, res) => {
  try {
    res.json(await matchRepository.findSessions());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/** 정기 세션은 정기 요일(월·목)에만 둔다. 다른 요일이면 경기 기록이 정기 시간대 규칙으로 세션을 찾지 못한다 */
const assertRegularSessionWeekday = (dateKey: string) => {
  if (!REGULAR_SESSION_WEEKDAYS.includes(getKstWeekday(dateKey))) {
    throw new MatchSessionRequestError(
      "정기 세션은 월·목에만 둘 수 있어요.",
      400,
    );
  }
};

const PLACEMENT_METHOD_INVALID_MESSAGE =
  "순위 방식은 manual, rating_rise 중 하나여야 합니다.";
const PLACEMENT_METHOD_TOURNAMENT_ONLY_MESSAGE =
  "순위 방식은 대회 세션만 정할 수 있어요.";

/** 보낸 순위 방식을 검사한다. 생략이면 undefined, 값이 틀리거나 대회가 아닌 세션이면 400 */
const parsePlacementMethod = (value: unknown, kind: string) => {
  if (value === undefined) return undefined;
  if (!isTournamentPlacementMethod(value)) {
    throw new MatchSessionRequestError(PLACEMENT_METHOD_INVALID_MESSAGE, 400);
  }
  if (kind !== "tournament") {
    throw new MatchSessionRequestError(
      PLACEMENT_METHOD_TOURNAMENT_ONLY_MESSAGE,
      400,
    );
  }
  return value;
};

/**
 * 관리자 세션 만들기. 종류(kind)를 고른다.
 * 회원·대회 세션은 회원 세션 만들기와 같은 규칙이고, 정기 세션은 그 날짜의 정기 세션(18:00~21:00)이 된다
 */
adminMatchSessionsRouter.post("/api/admin/match-sessions", requireAdmin, async (req, res) => {
  try {
    const body = req.body as Partial<AdminCreateMatchSessionRequest> | undefined;
    const kind = body?.kind;
    if (!isMatchSessionKind(kind)) {
      throw new MatchSessionRequestError(
        "세션 종류는 regular, custom, tournament 중 하나여야 합니다.",
        400,
      );
    }
    const placementMethod = parsePlacementMethod(body?.placementMethod, kind);
    const now = new Date();
    const { name, location, dateKey, startTime, endTime } =
      parseCreateMatchSessionRequest(body, now, {
        ignoreTime: kind === "regular",
      });
    if (kind === "regular") assertRegularSessionWeekday(dateKey);

    await matchRepository.cleanupExpired(now);
    const created =
      kind === "regular"
        ? await matchRepository.createRegularSession(dateKey, { name, location })
        : await matchRepository.findSessionById(
            (
              await matchRepository.createSession(
                {
                  name,
                  date: kstDateKeyToDate(dateKey),
                  location,
                  startTime,
                  endTime,
                },
                { conflictOnDuplicate: true, kind, placementMethod },
              )
            ).id,
          );
    if (!created) {
      throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
    }
    res.status(201).json(created);
  } catch (err) {
    sendMatchSessionFailure(res, err);
  }
});

adminMatchSessionsRouter.delete(
  "/api/admin/match-sessions/:sessionId",
  requireAdmin,
  async (req, res) => {
    try {
      if (!isEntityId(req.params.sessionId, "session")) {
        return res.status(400).json({ error: "유효한 세션 ID가 필요합니다." });
      }
      // 오늘·미래 자동 정기 세션을 지우면 그 날짜는 정기 쉬는 날로 남아 다시 만들어지지 않는다
      await matchRepository.deleteSession(req.params.sessionId, new Date());
      res.status(204).send();
    } catch (err) {
      if (err instanceof MatchRepositoryError && err.status === 404) {
        return res.status(404).json({ error: err.message });
      }
      if (err instanceof MatchRepositoryError && err.status === 409) {
        return res.status(409).json({ error: err.message });
      }
      res.status(400).json({ error: (err as Error).message });
    }
  },
);

/**
 * 세션의 이름·장소·종류·날짜·시각을 고친다. 생략한 필드는 그대로 둔다.
 * - 이름·장소·종류는 지난 세션을 포함한 모든 세션에서 고친다
 * - 날짜·시각은 오늘·미래의 정기가 아닌 세션(바꾼 뒤 종류 기준)만 고치고, 경기가 있는 세션은 날짜를 바꿀 수 없다(경기 시각과 세션 날짜가 어긋나므로)
 */
adminMatchSessionsRouter.patch(
  "/api/admin/match-sessions/:sessionId",
  requireAdmin,
  async (req, res) => {
    try {
      const { sessionId } = req.params;
      if (!isEntityId(sessionId, "session")) {
        throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
      }
      const body = (req.body ?? {}) as AdminUpdateMatchSessionRequest;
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
      if (body.kind !== undefined && !isMatchSessionKind(body.kind)) {
        throw new MatchSessionRequestError(
          "세션 종류는 regular, custom, tournament 중 하나여야 합니다.",
          400,
        );
      }
      if (
        body.placementMethod !== undefined &&
        !isTournamentPlacementMethod(body.placementMethod)
      ) {
        throw new MatchSessionRequestError(PLACEMENT_METHOD_INVALID_MESSAGE, 400);
      }

      const now = new Date();
      const todayKey = toKstDateKey(now);
      let dateKey: string | undefined;
      if (body.dateKey !== undefined) {
        dateKey = typeof body.dateKey === "string" ? body.dateKey.trim() : "";
        if (!isValidKstDateKey(dateKey)) {
          throw new MatchSessionRequestError(
            "세션 날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.",
            400,
          );
        }
        // YYYY-MM-DD 날짜 키는 문자열 비교가 날짜 순서와 같다
        if (dateKey < todayKey) {
          throw new MatchSessionRequestError(
            "오늘이나 이후 날짜로만 바꿀 수 있습니다.",
            400,
          );
        }
      }

      const timeProvided =
        body.startTime !== undefined || body.endTime !== undefined;
      const clearsTime = body.startTime === null && body.endTime === null;
      if (
        timeProvided &&
        !clearsTime &&
        !isValidSessionTimeRange(body.startTime, body.endTime)
      ) {
        throw new MatchSessionRequestError(
          "세션 시작·종료 시각은 HH:MM 형식으로 함께 보내고, 서로 달라야 합니다.",
          400,
        );
      }

      const session = await matchRepository.findSessionById(sessionId);
      if (!session) {
        throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
      }
      const nextKind = body.kind ?? session.kind;
      // 바꾼 뒤 종류가 대회일 때만 받는다. 보내면 같은 값이어도 저장소가 관리자 순위 정정 표시를 지운다
      const placementMethod = parsePlacementMethod(
        body.placementMethod,
        nextKind,
      );
      const currentDateKey = toKstDateKey(session.date);
      if (nextKind === "regular" && session.kind !== "regular") {
        assertRegularSessionWeekday(currentDateKey);
      }
      if (dateKey !== undefined || timeProvided) {
        if (nextKind === "regular") {
          throw new MatchSessionRequestError(
            "정기 세션 날짜와 시간은 바꿀 수 없어요.",
            409,
          );
        }
        if (currentDateKey < todayKey) {
          throw new MatchSessionRequestError(
            "지난 세션은 날짜와 시간을 바꿀 수 없어요.",
            409,
          );
        }
      }
      const dateChanged = dateKey !== undefined && dateKey !== currentDateKey;
      if (dateChanged && session.matchCount > 0) {
        throw new MatchSessionRequestError(
          "경기가 있는 세션은 날짜를 바꿀 수 없어요.",
          409,
        );
      }

      const startTime = timeProvided
        ? (body.startTime ?? null)
        : session.startTime;
      const endTime = timeProvided ? (body.endTime ?? null) : session.endTime;
      const nextDateKey = dateKey ?? currentDateKey;
      // 이미 시작한 오늘 세션의 이름만 고치는 경우는 막지 않도록, 날짜나 시작 시각이 바뀔 때만 검사한다
      if (
        (dateChanged || startTime !== session.startTime) &&
        startTime != null &&
        isPastSessionStart(nextDateKey, startTime, now)
      ) {
        throw new MatchSessionRequestError(
          "이미 지난 시각으로는 세션을 바꿀 수 없습니다.",
          400,
        );
      }

      // 정기가 아닌 세션 시각(date)은 생성 때처럼 고른 날 00:00 KST다
      const scheduleChanged =
        dateChanged ||
        startTime !== session.startTime ||
        endTime !== session.endTime;
      const input = {
        name,
        location,
        date: dateChanged ? kstDateKeyToDate(nextDateKey) : undefined,
        ...(timeProvided ? { startTime, endTime } : {}),
        // 날짜·시각이 바뀌면 완료할 수 있는 시간도 바뀌므로 완료를 되돌린다
        ...(scheduleChanged ? { completedAt: null } : {}),
        placementMethod,
      };
      // 종류를 보내면 저장소가 잠근 행의 지금 종류와 비교한다(위에서 읽은 뒤 다른 관리자가 바꿨을 수 있다).
      // 자동 정기 세션은 종류를 바꿀 수 없고(409), 직접 만든 정기 세션을 바꿔도 정기 쉬는 날은 남지 않는다
      const updated =
        body.kind === undefined
          ? await matchRepository.updateSession(sessionId, input)
          : await matchRepository.changeSessionKind(sessionId, body.kind, input);
      // 대회 세션 경기는 K-factor가 고정이라, 평점 반영 완료 경기가 있는 세션이 대회가 되거나 대회가 아니게 되면 평점을 다시 계산한다
      const tournamentChanged =
        (session.kind === "tournament") !== (nextKind === "tournament");
      if (tournamentChanged && session.matchCount > 0) {
        try {
          const sessionMatches = await matchRepository.findBySession(sessionId);
          if (sessionMatches.some(isRatedCompletedMatch)) {
            await recalculateRatingsAfterChange(sessionId, "admin-session-kind");
          }
        } catch (error) {
          console.error("[ADMIN] 세션 종류 변경 평점 재계산 실패", error);
          res
            .status(500)
            .json({ error: SESSION_KIND_RATING_RECALCULATION_FAILURE_MESSAGE });
          return;
        }
      }
      res.json(updated);
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);

/** 대진 예정 경기의 시각 자리값. 시작 시각 있는 세션은 그날 그 시각, 없으면 세션 date */
const getSessionStartsAt = (session: ManagedMatchSession): Date =>
  session.startTime
    ? kstDateKeyTimeToDate(toKstDateKey(session.date), session.startTime)
    : session.date;

/**
 * 대진 팀 구성을 일괄 등록(POST /api/admin/matches/batch)과 같은 검증·메시지로 확인하고 유형을 추론한다(1:1 단식, 2:2 복식).
 * 선수는 활성 회원(게스트 포함)이어야 하고, 오류는 400이다.
 */
const prepareBracketTeams = async (teams: unknown) => {
  if (!Array.isArray(teams) || teams.length !== 2) {
    throw new MatchSessionRequestError("두 팀 구성이 필요합니다.", 400);
  }
  const requestedTeams = teams as [MatchTeamRequest, MatchTeamRequest];
  let requestedPlayerIds: string[];
  try {
    requestedPlayerIds = normalizeRequestedTeamPlayerIds(requestedTeams);
  } catch (error) {
    throw new MatchSessionRequestError((error as Error).message, 400);
  }
  if (requestedPlayerIds.length === 0) {
    throw new MatchSessionRequestError("참가자를 선택해주세요.", 400);
  }
  // 회원 조회 실패는 팀 구성 오류(400)가 아니라 서버 오류로 남긴다.
  const activePlayers = (await authService.getAllPlayers()).filter(
    (player) => player.status === "active",
  );
  try {
    const matchTeams = buildMatchTeamsFromRequests(
      requestedTeams,
      new Map(activePlayers.map((player) => [player.id, player])),
    );
    const teamPlayers: [Player[], Player[]] = [
      matchTeams[0].players,
      matchTeams[1].players,
    ];
    const type = inferMatchTypeFromTeams(teamPlayers);
    if (!validateCreateMatchTeams(type, teamPlayers)) {
      throw new Error(
        `${matchTypeLabels[type]}에 맞는 유효한 팀 구성이 필요합니다.`,
      );
    }
    return { type, teams: matchTeams };
  } catch (error) {
    throw new MatchSessionRequestError((error as Error).message, 400);
  }
};

/**
 * 대회 세션에 대진 예정 경기(status scheduled, 점수 없음) 하나를 만든다.
 * 팀 선수는 경기 저장 전에 세션 참여자로 넣는다(일괄 등록과 같음).
 */
adminMatchSessionsRouter.post(
  "/api/admin/match-sessions/:sessionId/bracket-matches",
  requireAdmin,
  async (req, res) => {
    try {
      const decoded = await getAuthPayload(req, res);
      if (!decoded) {
        return;
      }
      const body = req.body as
        | Partial<AdminCreateBracketMatchRequest>
        | undefined;
      const now = new Date();
      const session = isEntityId(req.params.sessionId, "session")
        ? await matchRepository.findSessionById(req.params.sessionId)
        : undefined;
      if (!session) {
        throw new MatchSessionRequestError(MATCH_SESSION_NOT_FOUND_MESSAGE, 404);
      }
      if (session.kind !== "tournament") {
        throw new MatchSessionRequestError(
          "대회 세션에만 대진을 만들 수 있어요.",
          409,
        );
      }
      if (
        getEmptySessionExpiresAt(session.kind, session.date, session).getTime() <=
        now.getTime()
      ) {
        throw new MatchSessionRequestError(
          "끝난 세션에는 대진을 만들 수 없어요.",
          409,
        );
      }
      const round = body?.round;
      if (!isValidBracketRound(round)) {
        throw new MatchSessionRequestError(
          "라운드는 1 이상 정수로 입력해 주세요.",
          400,
        );
      }
      const lineup = await prepareBracketTeams(body?.teams);

      // 저장소가 경기 저장과 같은 트랜잭션에서 팀 선수를 세션 참여자로 넣는다.
      const match = await matchRepository.create({
        type: lineup.type,
        teams: lineup.teams,
        scores: [],
        session: {
          id: session.id,
          name: session.name,
          date: session.date,
          location: session.location,
        },
        source: "admin_created",
        creatorPlayerId: decoded.playerId,
        status: "scheduled",
        round,
        resultSubmittedByPlayerId: null,
        resultSubmittedAt: null,
        location: session.location,
        matchStartsAt: getSessionStartsAt(session),
        completedAt: null,
        // 평점 미반영 여부는 첫 점수로 completed가 될 때(PUT) 정한다.
        ratingExcluded: false,
      });
      res.status(201).json(match);
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);

/**
 * 요청의 최종 순위를 검사해 순위 오름차순으로 돌려준다. 오류는 400.
 * 선수는 세션 참여자(게스트 포함)여야 하고, 한 사람은 한 순위에만 들어간다
 */
const parseTournamentPlacements = (
  value: unknown,
  participantIds: ReadonlySet<string>,
): { place: TournamentPlace; playerIds: string[] }[] => {
  if (!Array.isArray(value)) {
    throw new MatchSessionRequestError("placements 배열이 필요합니다.", 400);
  }
  const places = new Set<TournamentPlace>();
  const placedPlayerIds = new Set<string>();
  const placements = value.map((item) => {
    const { place, playerIds } = (item ?? {}) as {
      place?: unknown;
      playerIds?: unknown;
    };
    if (!isTournamentPlace(place)) {
      throw new MatchSessionRequestError("순위는 1~3위만 정할 수 있어요.", 400);
    }
    if (places.has(place)) {
      throw new MatchSessionRequestError("순위가 중복됐어요.", 400);
    }
    places.add(place);
    if (!Array.isArray(playerIds) || playerIds.length === 0) {
      throw new MatchSessionRequestError("순위마다 1명 이상 골라 주세요.", 400);
    }
    const validPlayerIds: string[] = [];
    for (const playerId of playerIds) {
      if (typeof playerId !== "string" || !participantIds.has(playerId)) {
        throw new MatchSessionRequestError(
          "세션 참여자만 순위에 넣을 수 있어요.",
          400,
        );
      }
      if (placedPlayerIds.has(playerId)) {
        throw new MatchSessionRequestError(
          "한 사람은 한 순위에만 넣을 수 있어요.",
          400,
        );
      }
      placedPlayerIds.add(playerId);
      validPlayerIds.push(playerId);
    }
    return { place, playerIds: validPlayerIds };
  });
  return placements.sort((a, b) => a.place - b.place);
};

/** 대회 세션의 최종 순위를 통째로 바꾼다. 빠진 순위는 비우고, 빈 배열이면 순위를 모두 지운다 */
adminMatchSessionsRouter.put(
  "/api/admin/match-sessions/:sessionId/placements",
  requireAdmin,
  async (req, res) => {
    try {
      const { sessionId } = req.params;
      if (!isEntityId(sessionId, "session")) {
        throw new MatchSessionRequestError("유효한 세션 ID가 필요합니다.", 400);
      }
      const session = await matchRepository.findSessionById(sessionId);
      if (!session) {
        throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
      }
      if (session.kind !== "tournament") {
        throw new MatchSessionRequestError(
          "대회 세션만 순위를 정할 수 있어요.",
          409,
        );
      }
      const body = (req.body ?? {}) as Partial<AdminUpdateTournamentPlacementsRequest>;
      const placements = parseTournamentPlacements(
        body.placements,
        new Set(session.participantIds),
      );
      await matchRepository.replaceSessionPlacements(sessionId, placements);
      res.json(await requireMatchSessionDetail(sessionId, new Date()));
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);

adminMatchSessionsRouter.get(
  "/api/admin/regular-session-skips",
  requireAdmin,
  async (_req, res) => {
    try {
      const response: AdminRegularSessionSkipsResponse = {
        skips: await matchRepository.findAllRegularSessionSkips(),
      };
      res.json(response);
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);

/**
 * 오늘 이후 정기 요일을 정기 쉬는 날로 지정한다. 그날 자동 정기 세션이 있으면 참여자와 함께 지운다(경기가 있으면 409).
 * 직접 만든 정기 세션은 그대로 둔다
 */
adminMatchSessionsRouter.post(
  "/api/admin/regular-session-skips",
  requireAdmin,
  async (req, res) => {
    try {
      const body = req.body as
        | Partial<AdminAddRegularSessionSkipRequest>
        | undefined;
      const dateKey =
        typeof body?.dateKey === "string" ? body.dateKey.trim() : "";
      if (!isValidKstDateKey(dateKey)) {
        throw new MatchSessionRequestError(
          "날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.",
          400,
        );
      }
      if (dateKey < toKstDateKey(new Date())) {
        throw new MatchSessionRequestError(
          "오늘이나 이후 날짜만 쉬는 날로 정할 수 있어요.",
          400,
        );
      }
      if (!REGULAR_SESSION_WEEKDAYS.includes(getKstWeekday(dateKey))) {
        throw new MatchSessionRequestError(
          "정기 세션 요일(월·목)만 쉬는 날로 정할 수 있어요.",
          400,
        );
      }

      await matchRepository.addRegularSessionCancellation(dateKey);
      const skip: AdminRegularSessionSkip = { dateKey, reason: "canceled" };
      res.status(201).json(skip);
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);

/**
 * 정기 쉬는 날을 해제하고 그 날짜의 자동 정기 세션을 바로 다시 만든다(28일 범위와 상관없음).
 * 오늘이고 정기 세션을 열 수 없는 시각(22시 이후)이면 만들지 않는다. 지워졌던 참여 신청은 되살리지 않는다
 */
adminMatchSessionsRouter.delete(
  "/api/admin/regular-session-skips/:dateKey",
  requireAdmin,
  async (req, res) => {
    try {
      const { dateKey } = req.params;
      if (!isValidKstDateKey(dateKey)) {
        throw new MatchSessionRequestError(
          "날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.",
          400,
        );
      }
      const notFound = () =>
        new MatchSessionRequestError("쉬는 날을 찾을 수 없습니다.", 404);
      const [skip] = await matchRepository.findRegularSessionSkips(
        dateKey,
        addKstDays(dateKey, 1),
      );
      if (!skip) {
        throw notFound();
      }
      if (skip.reason === "holiday") {
        throw new MatchSessionRequestError("공휴일은 되돌릴 수 없어요.", 409);
      }
      const now = new Date();
      const todayKey = toKstDateKey(now);
      if (dateKey < todayKey) {
        throw new MatchSessionRequestError(
          "지난 날짜는 되돌릴 수 없어요.",
          409,
        );
      }
      if (!(await matchRepository.deleteRegularSessionCancellation(dateKey))) {
        throw notFound();
      }

      const canCreate = dateKey !== todayKey || canOpenRegularSession(now);
      const response: AdminRevertRegularSessionSkipResponse = {
        session: canCreate
          ? ((await matchRepository.findOrCreateRegularSession(dateKey)) ??
            null)
          : null,
      };
      res.json(response);
    } catch (err) {
      sendMatchSessionFailure(res, err);
    }
  },
);
