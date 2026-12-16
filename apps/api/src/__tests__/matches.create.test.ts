import type { CompletedMatchOutcome } from "@pkpkdupr/db";
import type { ManagedMatchSession, Match } from "@pkpkdupr/shared/match";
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
import { app } from "../index";
import { MatchRepository } from "../repositories/MatchRepository";
import {
  AuthService,
  type AuthenticatedSession,
} from "../services/AuthService";

// 이 파일의 고정 데이터는 업적 기준 시각(2026-11-17 KST) 전 경기라, 업적은 기준 시각 없이 센다.
vi.mock("@pkpkdupr/shared/achievementCountStart", () => ({
  ACHIEVEMENT_COUNT_START: new Date(0),
  // 도전자·연승 저지 등 새 업적 지표는 이 파일에서 검증하지 않으므로 세지 않는다.
  SECOND_ACHIEVEMENT_SET_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
  CHALLENGER_ACHIEVEMENT_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
  TOURNAMENT_ACHIEVEMENT_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
  // 리벤지 업적은 이 파일에서 옛 조건(바로 다음 경기 승리)으로 센다
  REVENGE_MATCH_ACHIEVEMENT_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
}));

const now = new Date("2026-07-08T10:00:00.000Z");

const creator: Player = {
  isGuest: false,
  id: "player-creator",
  username: "creator",
  gender: "M",
  status: "active",
  duprRating: null,
  createdAt: now,
  updatedAt: now,
};

const femaleCreator: Player = {
  isGuest: false,
  id: "player-f-creator",
  username: "female-creator",
  gender: "F",
  status: "active",
  duprRating: null,
  createdAt: now,
  updatedAt: now,
};

const players: Player[] = [
  {
    id: "player-m-1",
    username: "male-1",
    gender: "M",
    status: "active",
    isGuest: false,
    duprRating: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "player-m-2",
    username: "male-2",
    gender: "M",
    status: "active",
    isGuest: false,
    duprRating: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "player-f-1",
    username: "female-1",
    gender: "F",
    status: "active",
    isGuest: false,
    duprRating: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "player-f-2",
    username: "female-2",
    gender: "F",
    status: "active",
    isGuest: false,
    duprRating: null,
    createdAt: now,
    updatedAt: now,
  },
];

const playersById = new Map<string, Player>(
  [creator, ...players].map((player) => [player.id, player]),
);

const buildSession = (player: Player = creator): AuthenticatedSession => ({
  payload: {
    playerId: player.id,
    isAdmin: false,
  },
  player,
  isFirstLogin: false,
});

const buildCreatedMatch = (
  input: Omit<Match, "id" | "createdAt" | "updatedAt"> & { id?: string },
): Match => ({
  id: input.id ?? "match-test-001",
  ...input,
  createdAt: now,
  updatedAt: now,
});

const ratingChangeLog: PlayerRatingChangeLog = {
  id: "log-001",
  playerId: creator.id,
  source: "match_completed",
  sourceLogId: "match-completed-match-test-001-1",
  previousRating: { singles: 3, doubles: 3 },
  nextRating: { singles: 3.1, doubles: 3 },
  delta: { singles: 0.1, doubles: 0 },
  createdAt: now,
};

