import { ADMIN_ISSUED_PASSWORD } from "@pkpkdupr/shared/auth";
import type { ManagedMatchSession, Match } from "@pkpkdupr/shared/match";
import type {
  Player,
  PlayerRatingChangeLog,
  StoredPlayerDupr,
} from "@pkpkdupr/shared/player";
import request from "supertest";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from "vitest";
import { db } from "../db";
import { app } from "../index";
import { MatchRepository } from "../repositories/MatchRepository";
import {
  AuthService,
  type AuthenticatedSession,
} from "../services/AuthService";
import {
  AuthEmailExistsError,
  SupabaseAuthAdmin,
} from "../services/supabaseAuthAdmin";
import type { RatingServiceContract } from "../services/RatingContract";
import {
  buildRankingResponse,
  countAchievementHolders,
  createRankingContext,
  findAchievementsEarnedByMatches,
  findEndedSessions,
  type RankingMatch,
  type RankingSession,
} from "../services/RankingService";
import { buildSpecialMatchCandidatePlayers } from "../services/SpecialMatchService";

// 2026-11-12는 목요일, 2026-11-11은 수요일(정기 세션 요일이 아님)이다.
const thursdayMorning = new Date("2026-11-12T10:00:00+09:00");
const wednesdayMorning = new Date("2026-11-11T10:00:00+09:00");

const makePlayer = (id: string, overrides: Partial<Player> = {}): Player => ({
  id,
  username: id,
  gender: "M",
  status: "active",
  isGuest: false,
  duprRating: { singles: 3.5, doubles: 3.5 },
  createdAt: thursdayMorning,
  updatedAt: thursdayMorning,
  ...overrides,
});

const requester = makePlayer("Pmember1");
const partner = makePlayer("Pmember2", { gender: "F" });
const opponentM = makePlayer("Pmember3");
const opponentF = makePlayer("Pmember4", { gender: "F" });
const guest = makePlayer("Pguest01", {
  username: "guest_kim",
  gender: null,
  isGuest: true,
  duprRating: null,
});

const requesterSession: AuthenticatedSession = {
  payload: { playerId: requester.id, isAdmin: false },
  player: requester,
  isFirstLogin: false,
};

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
  createdAt: thursdayMorning,
  updatedAt: thursdayMorning,
  ...overrides,
});

const buildMatch = (overrides: Partial<Match> = {}): Match => ({
  id: "Mmatch01",
  type: "unrestricted-doubles",
  source: "player_created",
  creatorPlayerId: requester.id,
  status: "completed",
  teams: [
    { id: "team-a", name: "Team A", players: [requester, partner] },
    { id: "team-b", name: "Team B", players: [opponentM, guest] },
  ],
  scores: [{ scoreA: 11, scoreB: 7 }],
  resultSubmittedByPlayerId: requester.id,
  resultSubmittedAt: wednesdayMorning,
  location: "야탑초등학교",
  matchStartsAt: wednesdayMorning,
  completedAt: wednesdayMorning,
  createdAt: wednesdayMorning,
  updatedAt: wednesdayMorning,
  ratingExcluded: true,
  ...overrides,
});

