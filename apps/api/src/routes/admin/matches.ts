import express from "express";
import {
  hasGuestPlayer,
  matchTypeLabels,
  type Session,
  type AdminBatchMatchRequest,
  type AdminBatchMatchResponse,
  type AdminMatchDeletionLogsResponse,
  type AdminMatchEditLogsResponse,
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
  recalculateRatingsAfterMatchDelete,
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

adminMatchesRouter.post("/api/admin/matches/batch", requireAdmin, async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const {
      matches: payloadMatches,
      sessionId: requestedSessionId,
      session: requestedSession,
    } = (req.body ?? {}) as AdminBatchMatchPayload;
    if (!Array.isArray(payloadMatches) || payloadMatches.length === 0) {
      return res.status(400).json({ error: "한 개 이상의 경기가 필요합니다." });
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
    const matchesToCreate = payloadMatches.map((requestedMatch, index) => {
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
        : new Date();
      if (Number.isNaN(matchStartsAtDate.getTime())) {
        throw new Error(`${label}: 유효한 매치 시작 시간이 필요합니다.`);
      }

      const normalizedScores = normalizeMatchScores(scores);

      return {
        name: normalizeOptionalName(name),
        session: commonSession,
        type,
        source: "admin_created_result" as const,
        creatorPlayerId: createdBy.id,
        status: "completed" as const,
        teams: matchTeams,
        scores: normalizedScores,
        resultSubmittedByPlayerId: createdBy.id,
        resultSubmittedAt: matchStartsAtDate,
        location: normalizedLocation,
        courtName: normalizeNullableCourtName(courtName) ?? undefined,
        matchStartsAt: matchStartsAtDate,
        completedAt: matchStartsAtDate,
        ratingExcluded: hasGuestPlayer(matchTeams),
      };
    });

    // 세션이 있으면 저장소가 경기 저장과 같은 트랜잭션에서 팀 선수를 세션 참여자로 넣는다.
    const createdMatches = commonSession
      ? await matchRepository.createCompletedBatch(matchesToCreate)
      : await Promise.all(matchesToCreate.map((match) => matchRepository.create(match)));
    const ratingResult = await authService.applyMatchResultsToRatings(createdMatches);
    const { ratingChangeLogs, changedPlayerCount } = ratingResult;

    const response: AdminBatchMatchResponse = {
      matches: createdMatches,
      createdCount: createdMatches.length,
      completedMatchCount: createdMatches.length,
      changedPlayerCount,
      ratingChangeLogs,
    };
    res.status(201).json(response);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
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
    const matches = [];
    for (const matchId of matchIds) {
      // 세션에 연결하면 저장소가 경기마다 같은 트랜잭션에서 선수를 세션 참여자로 넣는다. 연결 해제(null)는 참여자를 그대로 둔다.
      const match = await matchRepository.updateMetadata(matchId, update);
      if (!match) {
        return res.status(404).json({ error: `매치를 찾을 수 없습니다: ${matchId}` });
      }
      matches.push(match);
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

      const matchId = req.params.matchId;
      // expectedStatus를 주면 잠근 행의 상태가 같을 때만 지운다(대진 패널의 예정 경기 삭제)
      const deleted = await matchRepository.deleteRecorded(matchId, {
        deletedByPlayerId: decoded.playerId,
        deletedByAdmin: true,
        expectedStatus: rawExpectedStatus,
      });
      const recalculation =
        deleted.status === "completed"
          ? await recalculateRatingsAfterMatchDelete(
              matchId,
              "admin-match-delete",
            )
          : EMPTY_DUPR_RECALCULATION_SUMMARY;

      res.json({ deletedMatchId: matchId, ...recalculation });
    } catch (err) {
      if (
        err instanceof MatchRepositoryError &&
        (err.status === 404 || err.status === 409)
      ) {
        return res.status(err.status).json({ error: err.message });
      }
      res.status(400).json({ error: (err as Error).message });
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
