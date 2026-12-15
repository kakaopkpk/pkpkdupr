import { randomUUID } from "crypto";
import express from "express";
import {
  hasGuestPlayer,
  matchTypeLabels,
  type Session,
  type AdminBatchMatchRequest,
  type AdminBatchMatchResponse,
  type AdminMatchDeletionLogsResponse,
  type AdminMatchEditLogsResponse,
  type Match,
  type MatchStatus,
} from "@pkpkdupr/shared/match";
import {
  isEntityId,
} from "@pkpkdupr/shared/entityId";
import type {
  Player,
} from "@pkpkdupr/shared/player";
import {
  MatchRepositoryError,
} from "../../repositories/MatchRepository";
import type {
  DuprRecalculationSummary,
} from "../../services/AuthService";
import {
  authService,
  matchRepository,
} from "../../appContext";
import {
  getAuthPayload,
  requireAdmin,
} from "../../http/auth";
import {
  buildMatchTeamsFromRequests,
  isMatchType,
  MATCH_SESSION_NOT_FOUND_MESSAGE,
  normalizeMatchScores,
  normalizeNullableCourtName,
  normalizeOptionalName,
  normalizeRequestedTeamPlayerIds,
  validateCreateMatchTeams,
} from "../../http/matchTeams";
import {
  loadCompletedMatches,
  hasRatedTournamentFlip,
  recalculateRatingsAfterChange,
} from "../../http/ratingRecalculation";

export const adminMatchesRouter: express.Router = express.Router();

/** 관리자 일괄 등록 요청 본문. 계약(AdminBatchMatchRequest) 밖의 `session` 입력은 400으로 막으려고 받아 둔다 */
type AdminBatchMatchPayload = Partial<AdminBatchMatchRequest> & {
  session?: unknown;
};

type AdminMatchMetadataUpdateRequest = {
  name?: unknown;
  sessionId?: unknown;
  location?: unknown;
  courtName?: unknown;
  matchStartsAt?: unknown;
};

type AdminBulkMatchMetadataUpdateRequest =
  AdminMatchMetadataUpdateRequest & {
    matchIds?: unknown;
  };

const normalizeMatchStartsAt = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("경기 예정 일시가 필요합니다.");
  }
  const matchStartsAt = new Date(value);
  if (Number.isNaN(matchStartsAt.getTime())) {
    throw new Error("유효한 경기 예정 일시가 필요합니다.");
  }
  return matchStartsAt.toISOString();
};

const parseAdminMatchMetadataUpdate = (
  body: AdminMatchMetadataUpdateRequest,
) => {
  const hasName = Object.prototype.hasOwnProperty.call(body, "name");
  const hasSessionId = Object.prototype.hasOwnProperty.call(body, "sessionId");
  const hasLocation = Object.prototype.hasOwnProperty.call(body, "location");
  const hasCourtName = Object.prototype.hasOwnProperty.call(body, "courtName");
  const hasMatchStartsAt = Object.prototype.hasOwnProperty.call(
    body,
    "matchStartsAt",
  );

  if (
    Object.prototype.hasOwnProperty.call(body, "sessionName") ||
    Object.prototype.hasOwnProperty.call(body, "sessionDate") ||
    Object.prototype.hasOwnProperty.call(body, "sessionLocation")
  ) {
    throw new Error("세션 연결은 sessionId로만 변경할 수 있습니다.");
  }
  if (
    !hasName &&
    !hasSessionId &&
    !hasLocation &&
    !hasCourtName &&
    !hasMatchStartsAt
  ) {
    throw new Error("수정할 필드가 없습니다.");
  }
  if (hasSessionId && body.sessionId !== null) {
    if (typeof body.sessionId !== "string" || !isEntityId(body.sessionId, "session")) {
      throw new Error("유효한 세션 ID가 필요합니다.");
    }
  }
  const normalizedSessionId: string | null | undefined = hasSessionId
    ? body.sessionId === null
      ? null
      : (body.sessionId as string)
    : undefined;
  const normalizedCourtName = hasCourtName
    ? normalizeNullableCourtName(body.courtName)
    : undefined;
  const normalizedLocation = hasLocation
    ? normalizeOptionalName(body.location)
    : undefined;
  if (hasLocation && !normalizedLocation) {
    throw new Error("매치 장소를 입력해주세요.");
  }
  const normalizedMatchStartsAt = hasMatchStartsAt
    ? normalizeMatchStartsAt(body.matchStartsAt)
    : undefined;

  return {
    ...(hasName ? { name: normalizeOptionalName(body.name) ?? null } : {}),
    ...(hasSessionId ? { sessionId: normalizedSessionId } : {}),
    ...(hasLocation ? { location: normalizedLocation } : {}),
    ...(hasCourtName ? { courtName: normalizedCourtName } : {}),
    ...(hasMatchStartsAt ? { matchStartsAt: normalizedMatchStartsAt } : {}),
  };
};