const useNow = (now: Date) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("POST /api/match-sessions/:sessionId/guests", () => {
  let sessionDate: Date;
  let storedUsernames: Set<string>;
  let createGuestParticipant: MockInstance<
    typeof db.matches.createGuestParticipant
  >;
  let notifySessionsChanged: MockInstance<
    MatchRepository["notifySessionsChanged"]
  >;
  let createAuthUser: MockInstance<SupabaseAuthAdmin["createUser"]>;
  let deleteAuthUser: MockInstance<SupabaseAuthAdmin["deleteUser"]>;

  beforeEach(() => {
    useNow(thursdayMorning);
    sessionDate = new Date("2026-11-12T00:00:00+09:00");
    storedUsernames = new Set();
    createAuthUser = vi
      .spyOn(SupabaseAuthAdmin.prototype, "createUser")
      .mockResolvedValue("auth-guest");
    deleteAuthUser = vi
      .spyOn(SupabaseAuthAdmin.prototype, "deleteUser")
      .mockResolvedValue();
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(requesterSession);
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue();
    vi.spyOn(MatchRepository.prototype, "findSessionById").mockImplementation(
      async () => makeSession({ date: sessionDate }),
    );
    notifySessionsChanged = vi.spyOn(
      MatchRepository.prototype,
      "notifySessionsChanged",
    );
    vi.spyOn(db.players, "findByUsernameIgnoringCase").mockImplementation(
      async (username) =>
        storedUsernames.has(username.toLowerCase())
          ? ({
              ...requester,
              username,
              authUserId: null,
              isFirstLogin: false,
              guestAddedByPlayerId: null,
              guestAddedSessionId: null,
            } as Awaited<
              ReturnType<typeof db.players.findByUsernameIgnoringCase>
            >)
          : undefined,
    );
    // 게스트 생성과 참여자 추가를 한 트랜잭션으로 하는 저장소. 성공해야만 아이디가 남는다.
    createGuestParticipant = vi
      .spyOn(db.matches, "createGuestParticipant")
      .mockImplementation(async (_sessionId, input) => {
        storedUsernames.add(input.username.toLowerCase());
        return {
          ...input,
          gender: input.gender ?? null,
          isGuest: input.isGuest ?? false,
          guestAddedByPlayerId: input.guestAddedByPlayerId ?? null,
          guestAddedSessionId: input.guestAddedSessionId ?? null,
          duprRating: null,
          authUserId: input.authUserId ?? null,
          isFirstLogin: input.isFirstLogin ?? false,
        } as any;
      });
  });

  const addGuest = (username: unknown, sessionId = "Scustom1") =>
    request(app)
      .post(`/api/match-sessions/${sessionId}/guests`)
      .set("Authorization", "Bearer token")
      .send({ username });

  it("게스트를 만들고 세션 참여자로 넣어 201로 돌려준다(로그인 계정 함께 발급)", async () => {
    const response = await addGuest(" guest_kim ");

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      username: "guest_kim",
      gender: null,
      status: "active",
      isGuest: true,
      duprRating: null,
    });
    // 추가 정보·Auth 연결은 공개 응답에 내보내지 않는다
    expect(response.body).not.toHaveProperty("guestAddedByPlayerId");
    expect(response.body).not.toHaveProperty("guestAddedSessionId");
    expect(response.body).not.toHaveProperty("authUserId");

    expect(createGuestParticipant).toHaveBeenCalledTimes(1);
    const [sessionId, input] = createGuestParticipant.mock.calls[0]!;
    expect(sessionId).toBe("Scustom1");
    expect(input).toMatchObject({
      id: response.body.id,
      username: "guest_kim",
      gender: null,
      status: "active",
      isGuest: true,
      guestAddedByPlayerId: requester.id,
      guestAddedSessionId: "Scustom1",
    });
    // 같은 아이디로 임시 비밀번호 계정을 만들고 첫 로그인 비밀번호 변경을 켠다
    expect(createAuthUser).toHaveBeenCalledWith({
      email: expect.stringMatching(/^guest_kim@/),
      password: ADMIN_ISSUED_PASSWORD,
    });
    expect(input).toMatchObject({ authUserId: "auth-guest", isFirstLogin: true });
    expect(notifySessionsChanged).toHaveBeenCalledWith(["Scustom1"]);
  });

  it("같은 이메일의 Auth 사용자가 이미 있으면 409이고 게스트를 만들지 않는다", async () => {
    createAuthUser.mockRejectedValueOnce(new AuthEmailExistsError("guest_kim@example.com"));

    const response = await addGuest("guest_kim");

    expect(response.status).toBe(409);
    expect(createGuestParticipant).not.toHaveBeenCalled();
  });

  it("미래 세션에도 추가할 수 있다", async () => {
    sessionDate = new Date("2026-11-16T00:00:00+09:00");

    const response = await addGuest("guest_lee");

    expect(response.status).toBe(201);
  });

  it("아이디 형식이 틀리면 400이고 아무것도 만들지 않는다", async () => {
    for (const username of ["", "게스트", "a b", undefined]) {
      const response = await addGuest(username);
      expect(response.status).toBe(400);
    }
    expect(createGuestParticipant).not.toHaveBeenCalled();
    expect(notifySessionsChanged).not.toHaveBeenCalled();
  });

  it("대소문자 무시로 이미 있는 아이디면 409", async () => {
    storedUsernames.add("pmember1");

    const response = await addGuest("PMEMBER1");

    expect(response.status).toBe(409);
    expect(createGuestParticipant).not.toHaveBeenCalled();
    expect(notifySessionsChanged).not.toHaveBeenCalled();
  });

  it("동시 요청으로 유니크 위반이 나도 409", async () => {
    createGuestParticipant.mockRejectedValue(
      Object.assign(new Error("duplicate key"), { code: "23505" }),
    );

    const response = await addGuest("guest_kim");

    expect(response.status).toBe(409);
    expect(notifySessionsChanged).not.toHaveBeenCalled();
    expect(deleteAuthUser).toHaveBeenCalledWith("auth-guest");
  });

  it("참여자 추가가 실패하면 500이고, 같은 아이디로 다시 요청하면 만들어진다", async () => {
    createGuestParticipant.mockRejectedValueOnce(
      new Error("insert or update on table violates foreign key constraint"),
    );

    const failed = await addGuest("guest_kim");

    expect(failed.status).toBe(500);
    expect(notifySessionsChanged).not.toHaveBeenCalled();
    // 먼저 만든 Auth 사용자를 지워 같은 아이디로 다시 만들 수 있다
    expect(deleteAuthUser).toHaveBeenCalledWith("auth-guest");

    const retried = await addGuest("guest_kim");

    expect(retried.status).toBe(201);
    expect(retried.body).toMatchObject({ username: "guest_kim" });
    expect(createGuestParticipant).toHaveBeenCalledTimes(2);
    expect(notifySessionsChanged).toHaveBeenCalledTimes(1);
  });

  it("지난 세션이면 403", async () => {
    sessionDate = new Date("2026-11-11T00:00:00+09:00");

    const response = await addGuest("guest_kim");

    expect(response.status).toBe(403);
    expect(createGuestParticipant).not.toHaveBeenCalled();
  });

  it("세션이 없으면 404, 세션 ID 형식이 틀리면 400", async () => {
    vi.spyOn(MatchRepository.prototype, "findSessionById").mockResolvedValue(
      undefined,
    );

    expect((await addGuest("guest_kim")).status).toBe(404);
    expect((await addGuest("guest_kim", "not-a-session")).status).toBe(400);
    expect(createGuestParticipant).not.toHaveBeenCalled();
  });
});

