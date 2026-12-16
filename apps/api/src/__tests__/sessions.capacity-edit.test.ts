import type { ManagedMatchSession } from "@pkpkdupr/shared/match";
import type { Player } from "@pkpkdupr/shared/player";
import { GUEST_FORBIDDEN_MESSAGE } from "@pkpkdupr/shared/auth";
import {
  isMatchSessionEditable,
  isSessionFull,
  kstDateKeyToDate,
  SESSION_FULL_MESSAGE,
} from "@pkpkdupr/shared/session";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { app } from "../index";
import { MatchRepository } from "../repositories/MatchRepository";
import {
  AuthService,
  type AuthenticatedSession,
} from "../services/AuthService";

// 2026-11-12(목) 10:00 KST
const now = new Date("2026-11-12T10:00:00+09:00");

const makePlayer = (id: string, overrides: Partial<Player> = {}): Player => ({
  isGuest: false,
  id,
  username: id,
  gender: "M",
  status: "active",
  duprRating: { singles: 3.5, doubles: 3.5 },
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

const members = ["Pmember1", "Pmember2", "Pmember3", "Pmember4", "Pmember5"].map(
  (id) => makePlayer(id),
);
const [requester] = members;
const guest = makePlayer("Pguest01", { isGuest: true, gender: null });

const sessionFor = (player: Player): AuthenticatedSession => ({
  payload: { playerId: player.id, isAdmin: false },
  player,
  isFirstLogin: false,
});

const makeSession = (
  overrides: Partial<ManagedMatchSession> = {},
): ManagedMatchSession => ({
  id: "Scustom1",
  name: "번개",
  date: kstDateKeyToDate("2026-11-12"),
  location: "탄천",
  participantIds: [],
  matchCount: 0,
  kind: "custom",
  autoCreated: false,
  placementMethod: "manual",
  placementsOverridden: false,
  capacity: null,
  startTime: "19:00",
  endTime: "21:00",
  completedAt: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe("회원 세션 정원과 회원 세션 수정", () => {
  let stored: ManagedMatchSession;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    stored = makeSession();
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(sessionFor(requester));
    vi.spyOn(AuthService.prototype, "getPublicPlayers").mockResolvedValue([
      ...members,
      guest,
    ]);
    vi.spyOn(AuthService.prototype, "getPlayerById").mockImplementation(
      async (playerId) =>
        [...members, guest].find((player) => player.id === playerId),
    );
    vi.spyOn(MatchRepository.prototype, "cleanupExpired").mockResolvedValue();
    vi.spyOn(MatchRepository.prototype, "findSessionById").mockImplementation(
      async () => stored,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("공유 판정", () => {
    it("정원이 있고 참여자 수가 정원 이상이면 찬 것이다", () => {
      expect(isSessionFull({ capacity: null, participants: [1, 2, 3, 4] })).toBe(
        false,
      );
      expect(isSessionFull({ capacity: 4, participants: [1, 2, 3] })).toBe(false);
      expect(isSessionFull({ capacity: 4, participants: [1, 2, 3, 4] })).toBe(
        true,
      );
      expect(isSessionFull({ capacity: 4, participants: [1, 2, 3, 4, 5] })).toBe(
        true,
      );
    });

    it("끝나기 전·완료 전 회원 세션만 고칠 수 있다", () => {
      expect(isMatchSessionEditable(makeSession(), now)).toBe(true);
      expect(
        isMatchSessionEditable(makeSession({ kind: "tournament" }), now),
      ).toBe(false);
      expect(
        isMatchSessionEditable(makeSession({ completedAt: now }), now),
      ).toBe(false);
      // 19:00~21:00 세션은 자동 완료(22:00)에 끝난다
      expect(
        isMatchSessionEditable(
          makeSession(),
          new Date("2026-11-12T22:00:00+09:00"),
        ),
      ).toBe(false);
    });
  });

  describe("만들기", () => {
    it("회원 세션 만들기는 정원을 받아 저장소에 넘기고, 4~20 정수가 아니면 400", async () => {
      const createSession = vi
        .spyOn(MatchRepository.prototype, "createSession")
        .mockResolvedValue({ ...stored });
      const create = (capacity: unknown) =>
        request(app)
          .post("/api/match-sessions")
          .set("Authorization", "Bearer token")
          .send({ name: "번개", location: "탄천", capacity });

      stored = makeSession({ capacity: 8 });
      const created = await create(8);
      expect(created.status).toBe(201);
      expect(createSession).toHaveBeenCalledWith(expect.anything(), {
        conflictOnDuplicate: true,
        capacity: 8,
      });
      expect(created.body.capacity).toBe(8);

      for (const invalid of [3, 21, 4.5, "8", true]) {
        expect((await create(invalid)).status).toBe(400);
      }
      expect((await create(20)).status).toBe(201);
      expect((await create(null)).status).toBe(201);
      expect(createSession).toHaveBeenLastCalledWith(expect.anything(), {
        conflictOnDuplicate: true,
        capacity: null,
      });
    });

    it("관리자는 회원 세션에만 정원을 정하고, 다른 종류에 보내면 400", async () => {
      vi.spyOn(
        AuthService.prototype,
        "authenticateAccessToken",
      ).mockResolvedValue({
        ...sessionFor(requester),
        payload: { playerId: requester.id, isAdmin: true },
      });
      const createSession = vi
        .spyOn(db.matches, "createSession")
        .mockImplementation(async (session) => session);
      const create = (kind: string, capacity: unknown) =>
        request(app)
          .post("/api/admin/match-sessions")
          .set("Authorization", "Bearer token")
          .send({ kind, name: "번개", location: "탄천", capacity });

      expect((await create("tournament", 8)).status).toBe(400);
      expect((await create("regular", 8)).status).toBe(400);
      expect(createSession).not.toHaveBeenCalled();
      expect((await create("custom", 8)).status).toBe(201);
      expect(createSession).toHaveBeenCalledWith(
        expect.anything(),
        "custom",
        undefined,
        8,
      );
    });

    it("관리자 수정은 바꾼 뒤 회원 세션일 때만 숫자 정원을 받는다", async () => {
      vi.spyOn(
        AuthService.prototype,
        "authenticateAccessToken",
      ).mockResolvedValue({
        ...sessionFor(requester),
        payload: { playerId: requester.id, isAdmin: true },
      });
      const updateSession = vi
        .spyOn(MatchRepository.prototype, "updateSession")
        .mockResolvedValue(stored);
      const changeKind = vi
        .spyOn(MatchRepository.prototype, "changeSessionKind")
        .mockResolvedValue(stored);
      const patch = (body: object) =>
        request(app)
          .patch("/api/admin/match-sessions/Scustom1")
          .set("Authorization", "Bearer token")
          .send(body);

      expect((await patch({ capacity: 6 })).status).toBe(200);
      expect(updateSession).toHaveBeenCalledWith(
        "Scustom1",
        expect.objectContaining({ capacity: 6 }),
      );
      expect((await patch({ capacity: 2 })).status).toBe(400);
      expect((await patch({ kind: "tournament", capacity: 6 })).status).toBe(
        400,
      );
      expect((await patch({ kind: "tournament", capacity: null })).status).toBe(
        200,
      );
      expect(changeKind).toHaveBeenCalledTimes(1);
    });
  });

  describe("정원이 찬 세션", () => {
    it("참여자 추가는 저장소가 자리가 없다고 하면 409, 이미 참여자면 200", async () => {
      const add = vi
        .spyOn(db.matches, "addSessionParticipantWithinCapacity")
        .mockResolvedValueOnce("full")
        .mockResolvedValueOnce("exists");
      const join = () =>
        request(app)
          .post("/api/match-sessions/Scustom1/participants")
          .set("Authorization", "Bearer token")
          .send({ playerId: requester.id });

      const full = await join();
      expect(full.status).toBe(409);
      expect(full.body).toEqual({ error: SESSION_FULL_MESSAGE });
      expect((await join()).status).toBe(200);
      expect(add).toHaveBeenCalledWith("Scustom1", requester.id);
    });

    it("게스트 추가는 Auth 계정을 만들기 전에 409로 막는다(게스트도 인원에 센다)", async () => {
      stored = makeSession({
        capacity: 4,
        participantIds: [members[0].id, members[1].id, members[2].id, guest.id],
      });
      const createGuestPlayer = vi.spyOn(
        AuthService.prototype,
        "createGuestPlayer",
      );

      const response = await request(app)
        .post("/api/match-sessions/Scustom1/guests")
        .set("Authorization", "Bearer token")
        .send({ username: "newguest" });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: SESSION_FULL_MESSAGE });
      expect(createGuestPlayer).not.toHaveBeenCalled();
    });

    it("동시 요청으로 저장소가 게스트 참여를 막으면 409이고 만든 Auth 사용자를 지운다", async () => {
      stored = makeSession({ capacity: 4, participantIds: [members[0].id] });
      vi.spyOn(db.players, "findByUsernameIgnoringCase").mockResolvedValue(
        undefined,
      );
      const { SupabaseAuthAdmin } = await import("../services/supabaseAuthAdmin");
      vi.spyOn(SupabaseAuthAdmin.prototype, "createUser").mockResolvedValue(
        "auth-guest",
      );
      const deleteUser = vi
        .spyOn(SupabaseAuthAdmin.prototype, "deleteUser")
        .mockResolvedValue();
      const { SessionFullError } = await import("@pkpkdupr/db");
      vi.spyOn(db.matches, "createGuestParticipant").mockRejectedValue(
        new SessionFullError(),
      );

      const response = await request(app)
        .post("/api/match-sessions/Scustom1/guests")
        .set("Authorization", "Bearer token")
        .send({ username: "newguest" });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: SESSION_FULL_MESSAGE });
      expect(deleteUser).toHaveBeenCalledWith("auth-guest");
    });

    it("세션 응답에 정원을 싣고, 회원 세션이 아니면 null이다", async () => {
      stored = makeSession({ capacity: 8, participantIds: [members[0].id] });
      const detail = await request(app)
        .get("/api/match-sessions/Scustom1")
        .set("Authorization", "Bearer token");
      expect(detail.body).toMatchObject({ capacity: 8, participants: [{}] });

      vi.spyOn(
        MatchRepository.prototype,
        "findTournamentPlacements",
      ).mockResolvedValue(new Map());
      stored = makeSession({ kind: "tournament", capacity: 8 });
      const tournament = await request(app)
        .get("/api/match-sessions/Scustom1")
        .set("Authorization", "Bearer token");
      expect(tournament.body.capacity).toBeNull();
    });
  });

  describe("PATCH /api/match-sessions/:sessionId", () => {
    const patch = (body: object) =>
      request(app)
        .patch("/api/match-sessions/Scustom1")
        .set("Authorization", "Bearer token")
        .send(body);

    it("활성 회원은 끝나기 전 회원 세션의 이름·장소·날짜·시각·정원을 고친다", async () => {
      const updateSession = vi
        .spyOn(db.matches, "updateSession")
        .mockImplementation(async () => stored);
      const notify = vi.spyOn(
        MatchRepository.prototype,
        "notifySessionsChanged",
      );

      const response = await patch({
        name: " 저녁 번개 ",
        location: "야탑",
        dateKey: "2026-11-13",
        startTime: "18:00",
        endTime: "20:00",
        capacity: 8,
      });

      expect(response.status).toBe(200);
      expect(updateSession).toHaveBeenCalledWith("Scustom1", {
        name: "저녁 번개",
        location: "야탑",
        date: kstDateKeyToDate("2026-11-13"),
        startTime: "18:00",
        endTime: "20:00",
        completedAt: null,
        capacity: 8,
      });
      expect(notify).toHaveBeenCalledWith(["Scustom1"]);
    });

    it("생략한 필드는 그대로 두고, 정원을 null로 보내면 제한을 푼다", async () => {
      const updateSession = vi
        .spyOn(db.matches, "updateSession")
        .mockImplementation(async () => stored);

      expect((await patch({ capacity: null })).status).toBe(200);
      expect(updateSession).toHaveBeenCalledWith("Scustom1", {
        name: undefined,
        location: undefined,
        date: undefined,
        capacity: null,
      });
    });

    it("정원을 지금 인원보다 작게 바꿔도 받고 기존 참여자는 그대로 둔다", async () => {
      stored = makeSession({
        participantIds: members.map((member) => member.id),
      });
      const updateSession = vi
        .spyOn(db.matches, "updateSession")
        .mockImplementation(async () => {
          stored = { ...stored, capacity: 4 };
          return stored;
        });

      const response = await patch({ capacity: 4 });

      expect(response.status).toBe(200);
      expect(updateSession).toHaveBeenCalledTimes(1);
      expect(response.body.participants).toHaveLength(5);
      expect(response.body.capacity).toBe(4);
    });

    it("게스트는 403", async () => {
      vi.spyOn(
        AuthService.prototype,
        "authenticateAccessToken",
      ).mockResolvedValue(sessionFor(guest));

      const response = await patch({ name: "바꿈" });

      expect(response.status).toBe(403);
      expect(response.body.error).toBe(GUEST_FORBIDDEN_MESSAGE);
    });

    it("정기·대회 세션, 완료·끝난 세션은 409", async () => {
      const updateSession = vi.spyOn(db.matches, "updateSession");

      stored = makeSession({ kind: "regular" });
      expect((await patch({ name: "바꿈" })).status).toBe(409);
      stored = makeSession({ kind: "tournament" });
      expect((await patch({ name: "바꿈" })).status).toBe(409);
      stored = makeSession({ completedAt: now });
      expect((await patch({ name: "바꿈" })).status).toBe(409);
      stored = makeSession({
        date: kstDateKeyToDate("2026-11-11"),
      });
      expect((await patch({ name: "바꿈" })).status).toBe(409);
      expect(updateSession).not.toHaveBeenCalled();
    });

    it("날짜·시각 규칙은 만들기·관리자 수정과 같다", async () => {
      const updateSession = vi
        .spyOn(db.matches, "updateSession")
        .mockImplementation(async () => stored);

      // 경기가 있으면 날짜를 바꿀 수 없다
      stored = makeSession({ matchCount: 1 });
      expect((await patch({ dateKey: "2026-11-13" })).status).toBe(409);
      // 오늘 세션 시작 시각이 지금보다 이르면 400
      stored = makeSession();
      expect(
        (await patch({ startTime: "09:00", endTime: "11:00" })).status,
      ).toBe(400);
      // 지난 날짜·형식 오류·시각 하나만은 400
      expect((await patch({ dateKey: "2026-11-11" })).status).toBe(400);
      expect((await patch({ startTime: "19:00" })).status).toBe(400);
      expect((await patch({ capacity: 21 })).status).toBe(400);
      expect((await patch({ name: "" })).status).toBe(400);
      expect(updateSession).not.toHaveBeenCalled();

      // 이미 시작한 오늘 세션도 시각을 그대로 두면 이름은 고친다
      stored = makeSession({ startTime: "09:00", endTime: "12:00" });
      expect((await patch({ name: "바꿈" })).status).toBe(200);
    });

    it("같은 날 같은 이름이 있으면 409, 없는 세션 404, 형식 오류 400", async () => {
      vi.spyOn(db.matches, "updateSession").mockRejectedValue(
        new Error(
          'duplicate key value violates unique constraint "match_sessions_name_date_unique"',
        ),
      );
      expect((await patch({ name: "겹침" })).status).toBe(409);

      vi.mocked(MatchRepository.prototype.findSessionById).mockResolvedValue(
        undefined,
      );
      expect((await patch({ name: "바꿈" })).status).toBe(404);
      const invalid = await request(app)
        .patch("/api/match-sessions/bad")
        .set("Authorization", "Bearer token")
        .send({ name: "바꿈" });
      expect(invalid.status).toBe(400);
    });
  });
});
