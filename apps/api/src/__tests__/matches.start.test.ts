import type { ManagedMatchSession, Match } from "@pkpkdupr/shared/match";
import type { Player } from "@pkpkdupr/shared/player";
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

// 2026-11-12는 목요일(정기 세션 요일)이다.
const thursdayAfternoon = new Date("2026-11-12T15:00:00+09:00");
const thursdayEvening = new Date("2026-11-12T19:00:00+09:00");

const makePlayer = (id: string, gender: Player["gender"]): Player => ({
  isGuest: false,
  id,
  username: id.toLowerCase(),
  gender,
  status: "active",
  duprRating: null,
  createdAt: thursdayAfternoon,
  updatedAt: thursdayAfternoon,
});

const requester = makePlayer("Prequest", "M");
const playerA = makePlayer("Pplayera", "M");
const playerB = makePlayer("Pplayerb", "F");
const playerC = makePlayer("Pplayerc", "M");
const playerD = makePlayer("Pplayerd", "F");
const activePlayers = [requester, playerA, playerB, playerC, playerD];

const makeSession = (
  overrides: Partial<ManagedMatchSession> = {},
): ManagedMatchSession => ({
  id: "Scustom1",
  name: "번개",
  date: new Date("2026-11-12T00:00:00+09:00"),
  location: "탄천",
  participantIds: [],
  matchCount: 0,
  kind: "custom",
  autoCreated: false,
  placementMethod: "manual",
  placementsOverridden: false,
  capacity: null,
  startTime: null,
  endTime: null,
  completedAt: null,
  createdAt: thursdayAfternoon,
  updatedAt: thursdayAfternoon,
  ...overrides,
});

const pastSession = makeSession({
  id: "Spast001",
  date: new Date("2026-11-11T00:00:00+09:00"),
});

const regularSession = makeSession({
  id: "Sregular",
  name: "목요 정기운동",
  date: new Date("2026-11-12T18:00:00+09:00"),
  location: "야탑초등학교",
  kind: "regular",
});

const doublesTeams = [
  { playerIds: [playerA.id, playerB.id] },
  { playerIds: [playerC.id, playerD.id] },
];