const buildManagedSession = (
  overrides: Partial<ManagedMatchSession> = {},
): ManagedMatchSession => ({
  id: "Sregular1",
  name: "정기 세션",
  // 2026-11-12(목) 18:00 KST
  date: new Date("2026-11-12T09:00:00.000Z"),
  location: "야탑초등학교",
  participantIds: [],
  matchCount: 0,
  kind: "regular",
  autoCreated: true,
  placementMethod: "manual",
  placementsOverridden: false,
  capacity: null,
  startTime: null,
  endTime: null,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe("POST /api/matches", () => {
  let capturedCreatePayload:
    | (Omit<Match, "id" | "createdAt" | "updatedAt"> & { id?: string })
    | null;
  let applyMatchResult: MockInstance<
    AuthService["applyMatchResultToRatings"]
  >;
  let findOrCreateRegularSession: MockInstance<
    MatchRepository["findOrCreateRegularSession"]
  >;
  let addSessionParticipants: MockInstance<
    MatchRepository["addSessionParticipants"]
  >;
  let findSessionById: MockInstance<MatchRepository["findSessionById"]>;
  let findCompletedMatchOutcomes: MockInstance<
    MatchRepository["findCompletedMatchOutcomes"]
  >;

  beforeEach(() => {
    capturedCreatePayload = null;
    findCompletedMatchOutcomes = vi
      .spyOn(MatchRepository.prototype, "findCompletedMatchOutcomes")
      .mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "getPlayerRatingChangeLogs",
    ).mockResolvedValue([]);
    // 새 업적을 받은 참가자의 업적 점수 합은 랭킹 원천(회원·평점 로그·세션)으로 계산한다
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "getAllRatingChangeLogs",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findSessionsWithParticipantIds",
    ).mockResolvedValue([]);
    findOrCreateRegularSession = vi
      .spyOn(MatchRepository.prototype, "findOrCreateRegularSession")
      .mockResolvedValue(buildManagedSession());
    addSessionParticipants = vi
      .spyOn(MatchRepository.prototype, "addSessionParticipants")
      .mockResolvedValue(undefined);
    findSessionById = vi
      .spyOn(MatchRepository.prototype, "findSessionById")
      .mockResolvedValue(undefined);
    applyMatchResult = vi
      .spyOn(AuthService.prototype, "applyMatchResultToRatings")
      .mockResolvedValue({
        ratingChangeLogs: [ratingChangeLog],
        changedPlayerCount: 1,
      });

    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(buildSession());
    vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue(creator);
    vi.spyOn(AuthService.prototype, "getPublicPlayers").mockResolvedValue(
      players,
    );
    vi.spyOn(MatchRepository.prototype, "createRecordedMatch").mockImplementation(
      async (input) => {
        capturedCreatePayload = input;
        return { match: buildCreatedMatch(input), duplicate: false };
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const postMatch = async (
    teamPlayerIds: [string[], string[]],
    extra: Record<string, unknown> = {},
  ) =>
    request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        teams: [
          { name: "Team A", playerIds: teamPlayerIds[0] },
          { name: "Team B", playerIds: teamPlayerIds[1] },
        ],
        location: "Court TBD",
        scores: [{ scoreA: 11, scoreB: 7 }],
        ...extra,
      });

  const validDoublesTeams = [
    { name: "Team A", playerIds: [creator.id, "player-f-1"] },
    { name: "Team B", playerIds: ["player-m-1", "player-f-2"] },
  ];

  it.each([
    {
      name: "서로 다른 성별 1:1은 singles",
      teams: [[creator.id], ["player-f-1"]] as [string[], string[]],
      expectedType: "singles",
    },
    {
      name: "같은 성별 1:1은 unrestricted-singles",
      teams: [[creator.id], ["player-m-1"]] as [string[], string[]],
      expectedType: "unrestricted-singles",
    },
    {
      name: "양 팀 모두 혼성 복식은 mixed-doubles",
      teams: [
        [creator.id, "player-f-1"],
        ["player-m-1", "player-f-2"],
      ] as [string[], string[]],
      expectedType: "mixed-doubles",
    },
    {
      name: "남성 4인 복식은 men-doubles",
      teams: [
        [creator.id, "player-m-1"],
        ["player-m-2", "player-m-1"],
      ] as [string[], string[]],
      expectedType: "men-doubles",
      invalid: true,
    },
    {
      name: "여성 4인 복식은 women-doubles",
      teams: [
        ["player-f-1", "player-f-2"],
        ["player-f-1", "player-f-2"],
      ] as [string[], string[]],
      expectedType: "women-doubles",
      invalid: true,
    },
    {
      name: "그 외 복식 구성은 unrestricted-doubles",
      teams: [
        [creator.id, "player-m-1"],
        ["player-m-2", "player-f-1"],
      ] as [string[], string[]],
      expectedType: "unrestricted-doubles",
    },
  ])("$name", async ({ teams, expectedType, invalid }) => {
    let expectedCreatorId = creator.id;

    if (invalid) {
      // duplicate player IDs are invalid; preserve unique fixtures while keeping target gender composition
      if (expectedType === "men-doubles") {
        playersById.set("player-m-3", {
          id: "player-m-3",
          username: "male-3",
          gender: "M",
          status: "active",
          isGuest: false,
          duprRating: null,
          createdAt: now,
          updatedAt: now,
        });
        vi.spyOn(AuthService.prototype, "getPublicPlayers").mockResolvedValue([
          ...players,
          playersById.get("player-m-3")!,
        ]);
        teams = [
          [creator.id, "player-m-1"],
          ["player-m-2", "player-m-3"],
        ];
      }

      if (expectedType === "women-doubles") {
        playersById.set("player-f-3", {
          id: "player-f-3",
          username: "female-3",
          gender: "F",
          status: "active",
          isGuest: false,
          duprRating: null,
          createdAt: now,
          updatedAt: now,
        });
        vi.spyOn(
          AuthService.prototype,
          "authenticateAccessToken",
        ).mockResolvedValue(buildSession(femaleCreator));
        vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue(
          femaleCreator,
        );
        expectedCreatorId = femaleCreator.id;
        vi.spyOn(AuthService.prototype, "getPublicPlayers").mockResolvedValue([
          ...players,
          playersById.get("player-f-3")!,
        ]);
        teams = [
          [femaleCreator.id, "player-f-1"],
          ["player-f-2", "player-f-3"],
        ];
      }
    }

    const response = await postMatch(teams);

    expect(response.status).toBe(201);
    expect(capturedCreatePayload).not.toBeNull();
    expect(capturedCreatePayload?.type).toBe(expectedType);
    expect(capturedCreatePayload?.creatorPlayerId).toBe(expectedCreatorId);
    expect(capturedCreatePayload?.status).toBe("completed");
    expect(response.body.type).toBe(expectedType);
  });

  it("type을 보내지 않아도 생성에 성공한다", async () => {
    const response = await postMatch([
      [creator.id, "player-f-1"],
      ["player-m-1", "player-f-2"],
    ]);

    expect(response.status).toBe(201);
    expect(capturedCreatePayload?.type).toBe("mixed-doubles");
  });

  it("점수와 함께 completed로 저장하고 시작 시각은 바디 값을 무시한 서버 now다", async () => {
    const before = Date.now();

    const response = await request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        name: "  ",
        teams: validDoublesTeams,
        location: "PKELO Court A",
        courtName: "1번 코트",
        matchStartsAt: "2020-01-01T00:00:00.000Z",
        scores: [{ scoreA: 15, scoreB: 13 }],
      });

    const after = Date.now();

    expect(response.status).toBe(201);
    const payload = capturedCreatePayload!;
    expect(payload.status).toBe("completed");
    expect(payload.source).toBe("player_created");
    expect(payload.creatorPlayerId).toBe(creator.id);
    expect(payload.resultSubmittedByPlayerId).toBe(creator.id);
    expect(payload.scores).toEqual([{ scoreA: 15, scoreB: 13 }]);
    expect(payload.name).toBeUndefined();
    expect(payload.courtName).toBeUndefined();
    const startsAt = payload.matchStartsAt.getTime();
    expect(startsAt).toBeGreaterThanOrEqual(before);
    expect(startsAt).toBeLessThanOrEqual(after);
    expect(payload.completedAt?.getTime()).toBe(startsAt);
    expect(payload.resultSubmittedAt?.getTime()).toBe(startsAt);
  });

  it("저장 후 applyMatchResultToRatings를 1회 호출하고 ratingChanges를 응답한다", async () => {
    const response = await request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        teams: validDoublesTeams,
        location: "PKELO Court A",
        scores: [{ scoreA: 11, scoreB: 9 }],
      });

    expect(response.status).toBe(201);
    expect(applyMatchResult).toHaveBeenCalledTimes(1);
    expect(applyMatchResult.mock.calls[0]?.[0]).toMatchObject({
      id: "match-test-001",
      status: "completed",
    });
    expect(response.body.status).toBe("completed");
    expect(response.body.ratingChanges).toEqual([
      expect.objectContaining({ id: ratingChangeLog.id }),
    ]);
  });

  it("60초 중복 확인으로 저장하고, 이미 기록된 경기면 그 경기로 같은 201 응답을 준다", async () => {
    const existing = buildCreatedMatch({
      id: "match-existing-001",
      type: "mixed-doubles",
      source: "player_created",
      creatorPlayerId: creator.id,
      status: "completed",
      teams: [
        {
          id: "team-a",
          name: "Team A",
          players: [creator, playersById.get("player-f-1")!],
        },
        {
          id: "team-b",
          name: "Team B",
          players: [
            playersById.get("player-m-1")!,
            playersById.get("player-f-2")!,
          ],
        },
      ],
      scores: [{ scoreA: 11, scoreB: 9 }],
      location: "PKELO Court A",
      matchStartsAt: now,
      completedAt: now,
      resultSubmittedByPlayerId: creator.id,
      resultSubmittedAt: now,
      ratingExcluded: false,
    });
    const createRecordedMatch = vi
      .spyOn(MatchRepository.prototype, "createRecordedMatch")
      .mockResolvedValue({ match: existing, duplicate: true });

    const response = await request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        teams: validDoublesTeams,
        location: "PKELO Court A",
        scores: [{ scoreA: 11, scoreB: 9 }],
      });

    expect(response.status).toBe(201);
    expect(createRecordedMatch.mock.calls[0]?.[1]).toBe(60);
    expect(response.body.id).toBe("match-existing-001");
    // 두 번째 단계는 그대로 거치고, 이미 반영된 경기의 재반영 여부는 applyMatchResultToRatings가 정한다
    expect(applyMatchResult).toHaveBeenCalledTimes(1);
    expect(applyMatchResult.mock.calls[0]?.[0]).toMatchObject({
      id: "match-existing-001",
    });
    expect(response.body.ratingChanges).toEqual([
      expect.objectContaining({ id: ratingChangeLog.id }),
    ]);
  });

  it.each([
    { name: "점수가 없으면", scores: undefined },
    { name: "점수가 비었으면", scores: [] },
    { name: "동점이면", scores: [{ scoreA: 10, scoreB: 10 }] },
    { name: "이긴 팀이 11점 미만이면", scores: [{ scoreA: 1, scoreB: 0 }] },
    { name: "이긴 팀이 10점이면", scores: [{ scoreA: 8, scoreB: 10 }] },
    {
      name: "점수가 2개면",
      scores: [
        { scoreA: 11, scoreB: 9 },
        { scoreA: 11, scoreB: 9 },
      ],
    },
    {
      name: "2선승 형식(점수 3개)이면",
      scores: [
        { scoreA: 11, scoreB: 9 },
        { scoreA: 8, scoreB: 11 },
        { scoreA: 11, scoreB: 6 },
      ],
    },
  ] as Array<{ name: string; scores?: unknown }>)(
    "$name 400을 반환하고 저장하지 않는다",
    async ({ scores }) => {
    const response = await request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        teams: validDoublesTeams,
        location: "PKELO Court A",
        scores,
      });

    expect(response.status).toBe(400);
    expect(capturedCreatePayload).toBeNull();
    expect(applyMatchResult).not.toHaveBeenCalled();
    },
  );

  describe("특수 매치", () => {
    // 2026-07-08(수) 19:00 KST라 정기 세션이 없어 같은 날 세션 없는 경기로 리벤지를 본다
    const sameDayOutcome = (
      teamPlayerIds: [string[], string[]],
      scores: { scoreA: number; scoreB: number }[],
    ): CompletedMatchOutcome => ({
      id: "match-prev-001",
      type: "mixed-doubles",
      sessionId: null,
      matchStartsAt: new Date(now.getTime() - 30 * 60_000),
      completedAt: new Date(now.getTime() - 20 * 60_000),
      teamPlayerIds,
      scores,
      ratingExcluded: false,
    });
    // 남남 대 여여라 남복·여복·혼복 매치가 아니다
    const abVsCd: [string[], string[]] = [
      [creator.id, "player-m-1"],
      ["player-f-1", "player-f-2"],
    ];
    let updateSpecialMatch: MockInstance<MatchRepository["updateSpecialMatch"]>;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([
        creator,
        ...players,
      ]);
      updateSpecialMatch = vi
        .spyOn(MatchRepository.prototype, "updateSpecialMatch")
        .mockResolvedValue(undefined);
    });

    it("같은 날 같은 두 팀이 붙었으면 리벤지로 저장하고 기록 즉시 결과를 정해 응답한다", async () => {
      findCompletedMatchOutcomes.mockResolvedValue([
        sameDayOutcome(abVsCd, [{ scoreA: 7, scoreB: 11 }]),
      ]);

      const response = await postMatch(abVsCd);

      expect(response.status).toBe(201);
      expect(capturedCreatePayload?.specialMatch).toEqual({
        kind: "revenge",
        defendingTeamIndex: 1,
        protagonistIds: [null, null],
        rivalPairs: [],
        outcome: null,
      });
      expect(response.body.specialMatch).toMatchObject({
        kind: "revenge",
        outcome: "revenge_success",
      });
      expect(updateSpecialMatch).toHaveBeenCalledWith(
        "match-test-001",
        expect.objectContaining({ outcome: "revenge_success" }),
      );
      // 리벤지 성공은 큰 연출이 없다
      expect(response.body.specialMatchCelebration).toBeNull();
    });

    /** abVsCd 앞 팀(creator·player-m-1)이 평균 0.7 높아 반영 경기면 도전 매치다 */
    const mockChallengeRatings = () => {
      const ratings: Record<string, number> = {
        [creator.id]: 3.8,
        "player-m-1": 3.6,
      };
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue(
        [creator, ...players].map((player) => {
          const rating = ratings[player.id] ?? 3;
          return { ...player, duprRating: { singles: rating, doubles: rating } };
        }),
      );
    };

    it("평점 반영 경기는 도전 매치로 저장하고, 미반영(rated 생략)이면 도전 매치가 아니다", async () => {
      mockChallengeRatings();
      // 2026-07-08(수) 19:00 KST라 세션 없는 경기이고 반영 여부는 rated를 따른다
      const rated = await postMatch(abVsCd, { rated: true });
      expect(rated.status).toBe(201);
      expect(capturedCreatePayload?.ratingExcluded).toBe(false);
      expect(capturedCreatePayload?.specialMatch).toMatchObject({
        kind: "challenge",
        defendingTeamIndex: 0,
      });

      const excluded = await postMatch(abVsCd);
      expect(excluded.status).toBe(201);
      expect(capturedCreatePayload?.ratingExcluded).toBe(true);
      expect(capturedCreatePayload?.specialMatch).toBeNull();
    });

    it("해당 유형이 없으면 특수 매치 없이 저장한다", async () => {
      const response = await postMatch(abVsCd);

      expect(response.status).toBe(201);
      expect(capturedCreatePayload?.specialMatch).toBeNull();
      expect(response.body.specialMatchCelebration).toBeNull();
      expect(updateSpecialMatch).not.toHaveBeenCalled();
    });

    describe("GET /api/special-match-preview", () => {
      const preview = (query: string) =>
        request(app)
          .get(`/api/special-match-preview?${query}`)
          .set("Authorization", "Bearer test-token");

      it("저장 없이 기록과 같은 판정을 돌려준다", async () => {
        findCompletedMatchOutcomes.mockResolvedValue([
          sameDayOutcome(abVsCd, [{ scoreA: 7, scoreB: 11 }]),
        ]);

        const response = await preview(
          `teamA=${abVsCd[0].join(",")}&teamB=${abVsCd[1].join(",")}`,
        );

        expect(response.status).toBe(200);
        expect(response.body.specialMatch).toMatchObject({
          kind: "revenge",
          defendingTeamIndex: 1,
          outcome: null,
        });
        expect(capturedCreatePayload).toBeNull();
        expect(findOrCreateRegularSession).not.toHaveBeenCalled();
      });

      it("해당 유형이 없으면 null이다", async () => {
        const response = await preview(
          `teamA=${abVsCd[0].join(",")}&teamB=${abVsCd[1].join(",")}`,
        );

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ specialMatch: null });
      });

      it("rated=true만 반영으로 보고, 생략·그 밖의 값이면 미반영이라 도전 매치가 아니다", async () => {
        mockChallengeRatings();
        const teams = `teamA=${abVsCd[0].join(",")}&teamB=${abVsCd[1].join(",")}`;

        const rated = await preview(`${teams}&rated=true`);
        expect(rated.status).toBe(200);
        expect(rated.body.specialMatch).toMatchObject({ kind: "challenge" });

        for (const query of [teams, `${teams}&rated=false`, `${teams}&rated=1`]) {
          const response = await preview(query);
          expect(response.status).toBe(200);
          expect(response.body).toEqual({ specialMatch: null });
        }
      });

      it("정기 세션 20:00 이후면 rated가 없어도 반영으로 판정한다", async () => {
        mockChallengeRatings();
        // 2026-11-12(목) 20:30 KST, 오늘 정기 세션이 있다
        vi.setSystemTime(new Date("2026-11-12T11:30:00.000Z"));
        vi.spyOn(MatchRepository.prototype, "findSessionsByDateKey").mockResolvedValue([
          buildManagedSession(),
        ]);

        const response = await preview(
          `teamA=${abVsCd[0].join(",")}&teamB=${abVsCd[1].join(",")}`,
        );

        expect(response.status).toBe(200);
        expect(response.body.specialMatch).toMatchObject({ kind: "challenge" });
      });

      it("팀 구성이 맞지 않으면 400이다", async () => {
        const response = await preview(`teamA=${creator.id}&teamB=`);

        expect(response.status).toBe(400);
      });
    });
  });

  describe("newAchievements", () => {
    const priorWin = (id: string, completedAt: Date): CompletedMatchOutcome => ({
      ratingExcluded: false,
      id,
      type: "mixed-doubles",
      sessionId: null,
      matchStartsAt: completedAt,
      completedAt,
      teamPlayerIds: [
        [creator.id, "player-f-1"],
        ["player-m-1", "player-f-2"],
      ],
      scores: [{ scoreA: 11, scoreB: 5 }],
    });

    it("저장 전후 계산 차이로 참가자 전원이 새로 받은 업적을 응답한다", async () => {
      // 저장한 경기는 서버 now에 완료되므로 앞선 두 승리보다 늦다.
      findCompletedMatchOutcomes.mockImplementation(async () => {
        const saved = capturedCreatePayload;
        return [
          priorWin("match-prior-1", new Date("2026-01-01T00:00:00.000Z")),
          priorWin("match-prior-2", new Date("2026-01-02T00:00:00.000Z")),
          priorWin("match-test-001", saved?.completedAt ?? new Date()),
        ];
      });

      const response = await request(app)
        .post("/api/matches")
        .set("Authorization", "Bearer test-token")
        .send({
          teams: validDoublesTeams,
          location: "PKELO Court A",
          scores: [{ scoreA: 11, scoreB: 5 }],
        });

      expect(response.status).toBe(201);
      expect(response.body.newAchievements).toEqual([
        expect.objectContaining({
          playerId: creator.id,
          achievementId: "streak-3",
          earnedSource: { kind: "match", matchId: "match-test-001" },
        }),
        expect.objectContaining({
          playerId: "player-f-1",
          achievementId: "streak-3",
          earnedSource: { kind: "match", matchId: "match-test-001" },
        }),
      ]);
      // 새 업적을 받은 참가자만: 첫 경기 10 + 첫 승 10 + 3연승 10
      expect(response.body.achievementPoints).toEqual({
        [creator.id]: 30,
        "player-f-1": 30,
      });
    });

    it("참가자의 평점 로그로 이번 경기에서 처음 넘긴 평점 업적만 새 업적으로 응답한다", async () => {
      const priorAt = new Date("2026-01-01T00:00:00.000Z");
      // 평점 업적은 복식 10경기부터 센다. 평점 로그 없는 앞선 9경기로 match-prior-1이 10경기째가 된다
      const warmUps = Array.from({ length: 9 }, (_, index) =>
        priorWin(
          `match-warmup-${index}`,
          new Date(priorAt.getTime() - (9 - index) * 60_000),
        ),
      );
      findCompletedMatchOutcomes.mockImplementation(async () => [
        ...warmUps,
        priorWin("match-prior-1", priorAt),
        priorWin("match-test-001", capturedCreatePayload?.completedAt ?? new Date()),
      ]);
      const doublesLog = (
        playerId: string,
        matchId: string,
        nextDoubles: number,
        createdAt: Date,
      ): PlayerRatingChangeLog => ({
        id: `log-${playerId}-${matchId}`,
        playerId,
        source: "match_completed",
        sourceLogId: `match-completed-${matchId}-${createdAt.getTime()}`,
        previousRating: { singles: 3, doubles: 3 },
        nextRating: { singles: 3, doubles: nextDoubles },
        delta: { singles: 0, doubles: nextDoubles - 3 },
        createdAt,
      });
      const savedAt = new Date("2026-01-02T00:00:00.000Z");
      // 생성자는 이전 경기에서 이미 3.5를 넘겼고, player-f-1은 이번 경기로 처음 넘긴다
      const logsByPlayerId: Record<string, PlayerRatingChangeLog[]> = {
        [creator.id]: [
          doublesLog(creator.id, "match-prior-1", 3.6, priorAt),
          doublesLog(creator.id, "match-test-001", 3.7, savedAt),
        ],
        "player-f-1": [
          doublesLog("player-f-1", "match-prior-1", 3.4, priorAt),
          doublesLog("player-f-1", "match-test-001", 3.55, savedAt),
        ],
      };
      vi.mocked(MatchRepository.prototype.getAllRatingChangeLogs).mockResolvedValue(
        Object.values(logsByPlayerId).flat(),
      );

      const response = await request(app)
        .post("/api/matches")
        .set("Authorization", "Bearer test-token")
        .send({
          teams: validDoublesTeams,
          location: "PKELO Court A",
          scores: [{ scoreA: 11, scoreB: 5 }],
        });

      expect(response.status).toBe(201);
      expect(
        (
          response.body.newAchievements as {
            playerId: string;
            achievementId: string;
            earnedSource: { kind: "match"; matchId: string };
          }[]
        )
          .filter((item) => item.achievementId.startsWith("rating-"))
          .map(({ playerId, achievementId, earnedSource }) => ({
            playerId,
            achievementId,
            earnedSource,
          })),
      ).toEqual([
        {
          playerId: "player-f-1",
          achievementId: "rating-3.5",
          earnedSource: { kind: "match", matchId: "match-test-001" },
        },
      ]);
    });

    it("새로 받은 업적이 없으면 빈 배열이고, 업적 계산이 실패해도 저장 응답은 201이다", async () => {
      const empty = await postMatch([[creator.id], ["player-m-1"]]);
      expect(empty.status).toBe(201);
      expect(empty.body.newAchievements).toEqual([]);
      expect(empty.body.achievementPoints).toEqual({});

      vi.spyOn(console, "error").mockImplementation(() => undefined);
      findCompletedMatchOutcomes.mockRejectedValue(new Error("db down"));
      const failed = await postMatch([[creator.id], ["player-m-1"]]);
      expect(failed.status).toBe(201);
      expect(failed.body.newAchievements).toEqual([]);
    });
  });

  it("이긴 팀 점수가 11점이 아니어도 저장한다", async () => {
    const response = await request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        teams: validDoublesTeams,
        location: "PKELO Court A",
        scores: [{ scoreA: 7, scoreB: 21 }],
      });

    expect(response.status).toBe(201);
    expect(capturedCreatePayload?.scores).toEqual([{ scoreA: 7, scoreB: 21 }]);
  });

  it("평점 반영만 실패하면 경기는 저장되고 500과 안내 문구를 응답한다", async () => {
    applyMatchResult.mockRejectedValue(new Error("rating failure"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await request(app)
      .post("/api/matches")
      .set("Authorization", "Bearer test-token")
      .send({
        teams: validDoublesTeams,
        location: "PKELO Court A",
        scores: [{ scoreA: 11, scoreB: 7 }],
      });

    expect(capturedCreatePayload).not.toBeNull();
    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error:
        "경기는 저장됐지만 평점 반영에 실패했습니다. 관리자에게 평점 재계산을 요청해 주세요.",
    });
  });

  it("요청자가 팀에 없어도 기록된다", async () => {
    const response = await postMatch([["player-m-1"], ["player-f-1"]]);

    expect(response.status).toBe(201);
    expect(capturedCreatePayload?.creatorPlayerId).toBe(creator.id);
    expect(
      capturedCreatePayload?.teams.flatMap((team) =>
        team.players.map((player) => player.id),
      ),
    ).toEqual(["player-m-1", "player-f-1"]);
  });

  it("요청자가 active가 아니면 403을 반환한다", async () => {
    vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue({
      ...creator,
      status: "inactive",
    });

    const response = await postMatch([[creator.id], ["player-f-1"]]);

    expect(response.status).toBe(403);
  });

  describe("세션 지정", () => {
    const setNow = (iso: string) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(iso));
    };

    const postDoublesMatch = (sessionId?: string) =>
      request(app)
        .post("/api/matches")
        .set("Authorization", "Bearer test-token")
        .send({
          teams: validDoublesTeams,
          location: "야탑초등학교",
          scores: [{ scoreA: 11, scoreB: 7 }],
          sessionId,
        });

    const allPlayerIds = [creator.id, "player-f-1", "player-m-1", "player-f-2"];

    it("정기 시간대에 기록하면 그날 정기 세션에 넣어 저장소에 넘긴다(참여자는 저장소가 같은 트랜잭션에서 추가)", async () => {
      // 2026-11-12(목) 19:00 KST
      setNow("2026-11-12T10:00:00.000Z");
      const regularSession = buildManagedSession();
      findOrCreateRegularSession.mockResolvedValue(regularSession);

      const response = await postDoublesMatch();

      expect(response.status).toBe(201);
      expect(findOrCreateRegularSession).toHaveBeenCalledWith("2026-11-12");
      // 참여자는 저장소 create가 경기 저장과 같은 트랜잭션에서 넣는다
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(
        capturedCreatePayload?.teams.flatMap((team) =>
          team.players.map((player) => player.id),
        ),
      ).toEqual(allPlayerIds);
      expect(capturedCreatePayload?.session).toEqual({
        id: regularSession.id,
        name: regularSession.name,
        date: regularSession.date,
        location: regularSession.location,
      });
    });

    it("회원이 완료한 정기 세션에는 완료 뒤 기록한 경기를 붙이지 않는다", async () => {
      // 2026-11-12(목) 21:30 KST, 정기 세션은 21:10에 완료
      setNow("2026-11-12T12:30:00.000Z");
      findOrCreateRegularSession.mockResolvedValue(
        buildManagedSession({
          completedAt: new Date("2026-11-12T12:10:00.000Z"),
        }),
      );

      const response = await postDoublesMatch();

      expect(response.status).toBe(201);
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(capturedCreatePayload?.session).toBeUndefined();
    });

    it("22:00에 시작한 경기는 세션 없이 저장한다", async () => {
      // 2026-11-12(목) 22:00 KST
      setNow("2026-11-12T13:00:00.000Z");

      const response = await postDoublesMatch();

      expect(response.status).toBe(201);
      expect(findOrCreateRegularSession).not.toHaveBeenCalled();
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(capturedCreatePayload?.session).toBeUndefined();
    });

    it("정기 세션 id를 넘겨도 정기 시간대가 아니면 세션 없이 저장한다", async () => {
      // 2026-11-12(목) 22:30 KST
      setNow("2026-11-12T13:30:00.000Z");
      findSessionById.mockResolvedValue(buildManagedSession());

      const response = await postDoublesMatch("Sregular1");

      expect(response.status).toBe(201);
      expect(findOrCreateRegularSession).not.toHaveBeenCalled();
      expect(capturedCreatePayload?.session).toBeUndefined();
    });

    it("오늘 회원 세션 id를 지정하면 그 세션에 넣는다", async () => {
      // 2026-11-12(목) 19:00 KST — 정기 시간대여도 지정한 회원 세션이 우선한다
      setNow("2026-11-12T10:00:00.000Z");
      const customSession = buildManagedSession({
        id: "Scustom1",
        name: "번개",
        // 2026-11-12 17:00 KST
        date: new Date("2026-11-12T08:00:00.000Z"),
        location: "탄천",
        kind: "custom",
      });
      findSessionById.mockResolvedValue(customSession);

      const response = await postDoublesMatch(customSession.id);

      expect(response.status).toBe(201);
      expect(findSessionById).toHaveBeenCalledWith(customSession.id);
      expect(findOrCreateRegularSession).not.toHaveBeenCalled();
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(capturedCreatePayload?.session).toMatchObject({
        id: customSession.id,
        name: "번개",
        location: "탄천",
      });
    });

    describe("평점 반영(rated)", () => {
      const postRated = (rated: unknown, sessionId?: string) =>
        request(app)
          .post("/api/matches")
          .set("Authorization", "Bearer test-token")
          .send({
            teams: validDoublesTeams,
            location: "야탑초등학교",
            scores: [{ scoreA: 11, scoreB: 7 }],
            sessionId,
            rated,
          });

      it("세션 없는 경기는 rated를 따르고 생략하면 미반영이다", async () => {
        // 2026-11-11(수) 20:30 KST, 정기 요일이 아니다
        setNow("2026-11-11T11:30:00.000Z");

        expect((await postRated(undefined)).status).toBe(201);
        expect(capturedCreatePayload?.session).toBeUndefined();
        expect(capturedCreatePayload?.ratingExcluded).toBe(true);

        expect((await postRated(true)).status).toBe(201);
        expect(capturedCreatePayload?.ratingExcluded).toBe(false);
      });

      it("정기 세션 19:59 기록은 rated를 따르고, 20:00 기록은 rated가 false여도 반영이다", async () => {
        findOrCreateRegularSession.mockResolvedValue(buildManagedSession());

        // 2026-11-12(목) 19:59 KST
        setNow("2026-11-12T10:59:00.000Z");
        expect((await postRated(undefined)).status).toBe(201);
        expect(capturedCreatePayload?.session?.id).toBe("Sregular1");
        expect(capturedCreatePayload?.ratingExcluded).toBe(true);

        // 2026-11-12(목) 20:00 KST
        setNow("2026-11-12T11:00:00.000Z");
        expect((await postRated(false)).status).toBe(201);
        expect(capturedCreatePayload?.session?.id).toBe("Sregular1");
        expect(capturedCreatePayload?.ratingExcluded).toBe(false);
      });

      it("완료한 정기 세션 뒤 기록해 세션 없이 저장되면 20시 이후여도 rated를 따른다", async () => {
        // 2026-11-12(목) 21:30 KST, 정기 세션은 21:10에 완료
        setNow("2026-11-12T12:30:00.000Z");
        findOrCreateRegularSession.mockResolvedValue(
          buildManagedSession({
            completedAt: new Date("2026-11-12T12:10:00.000Z"),
          }),
        );

        expect((await postRated(undefined)).status).toBe(201);
        expect(capturedCreatePayload?.session).toBeUndefined();
        expect(capturedCreatePayload?.ratingExcluded).toBe(true);
      });

      it("대회 세션이면 rated가 false여도 반영이다", async () => {
        // 2026-11-12(목) 15:00 KST
        setNow("2026-11-12T06:00:00.000Z");
        const tournament = buildManagedSession({
          id: "Stourney",
          name: "대회",
          kind: "tournament",
          autoCreated: false,
        });
        findSessionById.mockResolvedValue(tournament);

        expect((await postRated(false, tournament.id)).status).toBe(201);
        expect(capturedCreatePayload?.session?.id).toBe("Stourney");
        expect(capturedCreatePayload?.ratingExcluded).toBe(false);
      });

      it("rated가 boolean이 아니면 400이고 저장하지 않는다", async () => {
        setNow("2026-11-11T11:30:00.000Z");

        const response = await postRated("true");

        expect(response.status).toBe(400);
        expect(capturedCreatePayload).toBeNull();
      });
    });

    it("지난 회원 세션 id를 지정하면 403을 반환하고 저장하지 않는다", async () => {
      // 2026-11-12(목) 19:00 KST
      setNow("2026-11-12T10:00:00.000Z");
      findSessionById.mockResolvedValue(
        buildManagedSession({
          id: "Scustom2",
          // 2026-11-11 20:00 KST
          date: new Date("2026-11-11T11:00:00.000Z"),
          kind: "custom",
        }),
      );

      const response = await postDoublesMatch("Scustom2");

      expect(response.status).toBe(403);
      expect(capturedCreatePayload).toBeNull();
      expect(addSessionParticipants).not.toHaveBeenCalled();
    });

    it("없는 세션 id를 지정하면 404를 반환한다", async () => {
      const response = await postDoublesMatch("Smissing");

      expect(response.status).toBe(404);
      expect(capturedCreatePayload).toBeNull();
    });
  });
});
