import { GUEST_FORBIDDEN_MESSAGE } from "@pkpkdupr/shared/auth";
import type { ManagedMatchSession, Match, Team } from "@pkpkdupr/shared/match";
import {
  recommendDoublesMatches,
  type StartRecommendedMatchesResponse,
} from "@pkpkdupr/shared/matchmaking";
import type { CompletedMatchOutcome } from "@pkpkdupr/db";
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

// 추천 입력을 확인할 수 있게 원래 구현을 그대로 부르는 spy로 감싼다
vi.mock("@pkpkdupr/shared/matchmaking", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@pkpkdupr/shared/matchmaking")>();
  return {
    ...actual,
    recommendDoublesMatches: vi.fn(actual.recommendDoublesMatches),
  };
});

// 2026-11-12는 목요일(정기 세션 요일)이다.
const thursdayEvening = new Date("2026-11-12T19:00:00+09:00");
const thursdayAfternoon = new Date("2026-11-12T17:00:00+09:00");

const makePlayer = (id: string, doubles: number | null): Player => ({
  isGuest: false,
  id,
  username: `user-${id}`,
  gender: "M",
  status: "active",
  duprRating: doubles === null ? null : { singles: doubles, doubles },
  createdAt: thursdayEvening,
  updatedAt: thursdayEvening,
});

// 10번째 선수(index 9)만 NR이다
const players = Array.from({ length: 16 }, (_, index) =>
  makePlayer(
    `Pplay${String(index).padStart(3, "0")}`,
    index === 9 ? null : 3 + index * 0.1,
  ),
);
const playerIds = players.map((player) => player.id);
const requester = players[0];

const makeSession = (
  overrides: Partial<ManagedMatchSession> = {},
): ManagedMatchSession => ({
  id: "Stoday00",
  name: "정기 세션",
  date: new Date("2026-11-12T18:00:00+09:00"),
  location: "야탑초등학교",
  participantIds: playerIds.slice(0, 10),
  matchCount: 0,
  kind: "regular",
  autoCreated: true,
  placementMethod: "manual",
  placementsOverridden: false,
  capacity: null,
  startTime: null,
  endTime: null,
  completedAt: null,
  createdAt: thursdayEvening,
  updatedAt: thursdayEvening,
  ...overrides,
});

const makeTeam = (name: string, ids: string[]): Team => ({
  id: name,
  name,
  players: ids.map((id) => players.find((player) => player.id === id)!),
});

const minutesAgo = (minutes: number) =>
  new Date(thursdayEvening.getTime() - minutes * 60_000);

const makeSessionMatch = (
  id: string,
  status: Match["status"],
  ids: string[],
  completedAt: Date | null = null,
  scores: Match["scores"] = [],
) =>
  ({
    id,
    status,
    matchStartsAt: minutesAgo(120),
    completedAt,
    scores,
    teams: [
      makeTeam("Team A", ids.slice(0, 2)),
      makeTeam("Team B", ids.slice(2, 4)),
    ],
  }) as Match;

/** 세션에서 진행 중인 경기 count개. 앞에서부터 4명씩 들어간다 */
const liveMatches = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    makeSessionMatch(
      `Mlive00${index}`,
      "created",
      playerIds.slice(index * 4, index * 4 + 4),
    ),
  );

/** winnerId가 이긴 완료 복식 경기 count개(최근 경기가 뒤). 랭킹 연승 원천이다 */
const winsFor = (winnerId: string, loserIds: string[], count: number) =>
  Array.from({ length: count }, (_, index): CompletedMatchOutcome => {
    const at = new Date(thursdayEvening.getTime() - (count - index) * 3_600_000);
    return {
      id: `Mwin-${winnerId}-${index}`,
      type: "men-doubles",
      sessionId: null,
      matchStartsAt: at,
      completedAt: at,
      teamPlayerIds: [
        [winnerId, `Pghost-${index}`],
        loserIds,
      ],
      scores: [{ scoreA: 11, scoreB: 5 }],
      ratingExcluded: false,
    };
  });

const getInputPlayerIds = (input: { teams: Team[] }) =>
  input.teams.flatMap((team) => team.players.map((player) => player.id));

