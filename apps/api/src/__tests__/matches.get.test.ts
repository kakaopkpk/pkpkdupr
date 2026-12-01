import type { Match, MatchFeedItem } from "@pkpkdupr/shared/match";
import type { Player, PlayerRatingChangeLog } from "@pkpkdupr/shared/player";
import request from "supertest";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { db } from "../db";
import { app } from "../index";
import { MatchRepository } from "../repositories/MatchRepository";
import {
  AuthService,
  type AuthenticatedSession,
} from "../services/AuthService";
import { PlayerRatingChartProjectionService } from "../services/PlayerRatingChartProjectionService";

const now = new Date("2026-07-14T10:00:00.000Z");
const player: Player = {
  isGuest: false,
  id: "player-001",
  username: "player",
  gender: "M",
  status: "active",
  duprRating: null,
  createdAt: now,
  updatedAt: now,
};
const session: AuthenticatedSession = {
  payload: { playerId: player.id, isAdmin: false },
  player,
  isFirstLogin: false,
};
const match: Match = {
  ratingExcluded: false,
  id: "match-001",
  type: "singles",
  source: "player_created",
  creatorPlayerId: player.id,
  status: "created",
  teams: [
    { id: "team-a", name: "Team A", players: [player] },
    { id: "team-b", name: "Team B", players: [player] },
  ],
  scores: [],
  resultSubmittedByPlayerId: null,
  resultSubmittedAt: null,
  location: "Court TBD",
  matchStartsAt: now,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
};