const ADMIN_BATCH_RATING_RECALCULATION_FAILURE_MESSAGE =
  "경기는 저장됐지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요.";

const ADMIN_METADATA_RATING_RECALCULATION_FAILURE_MESSAGE =
  "경기 정보는 바꿨지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요.";

const ADMIN_DELETE_RATING_RECALCULATION_FAILURE_MESSAGE =
  "경기는 지웠지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요.";

/**
 * 요청 안에서 시각(초 단위)이 겹치는 경기를 입력 순서대로 1초씩 뒤로 민다.
 * 첫 경기는 입력 시각 그대로이고, 민 시각이 다른 경기와 또 겹치면 겹치지 않을 때까지 더 민다.
 * 저장 시각이 초 단위라 같은 시각이면 재계산·연승의 순서 기준이 서로 달라지기 때문이다.
 */
const spreadSameSecondStartTimes = (startTimes: Date[]) => {
  const usedSeconds = new Set<number>();
  return startTimes.map((startsAt) => {
    let seconds = Math.floor(startsAt.getTime() / 1000);
    if (!usedSeconds.has(seconds)) {
      usedSeconds.add(seconds);
      return startsAt;
    }
    while (usedSeconds.has(seconds)) {
      seconds += 1;
    }
    usedSeconds.add(seconds);
    return new Date(seconds * 1000);
  });
};

adminMatchesRouter.post("/api/admin/matches/batch", requireAdmin, async (req, res) => {
  let createdMatches: Match[];
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const {
      matches: payloadMatches,
      sessionId: requestedSessionId,
      session: requestedSession,
      ratingExcluded: requestedRatingExcluded,
    } = (req.body ?? {}) as AdminBatchMatchPayload;
    if (!Array.isArray(payloadMatches) || payloadMatches.length === 0) {
      return res.status(400).json({ error: "한 개 이상의 경기가 필요합니다." });
    }
    if (
      requestedRatingExcluded !== undefined &&
      typeof requestedRatingExcluded !== "boolean"
    ) {
      return res
        .status(400)
        .json({ error: "평점 반영 여부는 true나 false여야 해요." });
    }

    if (requestedSession !== undefined) {
      return res
        .status(400)
        .json({ error: "세션은 sessionId로 지정해 주세요." });
    }

    let commonSession: Session | undefined;
    if (requestedSessionId != null) {
      const existingSession =
        typeof requestedSessionId === "string"
          ? await matchRepository.findSessionById(requestedSessionId)
          : undefined;
      if (!existingSession) {
        return res.status(400).json({ error: MATCH_SESSION_NOT_FOUND_MESSAGE });
      }
      commonSession = {
        id: existingSession.id,
        name: existingSession.name,
        date: existingSession.date,
        location: existingSession.location,
      };
    }

    const createdBy = await authService.getPlayerById(decoded.playerId);
    if (!createdBy || createdBy.status !== "active") {
      return res
        .status(403)
        .json({ error: "유효한 관리자 계정이 필요합니다." });
    }

    const allPlayers = await authService.getAllPlayers();
    const availablePlayers = allPlayers.filter(
      (candidate) => candidate.status === "active",
    );
    const playersById = new Map<string, Player>(
      availablePlayers.map((player) => [player.id, player]),
    );
    const now = new Date();
    const validatedMatches = payloadMatches.map((requestedMatch, index) => {
      const label = `${index + 1}번째 경기`;
      const {
        name,
        type,
        teams,
        location,
        courtName,
        matchStartsAt,
        scores,
      } =
        requestedMatch;

      if (!isMatchType(type)) {
        throw new Error(`${label}: 유효한 매치 타입이 필요합니다.`);
      }

      if (!teams || teams.length !== 2) {
        throw new Error(`${label}: 두 팀 구성이 필요합니다.`);
      }

      const normalizedLocation = normalizeOptionalName(location);
      if (!normalizedLocation) {
        throw new Error(`${label}: 장소를 입력해주세요.`);
      }

      const flatPlayerIds = normalizeRequestedTeamPlayerIds(teams);
      if (flatPlayerIds.length === 0) {
        throw new Error(`${label}: 참가자를 선택해주세요.`);
      }

      const matchTeams = buildMatchTeamsFromRequests(teams, playersById);
      if (
        !validateCreateMatchTeams(type, [
          matchTeams[0].players,
          matchTeams[1].players,
        ])
      ) {
        throw new Error(
          `${label}: ${matchTypeLabels[type]}에 맞는 유효한 팀 구성이 필요합니다.`,
        );
      }

      const matchStartsAtDate = matchStartsAt
        ? new Date(matchStartsAt)
        : now;
      if (Number.isNaN(matchStartsAtDate.getTime())) {
        throw new Error(`${label}: 유효한 매치 시작 시간이 필요합니다.`);
      }
      if (matchStartsAtDate.getTime() > now.getTime()) {
        throw new Error(`${label}: 미래 시각 경기는 등록할 수 없어요.`);
      }

      return {
        name: normalizeOptionalName(name),
        type,
        teams: matchTeams,
        scores: normalizeMatchScores(scores),
        location: normalizedLocation,
        courtName: normalizeNullableCourtName(courtName) ?? undefined,
        matchStartsAt: matchStartsAtDate,
      };
    });

    const startTimes = spreadSameSecondStartTimes(
      validatedMatches.map((match) => match.matchStartsAt),
    );
    const matchesToCreate = validatedMatches.map((match, index) => {
      const startsAt = startTimes[index]!;
      return {
        ...match,
        session: commonSession,
        source: "admin_created_result" as const,
        creatorPlayerId: createdBy.id,
        status: "completed" as const,
        resultSubmittedByPlayerId: createdBy.id,
        resultSubmittedAt: startsAt,
        matchStartsAt: startsAt,
        completedAt: startsAt,
        // 게스트가 낀 경기는 관리자 선택과 상관없이 미반영이다
        ratingExcluded:
          requestedRatingExcluded === true || hasGuestPlayer(match.teams),
      };
    });

    // 세션 유무와 상관없이 한 트랜잭션으로 저장한다. 세션이 있으면 팀 선수를 세션 참여자로 넣는다.
    createdMatches = await matchRepository.createCompletedBatch(matchesToCreate);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }

  // 과거 시각 경기를 지금 평점 위에 더하면 이후 전체 재계산과 결과가 달라지므로 처음부터 다시 계산한다.
  // 경기는 이미 저장됐으므로 실패는 500으로 알려 관리자가 같은 경기를 다시 넣지 않게 한다.
  try {
    const recalculation = await authService.recalculateDuprRatings(
      loadCompletedMatches,
      {
        source: "manual_recalculation",
        sourceLogId: `admin-match-batch-${Date.now()}-${randomUUID()}`,
        perMatchLogs: true,
      },
    );

    const response: AdminBatchMatchResponse = {
      matches: createdMatches,
      createdCount: createdMatches.length,
      completedMatchCount: createdMatches.length,
      changedPlayerCount: recalculation.changedPlayerCount,
      ratingChangeLogs: recalculation.ratingChangeLogs,
    };
    res.status(201).json(response);
  } catch (err) {
    console.error("[ADMIN] 일괄 등록 평점 재계산 실패", err);
    res
      .status(500)
      .json({ error: ADMIN_BATCH_RATING_RECALCULATION_FAILURE_MESSAGE });
  }
});