describe("게스트가 낀 경기 기록·수정의 ratingExcluded", () => {
  let publicPlayers: Player[];
  let applyMatchResult: MockInstance<
    AuthService["applyMatchResultToRatings"]
  >;

  beforeEach(() => {
    useNow(wednesdayMorning);
    publicPlayers = [requester, partner, opponentM, opponentF, guest];
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(requesterSession);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue(
      requester,
    );
    vi.spyOn(AuthService.prototype, "getPublicPlayers").mockImplementation(
      async () => publicPlayers,
    );
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue();
    vi.spyOn(
      MatchRepository.prototype,
      "findCompletedMatchOutcomes",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "getPlayerRatingChangeLogs",
    ).mockResolvedValue([]);
    // 경기 저장 응답의 새 업적은 랭킹 원천(전원의 평점 로그·회원·세션)으로 계산한다
    vi.spyOn(
      MatchRepository.prototype,
      "getAllRatingChangeLogs",
    ).mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "findSessionsWithParticipantIds",
    ).mockResolvedValue([]);
    vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
    vi.spyOn(
      MatchRepository.prototype,
      "addSessionParticipants",
    ).mockResolvedValue(undefined);
    applyMatchResult = vi
      .spyOn(AuthService.prototype, "applyMatchResultToRatings")
      .mockResolvedValue({ ratingChangeLogs: [], changedPlayerCount: 0 });
  });

  describe("POST /api/matches", () => {
    let create: MockInstance<MatchRepository["createRecordedMatch"]>;

    beforeEach(() => {
      create = vi
        .spyOn(MatchRepository.prototype, "createRecordedMatch")
        .mockImplementation(async (input) => ({
          match: {
            ...input,
            id: "Mmatch01",
            createdAt: wednesdayMorning,
            updatedAt: wednesdayMorning,
          },
          duplicate: false,
        }));
    });

    const record = (teamB: string[], rated?: boolean) =>
      request(app)
        .post("/api/matches")
        .set("Authorization", "Bearer token")
        .send({
          teams: [
            { playerIds: [requester.id, partner.id] },
            { playerIds: teamB },
          ],
          location: "야탑초등학교",
          scores: [{ scoreA: 11, scoreB: 7 }],
          rated,
        });

    it("게스트가 한 명이라도 있으면 rated가 true여도 ratingExcluded=true로 저장하고 응답에 싣는다", async () => {
      const response = await record([opponentM.id, guest.id], true);

      expect(response.status).toBe(201);
      expect(create.mock.calls[0]![0]).toMatchObject({
        status: "completed",
        ratingExcluded: true,
      });
      expect(response.body.ratingExcluded).toBe(true);
    });

    it("정회원끼리 반영을 고른 경기는 ratingExcluded=false로 평점에 반영한다", async () => {
      const response = await record([opponentM.id, opponentF.id], true);

      expect(response.status).toBe(201);
      expect(create.mock.calls[0]![0]).toMatchObject({ ratingExcluded: false });
      expect(applyMatchResult).toHaveBeenCalledTimes(1);
    });

    it("게스트가 낀 경기도 정회원은 새 업적을 받고, 게스트 본인은 받지 않는다", async () => {
      // 업적 기준 시각(2026-11-17) 뒤에 기록한다
      const recordedAt = new Date("2026-11-19T10:00:00+09:00");
      vi.setSystemTime(recordedAt);
      vi.mocked(
        MatchRepository.prototype.findCompletedMatchOutcomes,
      ).mockResolvedValue([
        {
          id: "Mmatch01",
          type: "unrestricted-doubles",
          sessionId: null,
          matchStartsAt: recordedAt,
          completedAt: recordedAt,
          teamPlayerIds: [
            [requester.id, partner.id],
            [opponentM.id, guest.id],
          ],
          scores: [{ scoreA: 11, scoreB: 7 }],
          ratingExcluded: true,
        },
      ]);

      const response = await record([opponentM.id, guest.id]);

      expect(response.status).toBe(201);
      const holderIds = new Set(
        (response.body.newAchievements as { playerId: string }[]).map(
          (item) => item.playerId,
        ),
      );
      expect(holderIds).toEqual(
        new Set([requester.id, partner.id, opponentM.id]),
      );
      expect(response.body.achievementPoints).not.toHaveProperty(guest.id);
    });
  });

  describe("GET /api/matches/:matchId", () => {
    it("게스트가 낀 완료 경기도 이 경기로 받은 업적을 싣고, 게스트 본인 업적은 없다", async () => {
      // 업적 기준 시각(2026-11-17) 뒤 경기
      const recordedAt = new Date("2026-11-19T10:00:00+09:00");
      vi.setSystemTime(recordedAt);
      const match = buildMatch({
        matchStartsAt: recordedAt,
        completedAt: recordedAt,
      });
      vi.spyOn(
        MatchRepository.prototype,
        "findByIdWithRatingChanges",
      ).mockResolvedValue({ match, ratingChanges: [] });
      vi.mocked(
        MatchRepository.prototype.findCompletedMatchOutcomes,
      ).mockResolvedValue([
        {
          id: match.id,
          type: match.type,
          sessionId: null,
          matchStartsAt: recordedAt,
          completedAt: recordedAt,
          teamPlayerIds: [
            [requester.id, partner.id],
            [opponentM.id, guest.id],
          ],
          scores: match.scores ?? [],
          ratingExcluded: true,
        },
      ]);
      vi.mocked(AuthService.prototype.getAllPlayers).mockResolvedValue(
        [requester, partner, opponentM, guest] as Awaited<
          ReturnType<AuthService["getAllPlayers"]>
        >,
      );

      const response = await request(app)
        .get(`/api/matches/${match.id}`)
        .set("Authorization", "Bearer token");

      expect(response.status).toBe(200);
      const holderIds = new Set(
        (response.body.achievements as { playerId: string }[]).map(
          (item) => item.playerId,
        ),
      );
      expect(holderIds).toEqual(
        new Set([requester.id, partner.id, opponentM.id]),
      );
    });
  });

  describe("PUT /api/matches/:matchId", () => {
    let existing: Match;
    let updateRecordedMatch: MockInstance<
      MatchRepository["updateRecordedMatch"]
    >;
    let recalculate: MockInstance<AuthService["recalculateDuprRatings"]>;

    beforeEach(() => {
      vi.spyOn(MatchRepository.prototype, "findById").mockImplementation(
        async () => existing,
      );
      updateRecordedMatch = vi
        .spyOn(MatchRepository.prototype, "updateRecordedMatch")
        .mockImplementation(async (matchId, input) => ({
          ...existing,
          id: matchId,
          type: input.type,
          teams: input.teams,
          scores: input.scores,
          status: "completed",
          completedAt: existing.completedAt ?? input.resultSubmittedAt,
          ratingExcluded: input.ratingExcluded,
        }));
      recalculate = vi
        .spyOn(AuthService.prototype, "recalculateDuprRatings")
        .mockResolvedValue({
          ratingChangeLogs: [],
          perMatchLogs: [],
          changedPlayerCount: 0,
          restoredMatchDuprSnapshotCount: 0,
          restoredMatchDuprSnapshotMatchCount: 0,
          perMatchLogCount: 0,
        });
    });

    const update = (teamB: string[]) =>
      request(app)
        .put(`/api/matches/${existing.id}`)
        .set("Authorization", "Bearer token")
        .send({
          teams: [
            { playerIds: [requester.id, partner.id] },
            { playerIds: teamB },
          ],
          location: "야탑초등학교",
          scores: [{ scoreA: 11, scoreB: 9 }],
        });

    it("미반영 완료 경기의 게스트를 정회원으로 바꿔도 미반영을 유지하고 전체 재계산한다", async () => {
      existing = buildMatch({ ratingExcluded: true });

      const response = await update([opponentM.id, opponentF.id]);

      expect(response.status).toBe(200);
      expect(updateRecordedMatch.mock.calls[0]![1]).toMatchObject({
        ratingExcluded: true,
      });
      expect(response.body.ratingExcluded).toBe(true);
      expect(recalculate).toHaveBeenCalledTimes(1);
    });

    it("반영 경기에 수정으로 게스트가 들어오면 미반영으로 바뀐다", async () => {
      existing = buildMatch({
        ratingExcluded: false,
        teams: [
          { id: "team-a", name: "Team A", players: [requester, partner] },
          { id: "team-b", name: "Team B", players: [opponentM, opponentF] },
        ],
      });

      const response = await update([opponentM.id, guest.id]);

      expect(response.status).toBe(200);
      expect(updateRecordedMatch.mock.calls[0]![1]).toMatchObject({
        ratingExcluded: true,
      });
      expect(recalculate).toHaveBeenCalledTimes(1);
    });

    it("같은 참가자로 점수만 고치면, 그사이 게스트가 정회원이 됐어도 미반영을 유지한다", async () => {
      existing = buildMatch({ ratingExcluded: true });
      publicPlayers = publicPlayers.map((player) =>
        player.id === guest.id ? { ...player, isGuest: false } : player,
      );

      const response = await update([opponentM.id, guest.id]);

      expect(response.status).toBe(200);
      expect(updateRecordedMatch.mock.calls[0]![1]).toMatchObject({
        ratingExcluded: true,
      });
    });

    it("진행 중 경기에 첫 점수를 넣을 때 게스트가 있으면 미반영으로 완료한다", async () => {
      existing = buildMatch({
        status: "created",
        scores: [],
        completedAt: null,
        resultSubmittedByPlayerId: null,
        resultSubmittedAt: null,
        ratingExcluded: false,
      });

      const response = await update([opponentM.id, guest.id]);

      expect(response.status).toBe(200);
      expect(updateRecordedMatch.mock.calls[0]![1]).toMatchObject({
        ratingExcluded: true,
      });
      expect(recalculate).not.toHaveBeenCalled();
      expect(applyMatchResult).toHaveBeenCalledTimes(1);
    });

    describe("진행 중 경기 첫 점수의 평점 반영", () => {
      // 2026-11-12(목) 정기 세션
      const regularSessionInfo = {
        id: "Sregular",
        name: "목요 정기운동",
        date: new Date("2026-11-12T18:00:00+09:00"),
        location: "야탑초등학교",
        kind: "regular" as const,
      };
      const memberTeams: Match["teams"] = [
        { id: "team-a", name: "Team A", players: [requester, partner] },
        { id: "team-b", name: "Team B", players: [opponentM, opponentF] },
      ];
      const startedMatch = (
        startsAt: Date,
        overrides: Partial<Match> = {},
      ): Match =>
        buildMatch({
          status: "created",
          teams: memberTeams,
          scores: [],
          completedAt: null,
          resultSubmittedByPlayerId: null,
          resultSubmittedAt: null,
          matchStartsAt: startsAt,
          createdAt: startsAt,
          updatedAt: startsAt,
          ...overrides,
        });

      beforeEach(() => {
        useNow(new Date("2026-11-12T20:40:00+09:00"));
      });

      it("고정 규칙이 없으면 시작 때 저장한 값을 그대로 쓴다", async () => {
        existing = startedMatch(new Date("2026-11-12T20:10:00+09:00"), {
          ratingExcluded: true,
        });

        const response = await update([opponentM.id, opponentF.id]);

        expect(response.status).toBe(200);
        expect(updateRecordedMatch.mock.calls[0]![1]).toMatchObject({
          ratingExcluded: true,
        });
      });

      it("정기 세션 19:59 시작은 저장값을 따르고, 20:00 시작은 저장값이 미반영이어도 반영이다", async () => {
        existing = startedMatch(new Date("2026-11-12T19:59:00+09:00"), {
          session: regularSessionInfo,
          ratingExcluded: true,
        });
        expect((await update([opponentM.id, opponentF.id])).status).toBe(200);
        expect(updateRecordedMatch.mock.calls[0]![1].ratingExcluded).toBe(
          true,
        );

        existing = startedMatch(new Date("2026-11-12T20:00:00+09:00"), {
          session: regularSessionInfo,
          ratingExcluded: true,
        });
        expect((await update([opponentM.id, opponentF.id])).status).toBe(200);
        expect(updateRecordedMatch.mock.calls[1]![1].ratingExcluded).toBe(
          false,
        );
      });

      it("대회 세션 경기는 저장값이 미반영이어도 반영이고, 게스트가 있으면 미반영이다", async () => {
        const tournamentInfo = {
          ...regularSessionInfo,
          id: "Stourney",
          name: "대회",
          kind: "tournament" as const,
        };
        existing = startedMatch(new Date("2026-11-12T19:00:00+09:00"), {
          session: tournamentInfo,
          ratingExcluded: true,
        });
        expect((await update([opponentM.id, opponentF.id])).status).toBe(200);
        expect(updateRecordedMatch.mock.calls[0]![1].ratingExcluded).toBe(
          false,
        );

        existing = startedMatch(new Date("2026-11-12T19:00:00+09:00"), {
          session: tournamentInfo,
          ratingExcluded: false,
        });
        expect((await update([opponentM.id, guest.id])).status).toBe(200);
        expect(updateRecordedMatch.mock.calls[1]![1].ratingExcluded).toBe(
          true,
        );
      });
    });

    it("회원이 보낸 rated는 읽지 않아 완료 경기의 반영 여부가 바뀌지 않는다", async () => {
      existing = buildMatch({
        ratingExcluded: true,
        teams: [
          { id: "team-a", name: "Team A", players: [requester, partner] },
          { id: "team-b", name: "Team B", players: [opponentM, opponentF] },
        ],
      });

      const response = await request(app)
        .put(`/api/matches/${existing.id}`)
        .set("Authorization", "Bearer token")
        .send({
          teams: [
            { playerIds: [requester.id, partner.id] },
            { playerIds: [opponentM.id, opponentF.id] },
          ],
          location: "야탑초등학교",
          scores: [{ scoreA: 11, scoreB: 9 }],
          rated: true,
        });

      expect(response.status).toBe(200);
      expect(updateRecordedMatch.mock.calls[0]![1]).toMatchObject({
        ratingExcluded: true,
      });
    });
  });
});