describe("GET /api/matches/:matchId", () => {
  let cleanupExpired: MockInstance<MatchRepository["cleanupExpired"]>;

  beforeEach(() => {
    cleanupExpired = vi
      .spyOn(MatchRepository.prototype, "cleanupExpired")
      .mockResolvedValue(undefined);
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(session);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue({
      ...player,
      duprRating: { singles: 3.2, doubles: 3 },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("인증된 사용자에게 무변동 레이팅 로그를 포함한 단건 매치를 반환한다", async () => {
    const unchangedRatingLog: PlayerRatingChangeLog = {
      id: "log-unchanged-001",
      playerId: player.id,
      source: "match_completed",
      sourceLogId: `match-completed-${match.id}-${now.getTime()}`,
      previousRating: { singles: 3.0, doubles: 3.0 },
      nextRating: { singles: 3.0, doubles: 3.0 },
      delta: { singles: 0, doubles: 0 },
      createdAt: now,
    };
    vi.spyOn(
      MatchRepository.prototype,
      "findByIdWithRatingChanges",
    ).mockResolvedValue({ match, ratingChanges: [unchangedRatingLog] });

    const response = await request(app)
      .get(`/api/matches/${match.id}`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(cleanupExpired).toHaveBeenCalledTimes(1);
    expect(response.body).toMatchObject({
      id: match.id,
      type: "singles",
      // 완료 경기가 아니면 업적을 계산하지 않는다
      achievements: [],
      ratingChanges: [
        expect.objectContaining({
          previousRating: { singles: 3, doubles: 3 },
          nextRating: { singles: 3, doubles: 3 },
          delta: { singles: 0, doubles: 0 },
        }),
      ],
    });
  });

  it("인증 토큰이 없으면 401을 반환한다", async () => {
    const response = await request(app).get(`/api/matches/${match.id}`);

    expect(response.status).toBe(401);
  });

  it("없는 매치는 404를 반환한다", async () => {
    vi.spyOn(
      MatchRepository.prototype,
      "findByIdWithRatingChanges",
    ).mockResolvedValue(undefined);

    const response = await request(app)
      .get("/api/matches/missing-match")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "매치를 찾을 수 없습니다." });
  });

  it("만료 정리가 실패해도 로그만 남기고 조회는 계속한다", async () => {
    cleanupExpired.mockRestore();
    const deleteExpired = vi
      .spyOn(db.matches, "deleteExpiredInProgressMatchesAndEmptySessions")
      .mockRejectedValue(new Error("cleanup failure"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.spyOn(
      MatchRepository.prototype,
      "findByIdWithRatingChanges",
    ).mockResolvedValue({ match, ratingChanges: [] });

    const response = await request(app)
      .get(`/api/matches/${match.id}`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(deleteExpired).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0]?.[0]).toMatch(/^\[MATCH\]/);
  });

  it("만료 정리는 조회 전에 진행 중 경기·빈 세션 정리를 한 번에 실행한다", async () => {
    cleanupExpired.mockRestore();
    const deleteExpired = vi
      .spyOn(db.matches, "deleteExpiredInProgressMatchesAndEmptySessions")
      .mockResolvedValue({
        deletedMatchCount: 1,
        revertedMatchCount: 0,
        deletedSessionCount: 1,
        deletedSessionIds: [],
      });
    const findByIdWithRatingChanges = vi
      .spyOn(MatchRepository.prototype, "findByIdWithRatingChanges")
      .mockResolvedValue({ match, ratingChanges: [] });

    const response = await request(app)
      .get(`/api/matches/${match.id}`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(deleteExpired).toHaveBeenCalledTimes(1);
    expect(deleteExpired.mock.invocationCallOrder[0]).toBeLessThan(
      findByIdWithRatingChanges.mock.invocationCallOrder[0]!,
    );
  });
});

describe("GET /api/matches", () => {
  beforeEach(() => {
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue(
      undefined,
    );
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(session);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue({
      ...player,
      duprRating: { singles: 3.2, doubles: 3 },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("playerId 쿼리 시 ratingChanges가 포함된 매치 목록을 반환한다", async () => {
    const ratingChangeLog: PlayerRatingChangeLog = {
      id: "log-001",
      playerId: player.id,
      source: "match_completed",
      sourceLogId: `match-completed-${match.id}-${now.getTime()}`,
      previousRating: { singles: 3.0, doubles: 3.0 },
      nextRating: { singles: 3.1, doubles: 3.0 },
      delta: { singles: 0.1, doubles: 0 },
      createdAt: now,
    };
    const adjustmentLog: PlayerRatingChangeLog = {
      id: "adjustment-001",
      playerId: player.id,
      source: "official_adjustment_recalculation",
      sourceLogId: "official-adjustment-001",
      previousRating: { singles: 3.1, doubles: 3.0 },
      nextRating: { singles: 3.2, doubles: 3.0 },
      delta: { singles: 0.1, doubles: 0 },
      createdAt: now,
    };

    vi.spyOn(MatchRepository.prototype, "findByPlayerId").mockResolvedValue({
      matches: [match],
      total: 1,
    });
    vi.spyOn(
      MatchRepository.prototype,
      "getPlayerRatingChangeLogs",
    ).mockResolvedValue([ratingChangeLog, adjustmentLog]);

    const response = await request(app)
      .get(`/api/matches?playerId=${player.id}`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(response.body.matches).toHaveLength(1);
    expect(response.body.matches[0].ratingChanges).toHaveLength(1);
    expect(response.body.matches[0].ratingChanges[0].id).toBe("log-001");
    expect(response.body.ratingAdjustmentLogs).toBeUndefined();
    expect(response.body.ratingHistory).toBeUndefined();
  });

  it("playerId 없이 요청하면 ratingChanges를 포함하지 않는다", async () => {
    vi.spyOn(MatchRepository.prototype, "findAll").mockResolvedValue({
      matches: [match],
      total: 1,
    });

    const response = await request(app)
      .get("/api/matches")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(response.body.matches[0].ratingChanges).toBeUndefined();
  });

  describe("category 필터", () => {
    const doublesMatch: Match = {
      ...match,
      id: "match-002",
      type: "mixed-doubles",
    };
    const singlesMatches: Match[] = [
      { ...match, id: "match-003" },
      { ...match, id: "match-004", type: "unrestricted-singles" },
    ];

    beforeEach(() => {
      vi.spyOn(MatchRepository.prototype, "findByPlayerId").mockResolvedValue({
        matches: [singlesMatches[0], doublesMatch, singlesMatches[1]],
        total: 3,
      });
      vi.spyOn(
        MatchRepository.prototype,
        "getPlayerRatingChangeLogs",
      ).mockResolvedValue([]);
    });

    it("분류로 거르고 total도 필터 기준으로 센다", async () => {
      const response = await request(app)
        .get(`/api/matches?playerId=${player.id}&category=singles&limit=1`)
        .set("Authorization", "Bearer test-token");

      expect(response.status).toBe(200);
      expect(response.body.total).toBe(2);
      expect(response.body.matches.map((item: Match) => item.id)).toEqual([
        "match-003",
      ]);

      const nextPage = await request(app)
        .get(
          `/api/matches?playerId=${player.id}&category=singles&limit=1&page=1`,
        )
        .set("Authorization", "Bearer test-token");
      expect(nextPage.body.matches.map((item: Match) => item.id)).toEqual([
        "match-004",
      ]);

      const doubles = await request(app)
        .get(`/api/matches?playerId=${player.id}&category=doubles`)
        .set("Authorization", "Bearer test-token");
      expect(doubles.body.total).toBe(1);
      expect(doubles.body.matches[0].id).toBe("match-002");
    });

    it("category 값이 틀리면 400이다", async () => {
      const response = await request(app)
        .get(`/api/matches?playerId=${player.id}&category=mixed`)
        .set("Authorization", "Bearer test-token");

      expect(response.status).toBe(400);
    });

    it("playerId 없이 category만 주면 400이다", async () => {
      const response = await request(app)
        .get("/api/matches?category=singles")
        .set("Authorization", "Bearer test-token");

      expect(response.status).toBe(400);
    });
  });
});

describe("GET /api/players/:playerId/profile-summary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(session);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockImplementation(
      async (playerId: string) => ({ ...player, id: playerId }),
    );
  });

  /** 경기·평점 기록이 없는 회원의 요약 원천 */
  const mockEmptySummarySource = () => {
    vi.spyOn(MatchRepository.prototype, "findByPlayerId").mockResolvedValue({
      matches: [],
      total: 0,
    });
    vi.spyOn(
      MatchRepository.prototype,
      "getPlayerRatingChangeLogs",
    ).mockResolvedValue([]);
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "getAllRatingChangeLogs",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findCompletedMatchOutcomes",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findSessionsWithParticipantIds",
    ).mockResolvedValue([]);
    vi.spyOn(
      PlayerRatingChartProjectionService.prototype,
      "getOrRebuild",
    ).mockResolvedValue({
      history: { singles: [], doubles: [] },
      generatedAt: now,
    });
  };

  it("비활성 회원이면 status가 inactive인 회원 정보를 함께 돌려준다", async () => {
    const inactive: Player = {
      ...player,
      id: "player-inactive",
      username: "judy.do",
      status: "inactive",
    };
    vi.mocked(AuthService.prototype.getPlayerById).mockResolvedValue(inactive);
    mockEmptySummarySource();

    const response = await request(app)
      .get(`/api/players/${inactive.id}/profile-summary`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(response.body.player).toMatchObject({
      id: inactive.id,
      username: "judy.do",
      status: "inactive",
    });
  });

  it("없는 회원이면 404다", async () => {
    vi.mocked(AuthService.prototype.getPlayerById).mockResolvedValue(undefined);
    mockEmptySummarySource();

    const response = await request(app)
      .get("/api/players/unknown/profile-summary")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(404);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("압축된 평점 projection과 프로필 요약만 반환한다", async () => {
    const completedMatch: Match = {
      ...match,
      status: "completed",
      scores: [{ scoreA: 11, scoreB: 8 }],
      completedAt: now,
    };
    const ratingChangeLog: PlayerRatingChangeLog = {
      id: "log-summary-001",
      playerId: player.id,
      source: "match_completed",
      sourceLogId: `match-completed-${completedMatch.id}-${now.getTime()}`,
      previousRating: { singles: 3, doubles: 3 },
      nextRating: { singles: 3.1, doubles: 3 },
      delta: { singles: 0.1, doubles: 0 },
      createdAt: now,
    };
    vi.spyOn(MatchRepository.prototype, "findByPlayerId").mockResolvedValue({
      matches: [completedMatch],
      total: 1,
    });
    vi.spyOn(
      MatchRepository.prototype,
      "getPlayerRatingChangeLogs",
    ).mockResolvedValue([ratingChangeLog]);
    // 세션 지배자 업적 계산용 전체 원천. 세션이 없으면 지배자도 없다.
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "getAllRatingChangeLogs",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findCompletedMatchOutcomes",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findSessionsWithParticipantIds",
    ).mockResolvedValue([]);
    vi.spyOn(
      PlayerRatingChartProjectionService.prototype,
      "getOrRebuild",
    ).mockResolvedValue({
      history: {
        singles: [
          { rating: 3.1, source: "current", createdAt: now },
        ],
        doubles: [],
      },
      generatedAt: now,
    });

    const response = await request(app)
      .get(`/api/players/${player.id}/profile-summary`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      player: { id: player.id, username: player.username, status: "active" },
      matchStats: {
        singles: { matchWins: 1, matchLosses: 0, setWins: 1, setLosses: 0 },
      },
      ratingDelta: {
        singles: {
          last7Days: 0.1,
          last30Days: 0.1,
          last90Days: 0.1,
          last7DaysMatchCount: 1,
        },
      },
      partners: [],
      // 요청자가 대상 본인이라 상대 전적이 없다.
      headToHead: null,
      ratingHistory: {
        singles: [expect.objectContaining({ rating: 3.1, source: "current" })],
      },
    });
    expect(response.body.recentMatches).toHaveLength(1);
    expect(response.body).not.toHaveProperty("matches");
  });
  it("다른 회원 프로필이면 요청자 평점 로그로 상대 전적의 평점 변화를 더한다", async () => {
    const opponent: Player = { ...player, id: "player-002", username: "rival" };
    // 상대(opponent)가 요청자(player)를 단식에서 이긴 경기
    const completedMatch: Match = {
      ...match,
      status: "completed",
      teams: [
        { id: "team-a", name: "Team A", players: [opponent] },
        { id: "team-b", name: "Team B", players: [player] },
      ],
      scores: [{ scoreA: 11, scoreB: 8 }],
      completedAt: now,
    };
    const logFor = (playerId: string, singles: number): PlayerRatingChangeLog => ({
      id: `log-${playerId}`,
      playerId,
      source: "match_completed",
      sourceLogId: `match-completed-${completedMatch.id}-${now.getTime()}`,
      previousRating: { singles: 3, doubles: 3 },
      nextRating: { singles: 3 + singles, doubles: 3 },
      delta: { singles, doubles: 0 },
      createdAt: now,
    });
    vi.spyOn(MatchRepository.prototype, "findByPlayerId").mockResolvedValue({
      matches: [completedMatch],
      total: 1,
    });
    vi.spyOn(
      MatchRepository.prototype,
      "getPlayerRatingChangeLogs",
    ).mockImplementation(async (playerId: string) => [
      logFor(playerId, playerId === opponent.id ? 0.04 : -0.04),
    ]);
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "getAllRatingChangeLogs",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findCompletedMatchOutcomes",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findSessionsWithParticipantIds",
    ).mockResolvedValue([]);
    vi.spyOn(
      PlayerRatingChartProjectionService.prototype,
      "getOrRebuild",
    ).mockResolvedValue({
      history: { singles: [], doubles: [] },
      generatedAt: now,
    });

    const response = await request(app)
      .get(`/api/players/${opponent.id}/profile-summary`)
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(response.body.headToHead).toEqual({
      singles: { matchCount: 1, wins: 0, losses: 1, ratingDelta: -0.04 },
      doubles: { matchCount: 0, wins: 0, losses: 0, ratingDelta: 0 },
    });
    // 대상 회원 자신의 평점 변화·경기 평점 변화에는 요청자 로그가 섞이지 않는다
    expect(response.body.ratingDelta.singles.last7Days).toBeCloseTo(0.04);
    expect(
      response.body.recentMatches[0].ratingChanges.map(
        (log: PlayerRatingChangeLog) => log.playerId,
      ),
    ).toEqual([opponent.id]);
  });
});

describe("GET /api/match-feed", () => {
  beforeEach(() => {
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue(
      undefined,
    );
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("세션 요약과 세션이 없는 경기를 카드 단위 피드로 반환한다", async () => {
    const sessionMatch: Match = {
      ...match,
      id: "match-session-001",
      session: {
        id: "Ssessn01",
        name: "토요 오전 세션",
        date: now,
        location: "PKELO Court A",
      },
    };
    const feedItems: MatchFeedItem[] = [
      {
        kind: "session",
        session: {
          id: "Ssessn01",
          name: "토요 오전 세션",
          date: now,
          location: "PKELO Court A",
          status: "completed",
          matchCount: 2,
          participants: [
            { id: player.id, username: player.username, avatarUrl: "avatar-a" },
            { id: "player-002", username: "other", avatarUrl: "avatar-b" },
          ],
          latestCreatedAt: now,
        },
      },
      { kind: "match", match: { ...match, id: "match-no-session" } },
    ];
    const findFeed = vi
      .spyOn(MatchRepository.prototype, "findFeed")
      .mockResolvedValue({ items: feedItems, total: 2 });

    const response = await request(app)
      .get("/api/match-feed?page=1&limit=10&playerId=player-001")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(findFeed).toHaveBeenCalledWith(1, 10, player.id);
    expect(response.body).toMatchObject({ total: 2 });
    expect(response.body.items).toHaveLength(2);
    expect(response.body.items[0]).toMatchObject({
      kind: "session",
      session: {
        name: "토요 오전 세션",
        status: "completed",
        matchCount: 2,
        participants: [
          { id: player.id, username: player.username },
          { id: "player-002", username: "other" },
        ],
      },
    });
    expect(response.body.items[1]).toMatchObject({
      kind: "match",
      match: { id: "match-no-session" },
    });

    expect(sessionMatch.session?.name).toBe("토요 오전 세션");
  });

  it("인증 토큰이 없으면 401을 반환한다", async () => {
    const response = await request(app).get("/api/match-feed");

    expect(response.status).toBe(401);
  });
});

describe("GET /api/match-sessions/:sessionId/matches", () => {
  let getPlayerRatingChangeLogs: MockInstance<
    MatchRepository["getPlayerRatingChangeLogs"]
  >;

  beforeEach(() => {
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue(
      undefined,
    );
    getPlayerRatingChangeLogs = vi
      .spyOn(MatchRepository.prototype, "getPlayerRatingChangeLogs")
      .mockResolvedValue([]);
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("선택한 세션의 전체 경기를 반환한다", async () => {
    const sessionMatches: Match[] = [
      {
        ...match,
        id: "match-session-001",
        session: {
          id: "Ssessn02",
          name: "토요 세션",
          date: now,
          location: "PKELO Court A",
        },
      },
      {
        ...match,
        id: "match-session-002",
        session: {
          id: "Ssessn02",
          name: "토요 세션",
          date: now,
          location: "PKELO Court A",
        },
      },
    ];
    const findBySession = vi
      .spyOn(MatchRepository.prototype, "findBySession")
      .mockResolvedValue(sessionMatches);

    const response = await request(app)
      .get("/api/match-sessions/Ssessn02/matches")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(findBySession).toHaveBeenCalledWith("Ssessn02");
    expect(response.body.map((item: { id: string }) => item.id)).toEqual([
      "match-session-001",
      "match-session-002",
    ]);
  });

  it("경기마다 요청한 회원의 평점 변경 로그를 붙인다", async () => {
    const ratingChangeLog: PlayerRatingChangeLog = {
      id: "log-001",
      playerId: player.id,
      source: "match_completed",
      sourceLogId: `match-completed-${match.id}-${now.getTime()}`,
      previousRating: { singles: 3.0, doubles: 3.0 },
      nextRating: { singles: 3.1, doubles: 3.0 },
      delta: { singles: 0.1, doubles: 0 },
      createdAt: now,
    };
    vi.spyOn(MatchRepository.prototype, "findBySession").mockResolvedValue([
      match,
      { ...match, id: "match-002" },
    ]);
    getPlayerRatingChangeLogs.mockResolvedValue([ratingChangeLog]);

    const response = await request(app)
      .get("/api/match-sessions/Ssessn02/matches")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(200);
    expect(getPlayerRatingChangeLogs).toHaveBeenCalledWith(player.id);
    expect(
      response.body.map(
        (item: { ratingChanges: { id: string }[] }) =>
          item.ratingChanges.map((change) => change.id),
      ),
    ).toEqual([["log-001"], []]);
  });

  it("세션 식별자가 없거나 유효하지 않으면 400을 반환한다", async () => {
    const response = await request(app)
      .get("/api/match-sessions/invalid/matches")
      .set("Authorization", "Bearer test-token");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: "유효한 세션 ID가 필요합니다.",
    });
  });
});