adminMatchesRouter.get("/api/admin/matches", requireAdmin, async (_req, res) => {
  try {
    const result = await matchRepository.findAll(0, 10000, undefined, {
      includeScheduled: true,
    });
    res.json(result.matches);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

adminMatchesRouter.get(
  "/api/admin/match-deletion-logs",
  requireAdmin,
  async (_req, res) => {
    try {
      const [logs, allPlayers] = await Promise.all([
        matchRepository.findDeletionLogs(),
        authService.getAllPlayers(),
      ]);
      const usernameById = new Map(
        allPlayers.map((player) => [player.id, player.username]),
      );
      const response: AdminMatchDeletionLogsResponse = {
        logs: logs.map((log) => ({
          ...log,
          deletedByUsername: usernameById.get(log.deletedByPlayerId) ?? null,
        })),
      };
      res.json(response);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  },
);

adminMatchesRouter.get("/api/admin/match-edit-logs", requireAdmin, async (_req, res) => {
  try {
    const [logs, allPlayers] = await Promise.all([
      matchRepository.findEditLogs(),
      authService.getAllPlayers(),
    ]);
    const usernameById = new Map(
      allPlayers.map((player) => [player.id, player.username]),
    );
    const response: AdminMatchEditLogsResponse = {
      logs: logs.map((log) => ({
        ...log,
        editedByUsername: usernameById.get(log.editedByPlayerId) ?? null,
      })),
    };
    res.json(response);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

adminMatchesRouter.get(
  "/api/admin/diagnostics/timestamp-units",
  requireAdmin,
  async (_req, res) => {
    try {
      res.json(await matchRepository.getTimestampUnitAudit());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  },
);

adminMatchesRouter.patch("/api/admin/matches/bulk-metadata", requireAdmin, async (req, res) => {
  try {
    const body = req.body as AdminBulkMatchMetadataUpdateRequest;
    const matchIds = Array.isArray(body.matchIds)
      ? [...new Set(body.matchIds.filter((matchId): matchId is string =>
          typeof matchId === "string" && matchId.trim().length > 0,
        ))]
      : [];
    if (!matchIds.length) {
      return res.status(400).json({ error: "수정할 매치를 선택해주세요." });
    }

    const update = parseAdminMatchMetadataUpdate(body);
    // 세션 연결을 바꾸면 바꾸기 전 경기로 대회 경기 여부가 바뀌었는지 본다
    const before =
      update.sessionId !== undefined
        ? await matchRepository.findByIds(matchIds)
        : [];
    const matches = [];
    for (const matchId of matchIds) {
      // 세션에 연결하면 저장소가 경기마다 같은 트랜잭션에서 선수를 세션 참여자로 넣는다. 연결 해제(null)는 참여자를 그대로 둔다.
      const match = await matchRepository.updateMetadata(matchId, update);
      if (!match) {
        return res.status(404).json({ error: `매치를 찾을 수 없습니다: ${matchId}` });
      }
      matches.push(match);
    }

    // 대회 세션 경기는 K-factor가 고정이라, 평점 반영 완료 경기가 대회 세션에 들어가거나 빠지면 평점을 다시 계산한다
    if (update.sessionId !== undefined && hasRatedTournamentFlip(before, matches)) {
      try {
        await recalculateRatingsAfterChange(matchIds[0]!, "admin-match-session-link");
      } catch (error) {
        console.error("[ADMIN] 경기 세션 연결 변경 평점 재계산 실패", error);
        return res
          .status(500)
          .json({ error: ADMIN_METADATA_RATING_RECALCULATION_FAILURE_MESSAGE });
      }
    }

    res.json({ matches });
  } catch (err) {
    if (err instanceof MatchRepositoryError && err.status === 404) {
      return res.status(404).json({ error: err.message });
    }
    res.status(400).json({ error: (err as Error).message });
  }
});

const MATCH_STATUS_VALUES: readonly MatchStatus[] = [
  "scheduled",
  "created",
  "completed",
  "cancelled",
];

const isMatchStatus = (value: unknown): value is MatchStatus =>
  typeof value === "string" &&
  (MATCH_STATUS_VALUES as readonly string[]).includes(value);

adminMatchesRouter.delete(
  "/api/admin/matches/:matchId",
  requireAdmin,
  async (req, res) => {
    const matchId = req.params.matchId;
    let deletedStatus: string;
    try {
      const decoded = await getAuthPayload(req, res);
      if (!decoded) {
        return;
      }

      const rawExpectedStatus = req.query.expectedStatus;
      if (
        rawExpectedStatus !== undefined &&
        !isMatchStatus(rawExpectedStatus)
      ) {
        return res
          .status(400)
          .json({ error: "expectedStatus가 올바른 경기 상태가 아닙니다." });
      }

      // expectedStatus를 주면 잠근 행의 상태가 같을 때만 지운다(대진 패널의 예정 경기 삭제)
      const deleted = await matchRepository.deleteRecorded(matchId, {
        deletedByPlayerId: decoded.playerId,
        deletedByAdmin: true,
        expectedStatus: rawExpectedStatus,
      });
      deletedStatus = deleted.status;
    } catch (err) {
      if (
        err instanceof MatchRepositoryError &&
        (err.status === 404 || err.status === 409)
      ) {
        return res.status(err.status).json({ error: err.message });
      }
      return res.status(400).json({ error: (err as Error).message });
    }

    // 삭제는 이미 커밋됐으므로 재계산 실패는 삭제 실패와 나눠 500으로 알린다
    try {
      const recalculation =
        deletedStatus === "completed"
          ? await recalculateRatingsAfterChange(
              matchId,
              "admin-match-delete",
            )
          : EMPTY_DUPR_RECALCULATION_SUMMARY;

      res.json({ deletedMatchId: matchId, ...recalculation });
    } catch (err) {
      console.error("[ADMIN] 경기 삭제 후 평점 재계산 실패", matchId, err);
      res
        .status(500)
        .json({ error: ADMIN_DELETE_RATING_RECALCULATION_FAILURE_MESSAGE });
    }
  },
);

const EMPTY_DUPR_RECALCULATION_SUMMARY: DuprRecalculationSummary = {
  ratingChangeLogs: [],
  perMatchLogs: [],
  changedPlayerCount: 0,
  restoredMatchDuprSnapshotCount: 0,
  restoredMatchDuprSnapshotMatchCount: 0,
  perMatchLogCount: 0,
};