describe("평점 반영에서 ratingExcluded 경기 제외", () => {
  const createState = (rating: number): StoredPlayerDupr => ({
    rating: { singles: rating, doubles: rating },
    metrics: {
      singles: { confidence: 50, accuracy: null },
      doubles: { confidence: 50, accuracy: null },
    },
  });

  const storedPlayer = (player: Player, state: StoredPlayerDupr | null) => ({
    ...player,
    duprRating: state ? JSON.stringify(state) : null,
    authUserId: null,
    isFirstLogin: false,
    guestAddedByPlayerId: null,
    guestAddedSessionId: null,
  });

  let storedPlayers: Map<string, ReturnType<typeof storedPlayer>>;
  let updateDuprState: MockInstance<typeof db.players.updateDuprState>;
  let replayMatch: Mock<RatingServiceContract["replayMatch"]>;
  let service: AuthService;

  beforeEach(() => {
    storedPlayers = new Map(
      [requester, partner, opponentM, opponentF].map((player) => [
        player.id,
        storedPlayer(player, createState(3.5)),
      ]),
    );
    storedPlayers.set(guest.id, storedPlayer(guest, null));

    vi.spyOn(db.ratingWriteLock, "run").mockImplementation((fn) => fn());
    // 재계산 쓰기 트랜잭션 저장소 대신 아래에서 감시하는 풀 저장소로 쓴다
    vi.spyOn(db.ratingWriteTransaction, "run").mockImplementation((fn) =>
      fn(db),
    );
    vi.spyOn(db.players, "findAll").mockImplementation(
      async () => [...storedPlayers.values()] as any,
    );
    vi.spyOn(db.players, "findById").mockImplementation(
      async (playerId) => storedPlayers.get(playerId) as any,
    );
    vi.spyOn(db.matches, "fillMissingParticipantDuprSnapshots").mockResolvedValue(
      { updatedParticipantCount: 0, updatedMatchCount: 0 },
    );
    vi.spyOn(db.matches, "findPreviousCompletedAt").mockResolvedValue(null);
    vi.spyOn(db.playerRatingChangeLogs, "findByMatchId").mockResolvedValue([]);
    vi.spyOn(db.playerRatingChangeLogs, "create").mockImplementation(
      async (log) => log,
    );
    vi.spyOn(db.playerRatingChangeLogs, "replaceMatchCompleted").mockImplementation(
      async (logs) => logs,
    );
    updateDuprState = vi
      .spyOn(db.players, "updateDuprState")
      .mockImplementation(async (playerId, duprState) => {
        const updated = {
          ...storedPlayers.get(playerId)!,
          duprRating: JSON.stringify(duprState),
        };
        storedPlayers.set(playerId, updated);
        return updated as any;
      });

    // 이긴 팀 +0.1, 진 팀 -0.1
    replayMatch = vi.fn<RatingServiceContract["replayMatch"]>((input) =>
      Object.fromEntries(
        input.participants.map((participant) => {
          const delta =
            participant.teamIndex === input.winnerTeamIndex ? 0.1 : -0.1;
          return [
            participant.playerId,
            {
              ...participant.state,
              rating: {
                singles: participant.state.rating.singles,
                doubles: participant.state.rating.doubles + delta,
              },
            },
          ];
        }),
      ),
    );
    service = new AuthService({
      replayMatch,
    });
  });

  it("증분 반영: 게스트가 낀 경기는 평점·로그를 남기지 않는다", async () => {
    const match = buildMatch({ ratingExcluded: true });
    vi.spyOn(db.matches, "findById").mockResolvedValue(match);

    const result = await service.applyMatchResultToRatings(match);

    expect(result).toEqual({ ratingChangeLogs: [], changedPlayerCount: 0 });
    expect(replayMatch).not.toHaveBeenCalled();
    expect(updateDuprState).not.toHaveBeenCalled();
  });

  it("증분 반영: 정회원끼리 경기는 평점에 반영한다", async () => {
    const match = buildMatch({
      ratingExcluded: false,
      teams: [
        { id: "team-a", name: "Team A", players: [requester, partner] },
        { id: "team-b", name: "Team B", players: [opponentM, opponentF] },
      ],
    });
    vi.spyOn(db.matches, "findById").mockResolvedValue(match);

    const result = await service.applyMatchResultToRatings(match);

    expect(replayMatch).toHaveBeenCalledTimes(1);
    expect(result.ratingChangeLogs).toHaveLength(4);
    expect(updateDuprState).toHaveBeenCalledTimes(4);
  });

  it("전체 재계산: 게스트 경기는 승급 뒤에도 평점·경기별 로그에 넣지 않는다", async () => {
    // 승급해 정회원이 된 뒤 재계산해도 저장된 ratingExcluded로 계속 뺀다
    const promotedGuest = { ...guest, isGuest: false, gender: "M" as const };
    storedPlayers.set(guest.id, storedPlayer(promotedGuest, null));
    const excluded = buildMatch({
      id: "Mexclude",
      ratingExcluded: true,
      teams: [
        { id: "team-a", name: "Team A", players: [requester, partner] },
        { id: "team-b", name: "Team B", players: [opponentM, promotedGuest] },
      ],
    });
    const rated = buildMatch({
      id: "Mrated01",
      ratingExcluded: false,
      completedAt: new Date(wednesdayMorning.getTime() + 60_000),
      teams: [
        { id: "team-a", name: "Team A", players: [requester, partner] },
        { id: "team-b", name: "Team B", players: [opponentM, opponentF] },
      ],
    });

    const summary = await service.recalculateDuprRatings(
      async () => [excluded, rated],
      { perMatchLogs: true },
    );

    expect(replayMatch).toHaveBeenCalledTimes(1);
    expect(
      replayMatch.mock.calls[0]![0].participants.map(
        (participant) => participant.playerId,
      ),
    ).not.toContain(guest.id);
    const loggedMatchIds = new Set(
      summary.perMatchLogs.map((log: PlayerRatingChangeLog) =>
        log.sourceLogId.replace(/^match-completed-/, "").replace(/-\d+$/, ""),
      ),
    );
    expect([...loggedMatchIds]).toEqual(["Mrated01"]);
    expect(updateDuprState).not.toHaveBeenCalledWith(
      guest.id,
      expect.anything(),
    );
  });
});

