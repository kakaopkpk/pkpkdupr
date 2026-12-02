import express from "express";
import type {
  MemberListPlayer,
} from "@pkpkdupr/shared/player";
import {
  attachMatchRatingChanges,
  groupRatingChangeLogsByMatchId,
  PROFILE_RATING_TREND_WINDOW_DAYS,
  selectRatingTrendWindow,
} from "../services/PlayerRatingChartProjectionService";
import {
  buildPeakRating,
  buildPlayerProfileSummary,
} from "../services/PlayerProfileSummaryService";
import {
  findEndedSessions,
  toContextAchievementMatches,
} from "../services/RankingService";
import {
  authService,
  matchRepository,
  playerRatingChartProjectionService,
} from "../appContext";
import {
  getAuthPayload,
} from "../http/auth";
import {
  loadRankingSource,
} from "../http/rankingRequests";

export const playersRouter: express.Router = express.Router();

playersRouter.get("/api/players", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const [players, lastPlayedAtByPlayerId] = await Promise.all([
      authService.getPublicPlayers(),
      matchRepository.getLastPlayedAtByPlayerId(),
    ]);
    const memberList: MemberListPlayer[] = players.map((player) => ({
      ...player,
      lastPlayedAt: lastPlayedAtByPlayerId[player.id] ?? null,
    }));
    res.json(memberList);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

playersRouter.get("/api/players/:playerId/profile-summary", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const playerId = req.params.playerId;
    const viewerPlayerId = decoded.playerId;
    // 회원 목록(active만)에 없는 비활성 회원도 이름·상태를 보이도록 요약에 함께 싣는다.
    // 없는 회원이면 평점 차트 projection을 만들기 전에 끝낸다
    const player = await authService.getPlayerById(playerId);
    if (!player) {
      return res.status(404).json({ error: "사용자를 찾을 수 없습니다." });
    }
    const now = new Date();
    const [result, ratingChangeLogs, viewerRatingChangeLogs, projection, rankingSource] =
      await Promise.all([
        matchRepository.findByPlayerId(playerId, 0, 10_000),
        matchRepository.getPlayerRatingChangeLogs(playerId),
        // 상대 전적의 "상대가 바꾼 내 평점"용. 본인 프로필이면 필요 없다
        viewerPlayerId === playerId
          ? Promise.resolve([])
          : matchRepository.getPlayerRatingChangeLogs(viewerPlayerId),
        playerRatingChartProjectionService.getOrRebuild(playerId),
        // 무패 세션·세션 지배자(세션 만료)·연승 저지·환영 인사·개근상 업적은 전체 원천이 필요해 함께 읽는다.
        // 실패해도 요약은 돌려주고 업적은 이 회원 경기로만 계산한다.
        loadRankingSource().catch((err) => {
          console.error("[PROFILE] 업적 원천 조회 실패", playerId, err);
          return null;
        }),
      ]);
    const matches = attachMatchRatingChanges(result.matches, ratingChangeLogs);
    const endedSessions = rankingSource
      ? findEndedSessions(rankingSource.context, rankingSource.sessions, now)
      : undefined;
    res.json({
      player,
      peakRating: buildPeakRating(ratingChangeLogs, player.duprRating),
      ...buildPlayerProfileSummary(
        matches,
        playerId,
        selectRatingTrendWindow(
          projection.history,
          PROFILE_RATING_TREND_WINDOW_DAYS,
        ),
        viewerPlayerId,
        now,
        endedSessions,
        groupRatingChangeLogsByMatchId(viewerRatingChangeLogs),
        rankingSource
          ? toContextAchievementMatches(rankingSource.context)
          : undefined,
      ),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
