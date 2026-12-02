import express from "express";
import { randomUUID } from "crypto";
import type {
  AdminPromoteGuestRequest,
  Player,
  PlayerStatus,
} from "@pkpkdupr/shared/player";
import type {
  AdminRegisterPlayerRequest,
  AdminUpdateUsernameRequest,
} from "@pkpkdupr/shared/auth";
import type {
  AuthenticatedSession,
} from "../../services/AuthService";
import {
  authService,
  matchRepository,
} from "../../appContext";
import {
  getAuthPayload,
  requireAdmin,
  sendAccountRequestFailure,
} from "../../http/auth";
import {
  loadCompletedMatches,
} from "../../http/ratingRecalculation";

export const adminPlayersRouter: express.Router = express.Router();

const playerStatuses: PlayerStatus[] = ["active", "inactive"];
/** 정회원 성별. 게스트만 성별이 없고(null), 정회원 만들기·수정은 성별이 필수다 */
type MemberGender = NonNullable<Player["gender"]>;
const playerGenders: MemberGender[] = ["M", "F"];

const isPlayerGender = (value: unknown): value is MemberGender =>
  typeof value === "string" && playerGenders.includes(value as MemberGender);

adminPlayersRouter.get("/api/admin/players", requireAdmin, async (_req, res) => {
  try {
    const players = await authService.getAdminPlayers();
    res.json(players);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

adminPlayersRouter.delete("/api/admin/players/:playerId", requireAdmin, async (req, res) => {
  const session = res.locals.authSession as AuthenticatedSession;
  try {
    const { sessionIds } = await authService.deletePlayer(
      req.params.playerId,
      session.payload.playerId,
    );
    matchRepository.notifySessionsChanged(sessionIds);
    res.status(204).send();
  } catch (err) {
    sendAccountRequestFailure(res, err);
  }
});

adminPlayersRouter.get("/api/admin/player-creation-logs", requireAdmin, async (_req, res) => {
  try {
    const logs = await authService.getPlayerCreationLogs();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

adminPlayersRouter.get("/api/admin/player-status-logs", requireAdmin, async (_req, res) => {
  try {
    const logs = await authService.getPlayerStatusLogs();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

adminPlayersRouter.patch(
  "/api/admin/players/:playerId/gender",
  requireAdmin,
  async (req, res) => {
    try {
      const decoded = await getAuthPayload(req, res);
      if (!decoded) {
        return;
      }

      const { gender } = req.body as { gender?: unknown };
      if (!isPlayerGender(gender)) {
        return res
          .status(400)
          .json({ error: "gender는 M 또는 F 여야 합니다." });
      }

      const result = await authService.updatePlayerGender(
        req.params.playerId,
        gender,
        decoded.playerId,
      );

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  },
);

adminPlayersRouter.patch(
  "/api/admin/players/:playerId/status",
  requireAdmin,
  async (req, res) => {
    try {
      const decoded = await getAuthPayload(req, res);
      if (!decoded) {
        return;
      }

      const { status } = req.body as { status?: PlayerStatus };
      if (!status || !playerStatuses.includes(status)) {
        return res
          .status(400)
          .json({ error: "status는 active 또는 inactive 여야 합니다." });
      }

      const result = await authService.updatePlayerStatus(
        req.params.playerId,
        status,
        decoded.playerId,
      );

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  },
);

adminPlayersRouter.post("/api/admin/ratings/recalculate", requireAdmin, async (_req, res) => {
  try {
    let completedMatchCount = 0;
    const result = await authService.recalculateDuprRatings(
      async () => {
        const completedMatches = await loadCompletedMatches();
        completedMatchCount = completedMatches.length;
        return completedMatches;
      },
      {
        source: "manual_recalculation",
        sourceLogId: `manual-recalculation-${Date.now()}-${randomUUID()}`,
        perMatchLogs: true,
      },
    );

    res.json({
      ...result,
      completedMatchCount,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

adminPlayersRouter.post(
  "/api/admin/players/:playerId/official-dupr",
  requireAdmin,
  async (req, res) => {
    try {
      const decoded = await getAuthPayload(req, res);
      if (!decoded) {
        return;
      }

      const result = await authService.applyOfficialDuprAdjustment(
        {
          playerId: req.params.playerId,
          changedByPlayerId: decoded.playerId,
          ratings: req.body.ratings,
          confidence: req.body.confidence,
          reason: req.body.reason,
        },
        loadCompletedMatches,
      );

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  },
);

adminPlayersRouter.post(
  "/api/admin/players/:playerId/official-dupr/preview",
  requireAdmin,
  async (req, res) => {
    try {
      const decoded = await getAuthPayload(req, res);
      if (!decoded) {
        return;
      }

      const result = await authService.previewOfficialDuprAdjustment(
        {
          playerId: req.params.playerId,
          changedByPlayerId: decoded.playerId,
          ratings: req.body.ratings,
          confidence: req.body.confidence,
          reason: req.body.reason,
        },
        await loadCompletedMatches(),
      );

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  },
);

adminPlayersRouter.post("/api/admin/register", requireAdmin, async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const { username, gender } = (req.body ?? {}) as Partial<
      Record<keyof AdminRegisterPlayerRequest, unknown>
    >;
    const normalizedUsername =
      typeof username === "string" ? username.trim() : "";
    if (!normalizedUsername || !isPlayerGender(gender)) {
      return res.status(400).json({ error: "username, gender는 필수입니다." });
    }
    const result = await authService.registerAdmin(
      { username: normalizedUsername, gender },
      decoded.playerId,
    );
    res.json(result);
  } catch (err) {
    sendAccountRequestFailure(res, err);
  }
});

adminPlayersRouter.post(
  "/api/admin/players/:playerId/password-reset",
  requireAdmin,
  async (req, res) => {
    try {
      res.json(await authService.resetPlayerPassword(req.params.playerId));
    } catch (err) {
      sendAccountRequestFailure(res, err);
    }
  },
);

adminPlayersRouter.patch(
  "/api/admin/players/:playerId/username",
  requireAdmin,
  async (req, res) => {
    const { username } = (req.body ?? {}) as Partial<
      Record<keyof AdminUpdateUsernameRequest, unknown>
    >;
    if (typeof username !== "string") {
      return res.status(400).json({ error: "username은 필수입니다." });
    }

    try {
      res.json(
        await authService.updatePlayerUsername(req.params.playerId, username),
      );
    } catch (err) {
      sendAccountRequestFailure(res, err);
    }
  },
);

adminPlayersRouter.post(
  "/api/admin/players/:playerId/promote",
  requireAdmin,
  async (req, res) => {
    const { gender } = (req.body ?? {}) as Partial<
      Record<keyof AdminPromoteGuestRequest, unknown>
    >;
    if (!isPlayerGender(gender)) {
      return res.status(400).json({ error: "gender는 M 또는 F 여야 합니다." });
    }

    try {
      res.json(await authService.promoteGuest(req.params.playerId, gender));
    } catch (err) {
      sendAccountRequestFailure(res, err);
    }
  },
);