describe("게스트가 낀 경기 집계(평점에만 빼고 연승·업적·통계에 센다)", () => {
  const completedAt = new Date("2026-11-09T19:00:00+09:00");
  const outcome = (
    id: string,
    teamPlayerIds: [string[], string[]],
    ratingExcluded: boolean,
    overrides: Partial<RankingMatch> = {},
  ): RankingMatch => ({
    id,
    type: "unrestricted-doubles",
    sessionId: null,
    matchStartsAt: completedAt,
    completedAt,
    teamPlayerIds,
    scores: [{ scoreA: 11, scoreB: 5 }],
    ratingExcluded,
    ...overrides,
  });
  const rankingSession = (
    id: string,
    date: Date,
    overrides: Partial<RankingSession> = {},
  ): RankingSession => ({
    id,
    name: id,
    kind: "custom",
    date,
    startTime: null,
    endTime: null,
    location: "탄천",
    participantIds: [],
    ...overrides,
  });

  it("게스트는 순위·NR 목록에 없고, 게스트가 낀 경기는 경기 수·연승에 센다", () => {
    const ratedGuest = { ...guest, duprRating: { singles: 4, doubles: 4 } };
    const context = createRankingContext(
      [
        requester,
        partner,
        opponentM,
        opponentF,
        ratedGuest,
        { ...guest, id: "Pguest02", username: "guest_lee" },
      ],
      [],
      [
        outcome(
          "Mrated01",
          [
            [requester.id, partner.id],
            [opponentM.id, opponentF.id],
          ],
          false,
        ),
        outcome(
          "Mexclude",
          [
            [requester.id, partner.id],
            [opponentM.id, ratedGuest.id],
          ],
          true,
          { completedAt: new Date(completedAt.getTime() + 60_000) },
        ),
      ],
    );

    const response = buildRankingResponse({
      context,
      category: "doubles",
      sessions: [],
      now: thursdayMorning,
    });

    const rankedIds = response.entries.map((entry) => entry.player.id);
    expect(rankedIds).not.toContain(ratedGuest.id);
    expect(rankedIds).toHaveLength(4);
    expect(response.unrated.map((entry) => entry.player.id)).not.toContain(
      "Pguest02",
    );
    expect(
      response.entries.find((entry) => entry.player.id === requester.id),
    ).toMatchObject({ matchCount: 2, winStreak: 2 });
  });

  it("순위 변동 기준 세션은 평점 반영 경기가 있는 세션만 본다", () => {
    const ratedSession = rankingSession(
      "Srated01",
      new Date("2026-11-09T00:00:00+09:00"),
    );
    const guestSession = rankingSession(
      "Sguest01",
      new Date("2026-11-10T00:00:00+09:00"),
    );
    const context = createRankingContext(
      [requester, partner, opponentM, guest],
      [],
      [
        outcome(
          "Mrated01",
          [
            [requester.id, partner.id],
            [opponentM.id, opponentF.id],
          ],
          false,
          { sessionId: ratedSession.id },
        ),
        outcome(
          "Mexclude",
          [
            [requester.id, partner.id],
            [opponentM.id, guest.id],
          ],
          true,
          {
            sessionId: guestSession.id,
            completedAt: new Date("2026-11-10T19:00:00+09:00"),
          },
        ),
      ],
    );

    const response = buildRankingResponse({
      context,
      category: "doubles",
      sessions: [ratedSession, guestSession],
      now: thursdayMorning,
    });

    expect(response.baselineSessionId).toBe(ratedSession.id);
  });

  describe("업적", () => {
    // 업적 기준 시각(2026-11-17) 뒤 목요일 세션
    const sessionDate = new Date("2026-11-19T00:00:00+09:00");
    const session = rankingSession("Sguest01", sessionDate);
    const guestMatches = Array.from({ length: 4 }, (_, index) =>
      outcome(
        `Mguest0${index + 1}`,
        [
          [requester.id, partner.id],
          [opponentM.id, guest.id],
        ],
        true,
        {
          sessionId: session.id,
          completedAt: new Date(
            new Date("2026-11-19T19:00:00+09:00").getTime() + index * 60_000,
          ),
        },
      ),
    );
    const context = createRankingContext(
      [requester, partner, opponentM, guest],
      [],
      guestMatches,
    );
    const endedSessions = findEndedSessions(
      context,
      [session],
      new Date("2026-11-21T10:00:00+09:00"),
    );

    it("게스트가 낀 경기로도 업적(무패 세션 포함)을 받고, 게스트 본인은 받지 않는다", () => {
      const earned = findAchievementsEarnedByMatches(
        context,
        endedSessions,
        new Set(guestMatches.map((match) => match.id)),
        [requester.id, guest.id],
        session.id,
      );

      expect(
        earned.filter((item) => item.playerId === guest.id),
      ).toEqual([]);
      expect(
        earned.find(
          (item) =>
            item.playerId === requester.id &&
            item.achievementId === "unbeaten-session",
        ),
      ).toMatchObject({
        earnedSource: { kind: "session", sessionId: session.id },
        earnedAt: guestMatches[3]!.completedAt,
      });
      expect(
        earned.some(
          (item) =>
            item.playerId === requester.id && item.achievementId === "matches-1",
        ),
      ).toBe(true);
    });

    it("업적별 받은 회원 수에 게스트를 세지 않는다", () => {
      expect(countAchievementHolders(context, endedSessions)["matches-1"]).toBe(
        3,
      );
    });
  });

  it("특수 매치 판정 입력 연승은 게스트가 낀 경기도 세고, 게스트 본인은 0이다", () => {
    const context = createRankingContext(
      [requester, partner, opponentM, guest],
      [],
      Array.from({ length: 3 }, (_, index) =>
        outcome(
          `Mguest0${index + 1}`,
          [
            [requester.id, guest.id],
            [partner.id, opponentM.id],
          ],
          true,
          { completedAt: new Date(completedAt.getTime() + index * 60_000) },
        ),
      ),
    );

    const candidates = buildSpecialMatchCandidatePlayers(context, "doubles", [
      requester,
      guest,
    ]);

    expect(candidates.get(requester.id)?.winStreak).toBe(3);
    expect(candidates.get(guest.id)?.winStreak).toBe(0);
  });
});

