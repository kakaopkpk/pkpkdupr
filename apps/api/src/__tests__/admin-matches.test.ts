import type {
  AdminBatchMatchRequest,
  ManagedMatchSession,
  Match,
} from "@pkpkdupr/shared/match";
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

const now = new Date("2026-07-23T10:00:00.000Z");

const buildPlayer = (id: string, gender: Player["gender"]): Player => ({
  isGuest: false,
  id,
  username: id.replace("player-", ""),
  gender,
  status: "active",
  duprRating: null,
  createdAt: now,
  updatedAt: now,
});

const admin = buildPlayer("player-admin", "M");
const playerA = buildPlayer("player-a", "M");
const playerB = buildPlayer("player-b", "M");
const playerC = buildPlayer("player-c", "F");
const playerD = buildPlayer("player-d", "F");

const adminSession: AuthenticatedSession = {
  payload: { playerId: admin.id, isAdmin: true },
  player: admin,
  isFirstLogin: false,
};

const buildMatch = (id: string, overrides: Partial<Match> = {}): Match => ({
  ratingExcluded: false,
  id,
  type: "singles",
  source: "player_created",
  creatorPlayerId: playerA.id,
  status: "completed",
  teams: [
    { id: `${id}-team-a`, name: "Team A", players: [playerA] },
    { id: `${id}-team-b`, name: "Team B", players: [playerC] },
  ],
  scores: [{ scoreA: 11, scoreB: 7 }],
  resultSubmittedByPlayerId: playerA.id,
  resultSubmittedAt: now,
  location: "야탑초등학교",
  matchStartsAt: now,
  completedAt: now,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe("관리자 경기 API", () => {
  beforeEach(() => {
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(adminSession);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("GET /api/admin/match-edit-logs", () => {
    it("고친 회원 아이디와 수정 전·후 스냅샷을 돌려준다", async () => {
      const editedAt = new Date("2026-07-22T12:00:00.000Z");
      vi.spyOn(MatchRepository.prototype, "findEditLogs").mockResolvedValue([
        {
          id: "edit-1",
          matchId: "Medited",
          editedAt,
          editedByPlayerId: playerA.id,
          editedByAdmin: false,
          before: buildMatch("Medited"),
          after: buildMatch("Medited", { scores: [{ scoreA: 7, scoreB: 11 }] }),
        },
        {
          id: "edit-0",
          matchId: "Mother",
          editedAt: new Date("2026-07-20T12:00:00.000Z"),
          editedByPlayerId: "player-gone",
          editedByAdmin: true,
          before: buildMatch("Mother"),
          after: buildMatch("Mother"),
        },
      ]);
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([
        admin,
        playerA,
      ]);

      const response = await request(app)
        .get("/api/admin/match-edit-logs")
        .set("Authorization", "Bearer admin-token");

      expect(response.status).toBe(200);
      expect(response.body.logs[0]).toMatchObject({
        id: "edit-1",
        matchId: "Medited",
        editedAt: editedAt.toISOString(),
        editedByUsername: playerA.username,
        editedByAdmin: false,
        before: { scores: [{ scoreA: 11, scoreB: 7 }] },
        after: { scores: [{ scoreA: 7, scoreB: 11 }] },
      });
      expect(response.body.logs[1]).toMatchObject({
        editedByUsername: null,
        editedByAdmin: true,
      });
    });

    it("관리자가 아니면 403이다", async () => {
      vi.spyOn(
        AuthService.prototype,
        "authenticateAccessToken",
      ).mockResolvedValue({
        ...adminSession,
        payload: { playerId: playerA.id, isAdmin: false },
        player: playerA,
      });
      const findEditLogs = vi.spyOn(MatchRepository.prototype, "findEditLogs");

      const response = await request(app)
        .get("/api/admin/match-edit-logs")
        .set("Authorization", "Bearer member-token");

      expect(response.status).toBe(403);
      expect(findEditLogs).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/admin/match-deletion-logs", () => {
    it("지운 시각 내림차순으로 지운 회원 아이디와 경기 스냅샷을 돌려준다", async () => {
      const newer = new Date("2026-07-22T12:00:00.000Z");
      const older = new Date("2026-07-20T12:00:00.000Z");
      vi.spyOn(MatchRepository.prototype, "findDeletionLogs").mockResolvedValue(
        [
          {
            id: "log-2",
            matchId: "Mnewer",
            deletedAt: newer,
            deletedByPlayerId: admin.id,
            deletedByAdmin: true,
            match: buildMatch("Mnewer"),
          },
          {
            id: "log-1",
            matchId: "Molder",
            deletedAt: older,
            deletedByPlayerId: "player-gone",
            deletedByAdmin: false,
            match: buildMatch("Molder"),
          },
        ],
      );
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([
        admin,
        playerA,
      ]);

      const response = await request(app)
        .get("/api/admin/match-deletion-logs")
        .set("Authorization", "Bearer admin-token");

      expect(response.status).toBe(200);
      expect(response.body.logs).toHaveLength(2);
      expect(response.body.logs[0]).toMatchObject({
        id: "log-2",
        matchId: "Mnewer",
        deletedAt: newer.toISOString(),
        deletedByPlayerId: admin.id,
        deletedByUsername: admin.username,
        deletedByAdmin: true,
        match: { id: "Mnewer", status: "completed" },
      });
      // 지금 회원 목록에 없는 회원이 지운 기록은 아이디가 null이다
      expect(response.body.logs[1]).toMatchObject({
        id: "log-1",
        deletedByUsername: null,
        deletedByAdmin: false,
      });
    });

    it("관리자가 아니면 403이다", async () => {
      vi.spyOn(
        AuthService.prototype,
        "authenticateAccessToken",
      ).mockResolvedValue({
        ...adminSession,
        payload: { playerId: playerA.id, isAdmin: false },
      });
      const findDeletionLogs = vi.spyOn(
        MatchRepository.prototype,
        "findDeletionLogs",
      );

      const response = await request(app)
        .get("/api/admin/match-deletion-logs")
        .set("Authorization", "Bearer member-token");

      expect(response.status).toBe(403);
      expect(findDeletionLogs).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/admin/matches/batch", () => {
    const session: ManagedMatchSession = {
      id: "Ssession1",
      name: "월요 정기운동",
      date: now,
      location: "야탑초등학교",
      participantIds: [],
      matchCount: 0,
      kind: "regular",
      autoCreated: true,
      placementMethod: "manual",
      placementsOverridden: false,
      capacity: null,
      startTime: "18:00",
      endTime: "22:00",
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const batchBody: AdminBatchMatchRequest = {
      sessionId: session.id,
      matches: [
        {
          type: "singles",
          teams: [{ playerIds: [playerA.id] }, { playerIds: [playerC.id] }],
          location: "야탑초등학교",
          matchStartsAt: "2026-07-20T09:10:00.000Z",
          scores: [{ scoreA: 11, scoreB: 4 }],
        },
        {
          type: "unrestricted-doubles",
          teams: [
            { playerIds: [playerA.id, playerB.id] },
            { playerIds: [playerC.id, playerD.id] },
          ],
          location: "야탑초등학교",
          matchStartsAt: "2026-07-20T09:30:00.000Z",
          scores: [{ scoreA: 8, scoreB: 11 }],
        },
      ],
    };
    let addSessionParticipants: MockInstance<
      MatchRepository["addSessionParticipants"]
    >;
    let createCompletedBatch: MockInstance<
      MatchRepository["createCompletedBatch"]
    >;
    let recalculateDuprRatings: MockInstance<
      AuthService["recalculateDuprRatings"]
    >;

    const postBatch = (body: object) =>
      request(app)
        .post("/api/admin/matches/batch")
        .set("Authorization", "Bearer admin-token")
        .send(body);

    beforeEach(() => {
      vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue(admin);
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([
        admin,
        playerA,
        playerB,
        playerC,
        playerD,
      ]);
      vi.spyOn(MatchRepository.prototype, "findSessionById").mockImplementation(
        async (sessionId) => (sessionId === session.id ? session : undefined),
      );
      addSessionParticipants = vi
        .spyOn(MatchRepository.prototype, "addSessionParticipants")
        .mockResolvedValue(undefined);
      createCompletedBatch = vi
        .spyOn(MatchRepository.prototype, "createCompletedBatch")
        .mockImplementation(async (matches) =>
          matches.map((match, index) => ({
            ...match,
            id: `Mbatch${index + 1}`,
            createdAt: now,
            updatedAt: now,
          })),
        );
      recalculateDuprRatings = vi
        .spyOn(AuthService.prototype, "recalculateDuprRatings")
        .mockResolvedValue({
          ratingChangeLogs: [],
          perMatchLogs: [],
          changedPlayerCount: 4,
          restoredMatchDuprSnapshotCount: 0,
          restoredMatchDuprSnapshotMatchCount: 0,
          perMatchLogCount: 0,
        });
    });

    it("이긴 팀 11점 미만 점수도 등록한다(회원 기록 규칙의 예외)", async () => {
      const response = await postBatch({
        ...batchBody,
        matches: [{ ...batchBody.matches[0]!, scores: [{ scoreA: 9, scoreB: 7 }] }],
      });

      expect(response.status).toBe(201);
      const [created] = createCompletedBatch.mock.calls[0]!;
      expect(created.map((match) => match.scores)).toEqual([
        [{ scoreA: 9, scoreB: 7 }],
      ]);
    });

    it("sessionId를 주면 경기를 모두 그 세션에 넣어 한 번에 저장한다", async () => {
      const response = await postBatch(batchBody);

      expect(response.status).toBe(201);
      // 참여자는 저장소 createCompletedBatch가 경기 저장과 같은 트랜잭션에서 넣는다
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(createCompletedBatch).toHaveBeenCalledTimes(1);
      const [created] = createCompletedBatch.mock.calls[0]!;
      expect(created.map((match) => match.session)).toEqual([
        {
          id: session.id,
          name: session.name,
          date: session.date,
          location: session.location,
        },
        {
          id: session.id,
          name: session.name,
          date: session.date,
          location: session.location,
        },
      ]);
      expect(recalculateDuprRatings).toHaveBeenCalledTimes(1);
      expect(recalculateDuprRatings.mock.calls[0]![1]).toMatchObject({
        source: "manual_recalculation",
        sourceLogId: expect.stringMatching(/^admin-match-batch-/),
        perMatchLogs: true,
      });
      expect(response.body).toMatchObject({
        createdCount: 2,
        completedMatchCount: 2,
        changedPlayerCount: 4,
        ratingChangeLogs: [],
      });
      expect(
        response.body.matches.map((match: Match) => match.session?.id),
      ).toEqual([session.id, session.id]);
    });

    describe("평점 반영 여부(ratingExcluded)", () => {
      const guest: Player = { ...playerD, id: "player-guest", isGuest: true };
      const guestBody = {
        matches: [
          batchBody.matches[0]!,
          {
            ...batchBody.matches[1]!,
            teams: [
              { playerIds: [playerA.id, playerB.id] },
              { playerIds: [playerC.id, guest.id] },
            ],
          },
        ],
      };

      beforeEach(() => {
        vi.mocked(AuthService.prototype.getAllPlayers).mockResolvedValue([
          admin,
          playerA,
          playerB,
          playerC,
          playerD,
          guest,
        ]);
      });

      it.each([
        ["생략", {}],
        ["false", { ratingExcluded: false }],
      ])("%s면 반영이고 게스트가 낀 경기만 미반영이다", async (_label, extra) => {
        const response = await postBatch({ ...guestBody, ...extra });

        expect(response.status).toBe(201);
        const [created] = createCompletedBatch.mock.calls[0]!;
        expect(created.map((match) => match.ratingExcluded)).toEqual([
          false,
          true,
        ]);
      });

      it("true면 모든 경기가 미반영이다", async () => {
        const response = await postBatch({ ...guestBody, ratingExcluded: true });

        expect(response.status).toBe(201);
        const [created] = createCompletedBatch.mock.calls[0]!;
        expect(created.map((match) => match.ratingExcluded)).toEqual([
          true,
          true,
        ]);
      });

      it.each([["문자열", "true"], ["null", null], ["숫자", 0]])(
        "boolean이 아닌 값(%s)이면 400이고 아무것도 만들지 않는다",
        async (_label, value) => {
          const response = await postBatch({ ...batchBody, ratingExcluded: value });

          expect(response.status).toBe(400);
          expect(createCompletedBatch).not.toHaveBeenCalled();
        },
      );
    });

    it("없는 세션이면 400이고 아무것도 만들지 않는다", async () => {
      const response = await postBatch({ ...batchBody, sessionId: "Smissing" });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "세션을 찾을 수 없어요." });
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(createCompletedBatch).not.toHaveBeenCalled();
    });

    it.each([
      ["sessionId와 함께", batchBody],
      ["sessionId 없이", { matches: batchBody.matches }],
    ])("session 입력을 %s 보내면 400이고 아무것도 만들지 않는다", async (_label, body) => {
      const response = await postBatch({
        ...body,
        session: {
          name: "번개 세션",
          date: now.toISOString(),
          location: "야탑초등학교",
        },
      });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: "세션은 sessionId로 지정해 주세요.",
      });
      expect(addSessionParticipants).not.toHaveBeenCalled();
      expect(createCompletedBatch).not.toHaveBeenCalled();
    });

    it("sessionId 없이도 경기를 한 번에 저장하고 전체 재계산한다", async () => {
      const response = await postBatch({ matches: batchBody.matches });

      expect(response.status).toBe(201);
      expect(createCompletedBatch).toHaveBeenCalledTimes(1);
      const [created] = createCompletedBatch.mock.calls[0]!;
      expect(created.map((match) => match.session)).toEqual([
        undefined,
        undefined,
      ]);
      expect(recalculateDuprRatings).toHaveBeenCalledTimes(1);
    });

    it("미래 시각 경기가 있으면 400이고 아무것도 만들지 않는다", async () => {
      const future = new Date(Date.now() + 60_000).toISOString();
      const response = await postBatch({
        matches: [
          batchBody.matches[0],
          { ...batchBody.matches[1], matchStartsAt: future },
        ],
      });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: "2번째 경기: 미래 시각 경기는 등록할 수 없어요.",
      });
      expect(createCompletedBatch).not.toHaveBeenCalled();
      expect(recalculateDuprRatings).not.toHaveBeenCalled();
    });

    it("같은 시각(초) 경기는 입력 순서대로 1초씩 뒤로 벌려 저장한다", async () => {
      const base = batchBody.matches[0]!;
      const response = await postBatch({
        matches: [
          { ...base, matchStartsAt: "2026-07-20T03:00:00.000Z" },
          { ...base, matchStartsAt: "2026-07-20T03:00:01.000Z" },
          { ...base, matchStartsAt: "2026-07-20T03:00:00.400Z" },
          { ...base, matchStartsAt: "2026-07-20T03:00:00.000Z" },
        ],
      });

      expect(response.status).toBe(201);
      const [created] = createCompletedBatch.mock.calls[0]!;
      const expected = [
        "2026-07-20T03:00:00.000Z",
        "2026-07-20T03:00:01.000Z",
        "2026-07-20T03:00:02.000Z",
        "2026-07-20T03:00:03.000Z",
      ];
      for (const key of [
        "matchStartsAt",
        "completedAt",
        "resultSubmittedAt",
      ] as const) {
        expect(
          created.map((match) => new Date(match[key]!).toISOString()),
        ).toEqual(expected);
      }
    });

    it("저장 뒤 평점 재계산이 실패하면 500으로 알린다", async () => {
      recalculateDuprRatings.mockRejectedValueOnce(new Error("재계산 실패"));
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      const response = await postBatch(batchBody);

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error:
          "경기는 저장됐지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요.",
      });
      expect(createCompletedBatch).toHaveBeenCalledTimes(1);
      expect(consoleError).toHaveBeenCalled();
    });

    it("저장이 실패하면 400이고 평점을 다시 계산하지 않는다", async () => {
      createCompletedBatch.mockRejectedValueOnce(new Error("저장 실패"));

      const response = await postBatch(batchBody);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: "저장 실패" });
      expect(recalculateDuprRatings).not.toHaveBeenCalled();
    });
  });
});