describe("POST /api/match-sessions/:sessionId/recommended-matches", () => {
  let sessions: ManagedMatchSession[];
  let authenticate: MockInstance<AuthService["authenticateAccessToken"]>;
  let getPublicPlayers: MockInstance<AuthService["getPublicPlayers"]>;
  let cleanupExpired: MockInstance<MatchRepository["cleanupExpired"]>;
  let withLock: MockInstance<MatchRepository["withRecommendedMatchStartLock"]>;
  let createInProgressBatch: MockInstance<
    MatchRepository["createInProgressBatch"]
  >;
  let findOrCreateRegularSession: MockInstance<
    MatchRepository["findOrCreateRegularSession"]
  >;
  let findInProgressPlayerIds: MockInstance<
    MatchRepository["findInProgressPlayerIds"]
  >;
  let findBySession: MockInstance<MatchRepository["findBySession"]>;
  let recordRecommendedStart: MockInstance<
    MatchRepository["recordRecommendedStart"]
  >;
  let findCompletedMatchOutcomes: MockInstance<
    MatchRepository["findCompletedMatchOutcomes"]
  >;

  const startRecommended = (sessionId: string, body?: object) => {
    const req = request(app)
      .post(`/api/match-sessions/${sessionId}/recommended-matches`)
      .set("Authorization", "Bearer token");
    return body === undefined ? req : req.send(body);
  };

  /** 만들어 달라고 넘긴 경기 입력(코트 순서) */
  const batchInputs = () => createInProgressBatch.mock.calls[0]![0];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(thursdayEvening);
    sessions = [
      makeSession(),
      makeSession({
        id: "Spast000",
        date: new Date("2026-11-09T18:00:00+09:00"),
      }),
    ];

    authenticate = vi
      .spyOn(AuthService.prototype, "authenticateAccessToken")
      .mockResolvedValue({
        payload: { playerId: requester.id, isAdmin: false },
        player: requester,
        isFirstLogin: false,
      } satisfies AuthenticatedSession);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockImplementation(
      async (playerId) => players.find((player) => player.id === playerId),
    );
    getPublicPlayers = vi
      .spyOn(AuthService.prototype, "getPublicPlayers")
      .mockResolvedValue(players);
    cleanupExpired = vi
      .spyOn(MatchRepository.prototype, "cleanupExpired")
      .mockResolvedValue();
    vi.spyOn(MatchRepository.prototype, "findSessionById").mockImplementation(
      async (sessionId) => sessions.find((session) => session.id === sessionId),
    );
    findOrCreateRegularSession = vi
      .spyOn(MatchRepository.prototype, "findOrCreateRegularSession")
      .mockImplementation(async () => sessions[0]);
    withLock = vi
      .spyOn(MatchRepository.prototype, "withRecommendedMatchStartLock")
      .mockImplementation(async (_sessionId, fn) => await fn());
    createInProgressBatch = vi
      .spyOn(MatchRepository.prototype, "createInProgressBatch")
      .mockImplementation(async (inputs) => ({
        matches: inputs.map(
          (input, index) =>
            ({
              ...input,
              id: `Mstart0${index}`,
              createdAt: new Date(),
              updatedAt: new Date(),
            }) as Match,
        ),
      }));
    recordRecommendedStart = vi
      .spyOn(MatchRepository.prototype, "recordRecommendedStart")
      .mockResolvedValue();
    findInProgressPlayerIds = vi
      .spyOn(MatchRepository.prototype, "findInProgressPlayerIds")
      .mockResolvedValue([]);
    findBySession = vi
      .spyOn(MatchRepository.prototype, "findBySession")
      .mockResolvedValue([]);
    // 특수 유형 판정은 랭킹 원천(회원·평점 로그·완료 경기)으로 계산한다
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue(players);
    vi.spyOn(
      MatchRepository.prototype,
      "getAllRatingChangeLogs",
    ).mockResolvedValue([]);
    findCompletedMatchOutcomes = vi
      .spyOn(MatchRepository.prototype, "findCompletedMatchOutcomes")
      .mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findSessionsWithParticipantIds",
    ).mockResolvedValue([]);
    vi.mocked(recommendDoublesMatches).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("대기자로 채울 수 있는 만큼 진행 중 경기를 한 번에 만들고 쉬는 사람을 돌려준다", async () => {
    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(cleanupExpired).toHaveBeenCalledWith(thursdayEvening);
    expect(withLock).toHaveBeenCalledTimes(1);
    expect(withLock.mock.calls[0]![0]).toBe("Stoday00");
    expect(createInProgressBatch).toHaveBeenCalledTimes(1);

    // 10명이라 빈 코트 3개 중 2개만 채워지고 2명이 쉰다
    const [inputs, now] = createInProgressBatch.mock.calls[0]!;
    expect(now).toEqual(thursdayEvening);
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input).toMatchObject({
        type: "men-doubles",
        status: "created",
        scores: [],
        source: "player_created",
        creatorPlayerId: requester.id,
        resultSubmittedByPlayerId: null,
        resultSubmittedAt: null,
        completedAt: null,
        // 정기 세션 20시 전이고 rated를 생략해 미반영이다
        ratingExcluded: true,
        location: "야탑초등학교",
        session: {
          id: "Stoday00",
          name: "정기 세션",
          location: "야탑초등학교",
        },
      });
      expect(input.matchStartsAt).toEqual(thursdayEvening);
      expect(input.teams.map((team) => team.players.length)).toEqual([2, 2]);
    }

    const body = response.body as StartRecommendedMatchesResponse;
    expect(body.matches.map((match) => match.id)).toEqual([
      "Mstart00",
      "Mstart01",
    ]);
    expect(body.matches.every((match) => match.status === "created")).toBe(
      true,
    );
    const courtIds = inputs.flatMap(getInputPlayerIds);
    expect(new Set(courtIds).size).toBe(8);
    expect(body.restingPlayerIds).toHaveLength(2);
    expect([...courtIds, ...body.restingPlayerIds].sort()).toEqual(
      playerIds.slice(0, 10).sort(),
    );
  });

  it("경기를 만든 뒤 잠금 안에서 세션에 시작한 회원과 경기 시작 시각을 기록한다", async () => {
    let locked = false;
    let recordedInsideLock = false;
    withLock.mockImplementation(async (_sessionId, fn) => {
      locked = true;
      try {
        return await fn();
      } finally {
        locked = false;
      }
    });
    recordRecommendedStart.mockImplementation(async () => {
      recordedInsideLock = locked;
    });

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(recordRecommendedStart).toHaveBeenCalledTimes(1);
    expect(recordRecommendedStart).toHaveBeenCalledWith(
      "Stoday00",
      requester.id,
      thursdayEvening,
    );
    expect(recordedInsideLock).toBe(true);
    expect(
      recordRecommendedStart.mock.invocationCallOrder[0],
    ).toBeGreaterThan(createInProgressBatch.mock.invocationCallOrder[0]!);
  });

  it("세션 기록이 실패해도 만든 경기로 201을 돌려준다", async () => {
    recordRecommendedStart.mockRejectedValue(new Error("db down"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(response.body.matches).toHaveLength(2);
    expect(consoleError).toHaveBeenCalled();
  });

  it("경기를 만들지 못하면 세션에 기록하지 않는다", async () => {
    createInProgressBatch.mockResolvedValue({ conflictPlayerId: playerIds[1] });

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(409);
    expect(recordRecommendedStart).not.toHaveBeenCalled();
  });

  it("잠금 안에서 세션 상태를 읽고 경기를 만든다", async () => {
    let locked = false;
    const calledInsideLock: boolean[] = [];
    withLock.mockImplementation(async (_sessionId, fn) => {
      locked = true;
      try {
        return await fn();
      } finally {
        locked = false;
      }
    });
    for (const spy of [
      findInProgressPlayerIds,
      findBySession,
      createInProgressBatch,
    ] as MockInstance[]) {
      const original = spy.getMockImplementation()!;
      spy.mockImplementation(async (...args: unknown[]) => {
        calledInsideLock.push(locked);
        return await original(...args);
      });
    }

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(calledInsideLock).toEqual([true, true, true]);
  });

  it("요청자가 코트에 없어도 만든 사람은 요청자다", async () => {
    sessions = [makeSession({ participantIds: playerIds.slice(1, 5) })];

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(batchInputs()).toHaveLength(1);
    expect(getInputPlayerIds(batchInputs()[0]!)).not.toContain(requester.id);
    expect(batchInputs()[0]!.creatorPlayerId).toBe(requester.id);
  });

  it("오늘 회원 세션에서도 시작한다", async () => {
    sessions = [
      makeSession({
        id: "Scustom1",
        name: "번개",
        kind: "custom",
        autoCreated: false,
        date: new Date("2026-11-12T00:00:00+09:00"),
        location: "탄천",
      }),
    ];

    const response = await startRecommended("Scustom1");

    expect(response.status).toBe(201);
    expect(findOrCreateRegularSession).not.toHaveBeenCalled();
    expect(batchInputs().map((input) => input.session?.id)).toEqual([
      "Scustom1",
      "Scustom1",
    ]);
  });

  it("제외한 사람은 코트에 넣지 않고 쉬는 사람에 넣는다", async () => {
    const excluded = [playerIds[8], playerIds[3]];

    const response = await startRecommended("Stoday00", {
      excludedPlayerIds: excluded,
    });

    expect(response.status).toBe(201);
    expect(
      vi.mocked(recommendDoublesMatches).mock.calls[0]![0].excludedPlayerIds,
    ).toEqual(excluded);
    const courtIds = batchInputs().flatMap(getInputPlayerIds);
    expect(courtIds).toHaveLength(8);
    for (const id of excluded) {
      expect(courtIds).not.toContain(id);
    }
    expect([...response.body.restingPlayerIds].sort()).toEqual(
      [...excluded].sort(),
    );
  });

  it("excludedPlayerIds가 null이면 아무도 빼지 않는다", async () => {
    const response = await startRecommended("Stoday00", {
      excludedPlayerIds: null,
    });

    expect(response.status).toBe(201);
    expect(
      vi.mocked(recommendDoublesMatches).mock.calls[0]![0].excludedPlayerIds,
    ).toEqual([]);
  });

  it.each([
    ["문자열이면", "Pplay001"],
    ["숫자가 섞인 배열이면", ["Pplay001", 2]],
    ["객체면", { id: "Pplay001" }],
  ])("excludedPlayerIds가 %s 400", async (_label, excludedPlayerIds) => {
    const response = await startRecommended("Stoday00", { excludedPlayerIds });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe(
      "excludedPlayerIds는 선수 id 배열이어야 합니다.",
    );
    expect(withLock).not.toHaveBeenCalled();
    expect(createInProgressBatch).not.toHaveBeenCalled();
  });

  it("진행 중 경기에 들어간 선수는 코트와 쉬는 사람 모두에서 뺀다", async () => {
    const busy = [playerIds[4], playerIds[5]];
    findInProgressPlayerIds.mockResolvedValue(busy);

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(findInProgressPlayerIds).toHaveBeenCalledWith(thursdayEvening);
    const courtIds = batchInputs().flatMap(getInputPlayerIds);
    expect(new Set(courtIds).size).toBe(8);
    expect(response.body.restingPlayerIds).toEqual([]);
    for (const id of busy) {
      expect(courtIds).not.toContain(id);
    }
  });

  it("빈 코트 수만큼만 만들고 남은 대기자는 쉰다", async () => {
    // 16명 중 8명이 이 세션 두 코트에서 경기 중이라 빈 코트는 1개다
    sessions = [makeSession({ participantIds: playerIds })];
    findBySession.mockResolvedValue(liveMatches(2));
    findInProgressPlayerIds.mockResolvedValue(playerIds.slice(0, 8));

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(vi.mocked(recommendDoublesMatches).mock.calls[0]![0].courts).toBe(1);
    expect(batchInputs()).toHaveLength(1);
    const courtIds = getInputPlayerIds(batchInputs()[0]!);
    expect(response.body.restingPlayerIds).toHaveLength(4);
    expect([...courtIds, ...response.body.restingPlayerIds].sort()).toEqual(
      playerIds.slice(8).sort(),
    );
  });

  it("완료된 세션 경기는 빈 코트 계산에 넣지 않는다", async () => {
    findBySession.mockResolvedValue([
      makeSessionMatch("Mdone000", "completed", playerIds.slice(0, 4), minutesAgo(30), [
        { scoreA: 11, scoreB: 7 },
      ]),
      makeSessionMatch("Mdone001", "completed", playerIds.slice(4, 8), minutesAgo(20), [
        { scoreA: 11, scoreB: 7 },
      ]),
      makeSessionMatch("Mdone002", "completed", playerIds.slice(0, 4), minutesAgo(10), [
        { scoreA: 11, scoreB: 7 },
      ]),
    ]);

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(vi.mocked(recommendDoublesMatches).mock.calls[0]![0].courts).toBe(3);
  });

  it("이 세션 진행 중 경기가 3개면 409", async () => {
    sessions = [makeSession({ participantIds: playerIds })];
    findBySession.mockResolvedValue(liveMatches(3));
    findInProgressPlayerIds.mockResolvedValue(playerIds.slice(0, 12));

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("코트가 모두 경기 중이에요.");
    expect(createInProgressBatch).not.toHaveBeenCalled();
  });

  it("대기자가 4명보다 적으면 409", async () => {
    sessions = [makeSession({ participantIds: playerIds.slice(0, 6) })];
    findInProgressPlayerIds.mockResolvedValue([playerIds[0]]);

    const response = await startRecommended("Stoday00", {
      excludedPlayerIds: [playerIds[1], playerIds[2]],
    });

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("추천할 대기 인원이 4명보다 적어요.");
    expect(createInProgressBatch).not.toHaveBeenCalled();
  });

  it("만드는 사이 선수가 다른 경기에 들어갔으면 그 선수 아이디로 409", async () => {
    let conflictPlayerId = "";
    createInProgressBatch.mockImplementation(async (inputs) => {
      conflictPlayerId = inputs[1]!.teams[0]!.players[0]!.id;
      return { conflictPlayerId };
    });

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      `user-${conflictPlayerId}님이 다른 경기 중이에요`,
    );
  });

  it("게스트가 요청하면 403", async () => {
    authenticate.mockResolvedValue({
      payload: { playerId: requester.id, isAdmin: false },
      player: { ...requester, isGuest: true },
      isFirstLogin: false,
    });

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(403);
    expect(response.body.error).toBe(GUEST_FORBIDDEN_MESSAGE);
    expect(withLock).not.toHaveBeenCalled();
  });

  it("세션 id 형식이 아니면 400", async () => {
    const response = await startRecommended("bad-id");

    expect(response.status).toBe(400);
    expect(withLock).not.toHaveBeenCalled();
  });

  it("지난 세션이면 403, 없는 세션이면 404", async () => {
    expect((await startRecommended("Spast000")).status).toBe(403);
    expect((await startRecommended("Smissing")).status).toBe(404);
    expect(createInProgressBatch).not.toHaveBeenCalled();
  });

  it("정기 시간대가 아닌 정기 세션이면 409", async () => {
    vi.setSystemTime(thursdayAfternoon);

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("지금은 추천 매칭을 시작할 수 없어요.");
    expect(createInProgressBatch).not.toHaveBeenCalled();
  });

  it("새 경기가 붙을 정기 세션이 요청한 세션과 다르면 409", async () => {
    findOrCreateRegularSession.mockResolvedValue(
      makeSession({ id: "Sother00" }),
    );

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(409);
    expect(response.body.error).toBe("지금은 추천 매칭을 시작할 수 없어요.");
    expect(createInProgressBatch).not.toHaveBeenCalled();
  });

  it("게스트는 평점을 넘기지 않고 게스트로 표시해 추천한다", async () => {
    const guest: Player = {
      ...makePlayer("Pguest00", 4.5),
      gender: null,
      isGuest: true,
    };
    getPublicPlayers.mockResolvedValue([...players, guest]);
    sessions = [
      makeSession({
        participantIds: [playerIds[0], playerIds[1], playerIds[2], guest.id],
      }),
    ];

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    const participants =
      vi.mocked(recommendDoublesMatches).mock.calls[0]![0].participants;
    expect(participants.find((member) => member.id === guest.id)).toEqual({
      id: guest.id,
      doublesRating: null,
      isGuest: true,
      gender: null,
    });
    expect(participants.find((member) => member.id === playerIds[1])).toEqual({
      id: playerIds[1],
      doublesRating: 3.1,
      isGuest: false,
      gender: "M",
    });
    expect(getInputPlayerIds(batchInputs()[0]!)).toContain(guest.id);
    expect(response.body.playerStats[guest.id]).toEqual({
      doublesRank: null,
      winStreak: 0,
    });
  });

  describe("평점 반영(rated)", () => {
    it("rated를 이번에 만드는 코트 전부에 적용한다", async () => {
      const response = await startRecommended("Stoday00", { rated: true });

      expect(response.status).toBe(201);
      expect(batchInputs()).toHaveLength(2);
      expect(batchInputs().map((input) => input.ratingExcluded)).toEqual([
        false,
        false,
      ]);
    });

    it("게스트가 든 코트만 rated와 상관없이 미반영이다", async () => {
      const guest: Player = {
        ...makePlayer("Pguest00", 4.5),
        gender: null,
        isGuest: true,
      };
      getPublicPlayers.mockResolvedValue([...players, guest]);
      sessions = [
        makeSession({
          participantIds: [...playerIds.slice(0, 7), guest.id],
        }),
      ];

      const response = await startRecommended("Stoday00", { rated: true });

      expect(response.status).toBe(201);
      const inputs = batchInputs();
      expect(inputs).toHaveLength(2);
      for (const input of inputs) {
        expect(input.ratingExcluded).toBe(
          getInputPlayerIds(input).includes(guest.id),
        );
      }
    });

    it("정기 세션 20시부터는 rated를 생략해도 반영이다", async () => {
      vi.setSystemTime(new Date("2026-11-12T20:00:00+09:00"));

      const response = await startRecommended("Stoday00");

      expect(response.status).toBe(201);
      expect(batchInputs().every((input) => !input.ratingExcluded)).toBe(true);
    });

    it("세션 단위 반영 여부를 추천 계산(ratingExcluded)에 넘겨 코트 판정·가산점이 같은 값을 쓴다", async () => {
      const ratingExcludedInput = () =>
        vi.mocked(recommendDoublesMatches).mock.calls.at(-1)![0].ratingExcluded;

      // 정기 세션 20시 전: rated를 따른다
      expect((await startRecommended("Stoday00")).status).toBe(201);
      expect(ratingExcludedInput()).toBe(true);
      expect((await startRecommended("Stoday00", { rated: true })).status).toBe(201);
      expect(ratingExcludedInput()).toBe(false);

      // 정기 세션 20시부터는 rated를 생략해도 반영이다
      vi.setSystemTime(new Date("2026-11-12T20:00:00+09:00"));
      expect((await startRecommended("Stoday00")).status).toBe(201);
      expect(ratingExcludedInput()).toBe(false);
    });

    it("rated가 boolean이 아니면 400이다", async () => {
      const response = await startRecommended("Stoday00", { rated: "true" });

      expect(response.status).toBe(400);
      expect(createInProgressBatch).not.toHaveBeenCalled();
    });
  });

  it("시작한 경기 선수만 복식 랭킹 순위와 지금 연승 수를 돌려주고, NR은 순위가 null이다", async () => {
    findCompletedMatchOutcomes.mockResolvedValue(
      winsFor(playerIds[2], ["Pghost-a", "Pghost-b"], 3),
    );

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    const body = response.body as StartRecommendedMatchesResponse;
    const courtIds = batchInputs().flatMap(getInputPlayerIds);
    expect(body.restingPlayerIds).toHaveLength(2);
    expect(Object.keys(body.playerStats).sort()).toEqual([...courtIds].sort());
    // 평점 순위는 회원 16명 기준이다. 평점이 가장 높은 16번째 선수가 1위고 NR인 10번째 선수는 랭킹에 없다
    const expectedRank = (index: number) =>
      index === 9 ? null : index > 9 ? 16 - index : 15 - index;
    for (const id of courtIds) {
      const index = playerIds.indexOf(id);
      expect(body.playerStats[id]).toEqual({
        doublesRank: expectedRank(index),
        winStreak: index === 2 ? 3 : 0,
      });
    }
  });

  it("추천 계획의 코트별 특수 유형 판정을 경기 specialMatch로 저장한다", async () => {
    // 두 코트 모두에 연승 회원이 있을 수 있게 두 사람을 연승으로 만든다
    findCompletedMatchOutcomes.mockResolvedValue([
      ...winsFor(playerIds[1], ["Pghost-a", "Pghost-b"], 5),
      ...winsFor(playerIds[6], ["Pghost-c", "Pghost-d"], 6),
    ]);
    sessions = [makeSession({ participantIds: playerIds.slice(0, 8) })];

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    const plan = vi.mocked(recommendDoublesMatches).mock.results[0]!
      .value as ReturnType<typeof recommendDoublesMatches>;
    const inputs = batchInputs();
    expect(inputs).toHaveLength(2);
    expect(inputs.map((input) => input.specialMatch)).toEqual(
      plan.courts.map((court) => court.specialMatch),
    );
    expect(
      inputs.map((input) => input.teams.map((team) => team.players.map((player) => player.id))),
    ).toEqual(plan.courts.map((court) => court.teams));
    const body = response.body as StartRecommendedMatchesResponse;
    for (const [index, input] of inputs.entries()) {
      const courtIds = getInputPlayerIds(input);
      if (courtIds.some((id) => id === playerIds[1] || id === playerIds[6])) {
        expect(["streak_stopper", "champions"]).toContain(
          input.specialMatch?.kind,
        );
        expect(input.specialMatch?.outcome).toBeNull();
      } else {
        expect(input.specialMatch?.kind).not.toBe("streak_stopper");
      }
      expect(body.matches[index]!.specialMatch).toEqual(input.specialMatch);
    }
  });

  it("랭킹 원천을 못 읽으면 특수 유형 없이 시작한다", async () => {
    findCompletedMatchOutcomes.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    expect(
      vi.mocked(recommendDoublesMatches).mock.calls[0]![0].specialPlayers,
    ).toBeUndefined();
    expect(batchInputs()).toHaveLength(2);
    expect(batchInputs().every((input) => input.specialMatch === null)).toBe(
      true,
    );
    expect(response.body.playerStats).toEqual({});
  });

  it("세션 완료 경기를 완료 시각 오름차순으로 승패·시작·완료 시각과 함께 넘기고 완료 전 경기는 뺀다", async () => {
    // 저장소는 기록 시각 최신순으로 준다
    findBySession.mockResolvedValue([
      makeSessionMatch("Mlive000", "created", playerIds.slice(6, 10)),
      makeSessionMatch(
        "Mlate000",
        "completed",
        [playerIds[0], playerIds[2], playerIds[1], playerIds[3]],
        minutesAgo(10),
        [{ scoreA: 5, scoreB: 11 }],
      ),
      makeSessionMatch(
        "Mearly00",
        "completed",
        [playerIds[0], playerIds[1], playerIds[2], playerIds[3]],
        minutesAgo(40),
        [{ scoreA: 11, scoreB: 9 }],
      ),
    ]);
    findInProgressPlayerIds.mockResolvedValue(playerIds.slice(6, 10));

    const response = await startRecommended("Stoday00");

    expect(response.status).toBe(201);
    const recommendSpy = vi.mocked(recommendDoublesMatches);
    expect(recommendSpy).toHaveBeenCalledTimes(1);
    expect(recommendSpy.mock.calls[0]![0].courts).toBe(2);
    expect(recommendSpy.mock.calls[0]![0].completedMatches).toEqual([
      {
        teams: [[playerIds[0], playerIds[1]], [playerIds[2], playerIds[3]]],
        winningTeamIndex: 0,
        startedAt: minutesAgo(120).getTime(),
        completedAt: minutesAgo(40).getTime(),
      },
      {
        teams: [[playerIds[0], playerIds[2]], [playerIds[1], playerIds[3]]],
        winningTeamIndex: 1,
        startedAt: minutesAgo(120).getTime(),
        completedAt: minutesAgo(10).getTime(),
      },
    ]);
  });
});