describe("POST /api/admin/players/:playerId/promote", () => {
  const admin = makePlayer("Padmin01", { username: "club_admin" });
  const adminSession: AuthenticatedSession = {
    payload: { playerId: admin.id, isAdmin: true },
    player: admin,
    isFirstLogin: false,
  };
  const otherGuest = makePlayer("Pguest02", {
    username: "guest_lee",
    gender: null,
    isGuest: true,
    duprRating: null,
  });

  type StoredRow = Player & {
    duprRating: null;
    authUserId: string | null;
    isFirstLogin: boolean;
    guestAddedByPlayerId: string | null;
    guestAddedSessionId: string | null;
  };
  const toStoredRow = (player: Player): StoredRow => ({
    ...player,
    duprRating: null,
    authUserId: null,
    isFirstLogin: false,
    guestAddedByPlayerId: player.isGuest ? requester.id : null,
    guestAddedSessionId: player.isGuest ? "Scustom1" : null,
  });

  let rows: Map<string, StoredRow>;
  let createAuthUser: MockInstance<SupabaseAuthAdmin["createUser"]>;
  let deleteAuthUser: MockInstance<SupabaseAuthAdmin["deleteUser"]>;
  let session: AuthenticatedSession;

  beforeEach(() => {
    useNow(wednesdayMorning);
    session = adminSession;
    rows = new Map(
      [admin, requester, partner, opponentM, opponentF, guest, otherGuest].map(
        (player) => [player.id, toStoredRow(player)],
      ),
    );
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockImplementation(async () => session);
    vi.spyOn(db.players, "findById").mockImplementation(
      async (id) => rows.get(id) as any,
    );
    vi.spyOn(db.players, "promoteGuest").mockImplementation(
      async (id, gender, authUserId) => {
        const row = rows.get(id);
        if (
          !row ||
          !row.isGuest ||
          row.status !== "active" ||
          (authUserId && row.authUserId)
        ) {
          return undefined;
        }
        Object.assign(row, {
          isGuest: false,
          gender,
          ...(authUserId ? { authUserId, isFirstLogin: true } : {}),
          promotedAt: new Date(),
        });
        return row as any;
      },
    );
    createAuthUser = vi
      .spyOn(SupabaseAuthAdmin.prototype, "createUser")
      .mockResolvedValue("auth-promoted");
    deleteAuthUser = vi
      .spyOn(SupabaseAuthAdmin.prototype, "deleteUser")
      .mockResolvedValue();
    vi.spyOn(SupabaseAuthAdmin.prototype, "updateUser").mockResolvedValue();
  });

  const promote = (playerId: string, body: unknown = { gender: "F" }) =>
    request(app)
      .post(`/api/admin/players/${playerId}/promote`)
      .set("Authorization", "Bearer token")
      .send(body as object);

  it("게스트를 정회원으로 바꾸고 성별 저장·계정 발급 후 초기 비밀번호를 한 번 준다", async () => {
    const response = await promote(guest.id);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.player).toMatchObject({
      id: guest.id,
      username: "guest_kim",
      isGuest: false,
      gender: "F",
    });
    expect(response.body.player).not.toHaveProperty("authUserId");
    expect(response.body.initialPassword).toBe(ADMIN_ISSUED_PASSWORD);
    expect(createAuthUser).toHaveBeenCalledWith({
      email: expect.stringMatching(/^guest_kim@/),
      password: ADMIN_ISSUED_PASSWORD,
    });
    expect(rows.get(guest.id)).toMatchObject({
      isGuest: false,
      gender: "F",
      authUserId: "auth-promoted",
      isFirstLogin: true,
    });
  });

  it("승급 시각을 저장하고 응답과 회원 목록에 내려준다", async () => {
    const response = await promote(guest.id);

    expect(response.status).toBe(200);
    expect(response.body.player.promotedAt).toBe(wednesdayMorning.toISOString());
    expect(rows.get(guest.id)?.promotedAt).toEqual(wednesdayMorning);

    vi.spyOn(db.players, "findAll").mockResolvedValue([...rows.values()] as any);
    const players = await new AuthService().getAllPlayers();
    expect(players.find((player) => player.id === guest.id)?.promotedAt).toEqual(
      wednesdayMorning,
    );
    // 승급 기록이 없는 회원은 null이다.
    expect(players.find((player) => player.id === requester.id)?.promotedAt).toBeNull();
  });

  it("게스트가 아니면 409, 없는 회원이면 404이고 계정을 만들지 않는다", async () => {
    const [member, missing] = await Promise.all([
      promote(requester.id),
      promote("Pnone001"),
    ]);

    expect(member.status).toBe(409);
    expect(missing.status).toBe(404);
    expect(createAuthUser).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ gender: "X" }], [{ gender: null }]])(
    "성별이 없거나 틀린 %j는 400이다",
    async (body) => {
      const response = await promote(guest.id, body);

      expect(response.status).toBe(400);
      expect(rows.get(guest.id)?.isGuest).toBe(true);
      expect(createAuthUser).not.toHaveBeenCalled();
    },
  );

  it("관리자가 아니면 403이다", async () => {
    session = requesterSession;

    const response = await promote(guest.id);

    expect(response.status).toBe(403);
    expect(rows.get(guest.id)?.isGuest).toBe(true);
  });

  it("게스트 때 받은 계정이 있으면 새로 만들거나 비밀번호를 바꾸지 않고 initialPassword는 null이다", async () => {
    Object.assign(rows.get(guest.id)!, {
      authUserId: "auth-guest",
      isFirstLogin: false,
    });

    const response = await promote(guest.id);

    expect(response.status).toBe(200);
    expect(response.body.initialPassword).toBeNull();
    expect(createAuthUser).not.toHaveBeenCalled();
    expect(SupabaseAuthAdmin.prototype.updateUser).not.toHaveBeenCalled();
    expect(rows.get(guest.id)).toMatchObject({
      isGuest: false,
      gender: "F",
      authUserId: "auth-guest",
      isFirstLogin: false,
    });
  });

  it("조회 뒤 다른 요청이 먼저 승급했으면 409이고 만든 Auth 사용자를 지운다", async () => {
    vi.mocked(db.players.promoteGuest).mockResolvedValueOnce(undefined);

    const response = await promote(guest.id);

    expect(response.status).toBe(409);
    expect(deleteAuthUser).toHaveBeenCalledWith("auth-promoted");
  });

  describe("승급 뒤 경기 평점 반영", () => {
    let create: MockInstance<MatchRepository["createRecordedMatch"]>;
    let applyMatchResult: MockInstance<
      AuthService["applyMatchResultToRatings"]
    >;

    beforeEach(() => {
      vi.spyOn(AuthService.prototype, "getPlayerById").mockResolvedValue(
        requester,
      );
      // 경기 기록은 승급 결과가 반영된 저장 상태의 회원으로 판정한다.
      vi.spyOn(AuthService.prototype, "getPublicPlayers").mockImplementation(
        async () =>
          [...rows.values()].map(
            ({
              authUserId: _a,
              isFirstLogin: _f,
              guestAddedByPlayerId: _g,
              guestAddedSessionId: _s,
              ...player
            }) => ({ ...player, duprRating: null }),
          ),
      );
      vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue();
      vi.spyOn(
        MatchRepository.prototype,
        "findCompletedMatchOutcomes",
      ).mockResolvedValue([]);
      vi.spyOn(
        MatchRepository.prototype,
        "getPlayerRatingChangeLogs",
      ).mockResolvedValue([]);
      // 경기 저장 응답의 새 업적은 랭킹 원천(전원의 평점 로그·회원·세션)으로 계산한다
      vi.spyOn(
        MatchRepository.prototype,
        "getAllRatingChangeLogs",
      ).mockResolvedValue([]);
      vi.spyOn(
        MatchRepository.prototype,
        "findSessionsWithParticipantIds",
      ).mockResolvedValue([]);
      vi.spyOn(AuthService.prototype, "getAllPlayers").mockResolvedValue([]);
      vi.spyOn(
        MatchRepository.prototype,
        "addSessionParticipants",
      ).mockResolvedValue(undefined);
      create = vi
        .spyOn(MatchRepository.prototype, "createRecordedMatch")
        .mockImplementation(async (input) => ({
          match: {
            ...input,
            id: "Mmatch02",
            createdAt: wednesdayMorning,
            updatedAt: wednesdayMorning,
          },
          duplicate: false,
        }));
      applyMatchResult = vi
        .spyOn(AuthService.prototype, "applyMatchResultToRatings")
        .mockResolvedValue({ ratingChangeLogs: [], changedPlayerCount: 0 });
    });

    const record = (teamB: string[]) => {
      session = requesterSession;
      return request(app)
        .post("/api/matches")
        .set("Authorization", "Bearer token")
        .send({
          teams: [
            { playerIds: [requester.id, partner.id] },
            { playerIds: teamB },
          ],
          location: "야탑초등학교",
          scores: [{ scoreA: 11, scoreB: 7 }],
          rated: true,
        });
    };

    it("승급한 회원이 낀 새 경기는 다른 게스트가 없으면 평점에 반영한다", async () => {
      expect((await promote(guest.id, { gender: "M" })).status).toBe(200);

      const response = await record([opponentM.id, guest.id]);

      expect(response.status).toBe(201);
      expect(create.mock.calls[0]![0]).toMatchObject({ ratingExcluded: false });
      expect(applyMatchResult).toHaveBeenCalledTimes(1);
    });

    it("승급한 회원과 다른 게스트가 함께 뛴 새 경기는 계속 미반영이다", async () => {
      expect((await promote(guest.id, { gender: "M" })).status).toBe(200);

      const response = await record([guest.id, otherGuest.id]);

      expect(response.status).toBe(201);
      expect(create.mock.calls[0]![0]).toMatchObject({ ratingExcluded: true });
    });

    it("승급은 이전 경기의 평점을 다시 계산하지 않는다", async () => {
      const recalculate = vi.spyOn(
        AuthService.prototype,
        "recalculateDuprRatings",
      );

      await promote(guest.id);

      expect(recalculate).not.toHaveBeenCalled();
      expect(applyMatchResult).not.toHaveBeenCalled();
    });
  });
});