describe("POST /api/matches/start", () => {
  let createInProgress: MockInstance<MatchRepository["createInProgress"]>;
  let findOrCreateRegularSession: MockInstance<
    MatchRepository["findOrCreateRegularSession"]
  >;
  let findInProgressPlayerIds: MockInstance<
    MatchRepository["findInProgressPlayerIds"]
  >;

  const startMatch = (body: object) =>
    request(app)
      .post("/api/matches/start")
      .set("Authorization", "Bearer token")
      .send(body);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(thursdayAfternoon);
    const sessions = [makeSession(), pastSession, regularSession];

    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue({
      payload: { playerId: requester.id, isAdmin: false },
      player: requester,
      isFirstLogin: false,
    } satisfies AuthenticatedSession);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockImplementation(
      async (playerId) => activePlayers.find((player) => player.id === playerId),
    );
    vi.spyOn(AuthService.prototype, "getPublicPlayers").mockResolvedValue(
      activePlayers,
    );
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue();
    vi.spyOn(MatchRepository.prototype, "findSessionById").mockImplementation(
      async (sessionId) => sessions.find((session) => session.id === sessionId),
    );
    findOrCreateRegularSession = vi
      .spyOn(MatchRepository.prototype, "findOrCreateRegularSession")
      .mockResolvedValue(regularSession);
    findInProgressPlayerIds = vi
      .spyOn(MatchRepository.prototype, "findInProgressPlayerIds")
      .mockResolvedValue([]);
    // 세션 시작 경기는 도전 매치 판정에 랭킹 원천을 읽는다. 기본은 빈 원천이라 특수 매치가 없다
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
    vi.spyOn(MatchRepository.prototype, "getAllRatingChangeLogs").mockResolvedValue([]);
    vi.spyOn(MatchRepository.prototype, "findCompletedMatchOutcomes").mockResolvedValue([]);
    vi.spyOn(MatchRepository.prototype, "findSessionsWithParticipantIds").mockResolvedValue([]);
    createInProgress = vi
      .spyOn(MatchRepository.prototype, "createInProgress")
      .mockImplementation(async (input) => ({
        match: {
          ...input,
          id: "Mstarted",
          createdAt: new Date(),
          updatedAt: new Date(),
        } as Match,
      }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("세션 없이 점수 없는 진행 중 경기를 만들고 201로 돌려준다", async () => {
    const response = await startMatch({ teams: doublesTeams });

    expect(response.status).toBe(201);
    const [input, now] = createInProgress.mock.calls[0]!;
    expect(now).toEqual(thursdayAfternoon);
    expect(input).toMatchObject({
      type: "mixed-doubles",
      status: "created",
      scores: [],
      source: "player_created",
      creatorPlayerId: requester.id,
      completedAt: null,
      location: "야탑초등학교",
    });
    expect(input.session).toBeUndefined();
    expect(input.matchStartsAt).toEqual(thursdayAfternoon);
    expect(findOrCreateRegularSession).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      id: "Mstarted",
      status: "created",
      scores: [],
    });
  });

  it("오늘 회원 세션 id면 그 세션에 넣고 세션 장소를 쓴다", async () => {
    const response = await startMatch({
      teams: doublesTeams,
      sessionId: "Scustom1",
    });

    expect(response.status).toBe(201);
    const [input] = createInProgress.mock.calls[0]!;
    expect(input.session?.id).toBe("Scustom1");
    expect(input.location).toBe("탄천");
  });

  it("장소를 주면 그 값을 쓴다", async () => {
    const response = await startMatch({
      teams: doublesTeams,
      sessionId: "Scustom1",
      location: "  다른 코트 ",
    });

    expect(response.status).toBe(201);
    expect(createInProgress.mock.calls[0]![0].location).toBe("다른 코트");
  });

  it("지난 세션 id면 시간 규칙을 따른다(정기 시간 아니면 세션 없음)", async () => {
    const response = await startMatch({
      teams: doublesTeams,
      sessionId: pastSession.id,
    });

    expect(response.status).toBe(201);
    expect(createInProgress.mock.calls[0]![0].session).toBeUndefined();
  });

  it("지난 세션 id라도 정기 시간이면 오늘 정기 세션에 넣는다", async () => {
    vi.setSystemTime(thursdayEvening);

    const response = await startMatch({
      teams: doublesTeams,
      sessionId: pastSession.id,
    });

    expect(response.status).toBe(201);
    expect(findOrCreateRegularSession).toHaveBeenCalledWith("2026-11-12");
    expect(createInProgress.mock.calls[0]![0].session?.id).toBe("Sregular");
  });

  it("없는 세션 id도 404 없이 시간 규칙을 따른다", async () => {
    const response = await startMatch({
      teams: doublesTeams,
      sessionId: "Smissing",
    });

    expect(response.status).toBe(201);
    expect(createInProgress.mock.calls[0]![0].session).toBeUndefined();
  });

  it("선수가 이미 다른 진행 중 경기에 있으면 409와 그 선수 아이디 문구를 돌려준다", async () => {
    createInProgress.mockResolvedValue({ conflictPlayerId: playerB.id });

    const response = await startMatch({ teams: doublesTeams });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "pplayerb님이 다른 경기 중이에요" });
  });

  it("진행 중인 선수가 있으면 정기 세션을 만들기 전에 409로 막는다", async () => {
    vi.setSystemTime(thursdayEvening);
    findInProgressPlayerIds.mockResolvedValue([playerC.id, playerB.id]);

    const response = await startMatch({ teams: doublesTeams });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "pplayerb님이 다른 경기 중이에요" });
    expect(findOrCreateRegularSession).not.toHaveBeenCalled();
    expect(createInProgress).not.toHaveBeenCalled();
  });

  it("두 팀 구성이 없으면 400을 반환한다", async () => {
    const response = await startMatch({ teams: [doublesTeams[0]] });

    expect(response.status).toBe(400);
    expect(createInProgress).not.toHaveBeenCalled();
  });

  it("유형에 맞지 않는 팀 구성이면 400을 반환한다", async () => {
    const response = await startMatch({
      teams: doublesTeams,
      type: "men-doubles",
    });

    expect(response.status).toBe(400);
    expect(createInProgress).not.toHaveBeenCalled();
  });

  describe("평점 반영(rated)", () => {
    // 2026-11-12(목) KST 19:59·20:00
    const regularBeforeEvening = new Date("2026-11-12T19:59:00+09:00");
    const regularEvening = new Date("2026-11-12T20:00:00+09:00");

    it("rated를 생략하면 미반영으로 저장한다", async () => {
      const response = await startMatch({ teams: doublesTeams });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].ratingExcluded).toBe(true);
    });

    it("rated가 true면 반영으로 저장한다(한 판 더도 같다)", async () => {
      const response = await startMatch({
        teams: doublesTeams,
        sessionId: "Scustom1",
        rated: true,
      });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].ratingExcluded).toBe(false);
    });

    it("정기 세션 19:59 시작은 rated를 따르고, 20:00 시작은 rated가 false여도 반영이다", async () => {
      vi.setSystemTime(regularBeforeEvening);
      expect((await startMatch({ teams: doublesTeams })).status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].session?.id).toBe("Sregular");
      expect(createInProgress.mock.calls[0]![0].ratingExcluded).toBe(true);

      vi.setSystemTime(regularEvening);
      expect(
        (await startMatch({ teams: doublesTeams, rated: false })).status,
      ).toBe(201);
      expect(createInProgress.mock.calls[1]![0].session?.id).toBe("Sregular");
      expect(createInProgress.mock.calls[1]![0].ratingExcluded).toBe(false);
    });

    it("회원이 완료한 정기 세션 뒤 20시 이후 시작해 세션 없이 저장되면 rated를 따른다", async () => {
      vi.setSystemTime(new Date("2026-11-12T21:00:00+09:00"));
      findOrCreateRegularSession.mockResolvedValue({
        ...regularSession,
        completedAt: new Date("2026-11-12T20:55:00+09:00"),
      });

      const response = await startMatch({ teams: doublesTeams });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].session).toBeUndefined();
      expect(createInProgress.mock.calls[0]![0].ratingExcluded).toBe(true);
    });

    it("대회 세션이면 rated가 false여도 반영이다", async () => {
      const tournament = makeSession({ id: "Stourney", kind: "tournament" });
      vi.mocked(MatchRepository.prototype.findSessionById).mockResolvedValue(
        tournament,
      );

      const response = await startMatch({
        teams: doublesTeams,
        sessionId: tournament.id,
        rated: false,
      });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].session?.id).toBe("Stourney");
      expect(createInProgress.mock.calls[0]![0].ratingExcluded).toBe(false);
    });

    it("rated가 boolean이 아니면 400이다", async () => {
      const response = await startMatch({ teams: doublesTeams, rated: "yes" });

      expect(response.status).toBe(400);
      expect(createInProgress).not.toHaveBeenCalled();
    });
  });

  describe("도전 매치", () => {
    const rated = (player: Player, doubles: number): Player => ({
      ...player,
      duprRating: { singles: doubles, doubles },
    });
    // A+C(3.51) 대 B+D(2.95): 팀 평균 차 0.56
    const challengeTeams = [
      { playerIds: [playerA.id, playerC.id] },
      { playerIds: [playerB.id, playerD.id] },
    ];

    beforeEach(() => {
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([
        requester,
        rated(playerA, 3.5),
        rated(playerB, 3.0),
        rated(playerC, 3.52),
        rated(playerD, 2.9),
      ]);
      vi.spyOn(MatchRepository.prototype, "getAllRatingChangeLogs").mockResolvedValue([]);
      vi.spyOn(MatchRepository.prototype, "findCompletedMatchOutcomes").mockResolvedValue([]);
      vi.spyOn(MatchRepository.prototype, "findSessionsWithParticipantIds").mockResolvedValue([]);
    });

    it("세션에서 시작한 경기는 도전 매치로 판정해 저장한다", async () => {
      const response = await startMatch({
        teams: challengeTeams,
        sessionId: "Scustom1",
        rated: true,
      });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].specialMatch).toMatchObject({
        kind: "challenge",
        defendingTeamIndex: 0,
        ratingGap: 0.56,
      });
    });

    it("세션 없이 시작한 경기도 도전 매치로 판정한다", async () => {
      const response = await startMatch({ teams: challengeTeams, rated: true });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].session).toBeUndefined();
      expect(createInProgress.mock.calls[0]![0].specialMatch?.kind).toBe("challenge");
    });

    it("평점 미반영(rated 생략)이면 도전 매치가 아니다", async () => {
      const response = await startMatch({ teams: challengeTeams });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].ratingExcluded).toBe(true);
      expect(createInProgress.mock.calls[0]![0].specialMatch).toBeNull();
    });
  });

  describe("리벤지(같은 세션, 세션 없으면 같은 날의 같은 대진)", () => {
    const outcome = (
      id: string,
      teamPlayerIds: [string[], string[]],
      scores: { scoreA: number; scoreB: number }[],
      sessionId: string | null,
      completedAt = thursdayAfternoon,
    ) => ({
      id,
      type: "mixed-doubles" as const,
      sessionId,
      matchStartsAt: completedAt,
      completedAt,
      teamPlayerIds,
      scores,
      ratingExcluded: false,
    });
    const abVsCd: [string[], string[]] = [
      [playerA.id, playerB.id],
      [playerC.id, playerD.id],
    ];
    const mockOutcomes = (outcomes: ReturnType<typeof outcome>[]) =>
      vi
        .spyOn(MatchRepository.prototype, "findCompletedMatchOutcomes")
        .mockResolvedValue(outcomes);

    beforeEach(() => {
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue(activePlayers);
      vi.spyOn(MatchRepository.prototype, "getAllRatingChangeLogs").mockResolvedValue([]);
    });

    it("같은 세션에서 같은 두 팀이 붙었으면 리벤지이고 그 경기에서 이긴 팀의 새 index가 지킨다", async () => {
      mockOutcomes([
        outcome("Mprevi01", abVsCd, [{ scoreA: 11, scoreB: 7 }], "Scustom1"),
      ]);

      const response = await startMatch({
        teams: [doublesTeams[1], doublesTeams[0]],
        sessionId: "Scustom1",
      });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].specialMatch).toEqual({
        kind: "revenge",
        defendingTeamIndex: 1,
        protagonistIds: [null, null],
        rivalPairs: [],
        outcome: null,
      });
      expect(response.body.specialMatch.kind).toBe("revenge");
    });

    it("세션 없는 경기는 같은 날 세션 없는 같은 대진으로 본다", async () => {
      mockOutcomes([outcome("Mprevi01", abVsCd, [{ scoreA: 7, scoreB: 11 }], null)]);

      const response = await startMatch({ teams: doublesTeams });

      expect(response.status).toBe(201);
      expect(createInProgress.mock.calls[0]![0].specialMatch).toMatchObject({
        kind: "revenge",
        defendingTeamIndex: 1,
      });
    });

    it.each([
      ["다른 세션 경기면", outcome("Mprevi01", abVsCd, [{ scoreA: 11, scoreB: 7 }], "Sother01")],
      [
        "다른 날 경기면",
        outcome(
          "Mprevi01",
          abVsCd,
          [{ scoreA: 11, scoreB: 7 }],
          null,
          new Date("2026-11-11T15:00:00+09:00"),
        ),
      ],
      [
        "팀 구성이 다르면",
        outcome(
          "Mprevi01",
          [
            [playerA.id, playerC.id],
            [playerB.id, playerD.id],
          ],
          [{ scoreA: 11, scoreB: 7 }],
          null,
        ),
      ],
    ])("%s 리벤지가 아니다", async (_, previous) => {
      mockOutcomes([previous]);

      const response = await startMatch({ teams: doublesTeams });

      expect(response.status).toBe(201);
      // 리벤지가 아니면 팀마다 남녀 한 명씩이라 혼복 매치다
      expect(createInProgress.mock.calls[0]![0].specialMatch?.kind).toBe("mixed_doubles");
    });
  });
});
