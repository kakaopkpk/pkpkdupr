import express from "express";
import { isEntityId } from "@pkpkdupr/shared/entityId";
import type {
  PendingSessionPraisesResponse,
  SessionPraiseRequest,
  SessionPraiseResponse,
} from "@pkpkdupr/shared/sessionPraise";
import {
  buildSessionPraiseResponse,
  findPendingSessionPraises,
} from "../services/SessionPraiseService";
import type { RankingSession } from "../services/RankingService";
import { matchRepository } from "../appContext";
import { getAuthPayload } from "../http/auth";
import {
  loadRankingSource,
  RankingRequestError,
  sendRankingFailure,
} from "../http/rankingRequests";

export const sessionPraiseRouter: express.Router = express.Router();

/** 세션 칭찬 요청의 세션: id 형식 오류 400, 없으면 404 */
const findPraiseSession = (
  sessions: RankingSession[],
  sessionId: string,
): RankingSession => {
  if (!isEntityId(sessionId, "session")) {
    throw new RankingRequestError("유효한 세션 ID가 필요합니다.", 400);
  }
  const session = sessions.find((candidate) => candidate.id === sessionId);
  if (!session) {
    throw new RankingRequestError("세션을 찾을 수 없습니다.", 404);
  }
  return session;
};

sessionPraiseRouter.get("/api/match-sessions/:sessionId/praise", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }
    const { context, sessions } = await loadRankingSource();
    const session = findPraiseSession(sessions, req.params.sessionId);
    const response: SessionPraiseResponse = buildSessionPraiseResponse(
      context,
      session,
      decoded.playerId,
      new Date(),
    );
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

sessionPraiseRouter.post("/api/match-sessions/:sessionId/praise", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }
    const body = req.body as Partial<SessionPraiseRequest> | undefined;
    const targetPlayerId =
      typeof body?.targetPlayerId === "string" ? body.targetPlayerId : "";
    const { context, sessions } = await loadRankingSource();
    const session = findPraiseSession(sessions, req.params.sessionId);
    const now = new Date();
    const current = buildSessionPraiseResponse(
      context,
      session,
      decoded.playerId,
      now,
    );
    if (current.status !== "open" || current.candidates.length === 0) {
      throw new RankingRequestError("지금은 칭찬할 수 없어요.", 409);
    }
    if (
      !current.candidates.some(
        (candidate) => candidate.player.id === targetPlayerId,
      )
    ) {
      throw new RankingRequestError("칭찬 후보가 아니에요.", 400);
    }
    const praise = {
      sessionId: session.id,
      voterPlayerId: decoded.playerId,
      targetPlayerId,
    };
    if (
      current.myTargetPlayerId ||
      !(await matchRepository.createSessionPraise(praise, now))
    ) {
      throw new RankingRequestError("이미 칭찬했어요.", 409);
    }
    // 후보는 칭찬 수와 무관하므로 저장 전 계산에 방금 칭찬만 더해 돌려준다
    const response: SessionPraiseResponse = {
      ...current,
      candidates: current.candidates.map((candidate) =>
        candidate.player.id === targetPlayerId
          ? { ...candidate, praiseCount: candidate.praiseCount + 1 }
          : candidate,
      ),
      myTargetPlayerId: targetPlayerId,
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

sessionPraiseRouter.get("/api/me/session-praises/pending", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }
    const { context, sessions } = await loadRankingSource();
    const response: PendingSessionPraisesResponse = {
      items: findPendingSessionPraises(
        context,
        sessions,
        decoded.playerId,
        new Date(),
      ),
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});
