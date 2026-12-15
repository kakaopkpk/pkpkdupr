import type { Match } from "@pkpkdupr/shared/match";
import type { Player } from "@pkpkdupr/shared/player";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../index";
import { MatchRepository } from "../repositories/MatchRepository";
import {
  AuthService,
  type AuthenticatedSession,
} from "../services/AuthService";

const now = new Date("2026-07-23T10:00:00.000Z");
const admin: Player = {
  isGuest: false,
  id: "admin-001",
  username: "admin",
  gender: "M",
  status: "active",
  duprRating: null,
  createdAt: now,
  updatedAt: now,
};
const adminSession: AuthenticatedSession = {
  payload: { playerId: admin.id, isAdmin: true },
  player: admin,
  isFirstLogin: false,
};

const buildMatch = (id: string): Match => ({
  ratingExcluded: false,
  id,
  type: "singles",
  source: "admin_created",
  creatorPlayerId: admin.id,
  status: "created",
  teams: [
    { id: `${id}-team-a`, name: "Team A", players: [admin] },
    { id: `${id}-team-b`, name: "Team B", players: [admin] },
  ],
  scores: [],
  resultSubmittedByPlayerId: null,
  resultSubmittedAt: null,
  location: "PKELO Court A",
  matchStartsAt: now,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
});

describe("admin match metadata", () => {
  beforeEach(() => {
    vi.spyOn(
      AuthService.prototype,
      "authenticateAccessToken",
    ).mockResolvedValue(adminSession);
    // 세션 연결 변경은 바꾸기 전 경기를 읽어 대회 경기 여부 변화를 본다
    vi.spyOn(MatchRepository.prototype, "findByIds").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("선택한 매치를 하나의 세션 ID로 일괄 연결한다(참여자는 저장소가 함께 넣음)", async () => {
    const addSessionParticipants = vi
      .spyOn(MatchRepository.prototype, "addSessionParticipants")
      .mockResolvedValue(undefined);
    const updateMetadata = vi
      .spyOn(MatchRepository.prototype, "updateMetadata")
      .mockImplementation(async (matchId, input) => ({
        ...buildMatch(matchId),
        session: input.sessionId
          ? {
              id: input.sessionId,
              name: "수요일 저녁 세션",
              date: now,
              location: "PKELO Court A",
            }
          : undefined,
      }));

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({
        matchIds: ["match-001", "match-002", "match-001"],
        sessionId: "Ssession",
      });

    expect(response.status).toBe(200);
    expect(response.body.matches).toHaveLength(2);
    expect(updateMetadata).toHaveBeenNthCalledWith(1, "match-001", {
      sessionId: "Ssession",
    });
    expect(updateMetadata).toHaveBeenNthCalledWith(2, "match-002", {
      sessionId: "Ssession",
    });
    // 참여자는 저장소 updateMetadata가 경기마다 같은 트랜잭션에서 넣는다
    expect(addSessionParticipants).not.toHaveBeenCalled();
  });

  describe("세션 연결 변경 뒤 평점 재계산(대회 세션 경기는 K-factor 고정)", () => {
    const completedMatch = (
      matchId: string,
      sessionKind?: "custom" | "tournament",
      ratingExcluded = false,
    ): Match => ({
      ...buildMatch(matchId),
      status: "completed",
      scores: [{ scoreA: 11, scoreB: 7 }],
      completedAt: now,
      ratingExcluded,
      session: sessionKind
        ? {
            id: sessionKind === "custom" ? "Scustom1" : "Stourn01",
            date: now,
            location: "Court",
            kind: sessionKind,
          }
        : undefined,
    });
    /** 바꾸기 전 경기(before)와 바꾼 뒤 경기(after)를 고정하고 재계산 호출 수를 돌려준다 */
    const linkMatch = async (before: Match, after: Match) => {
      vi.spyOn(MatchRepository.prototype, "findByIds").mockResolvedValue([
        before,
      ]);
      vi.spyOn(MatchRepository.prototype, "updateMetadata").mockResolvedValue(
        after,
      );
      const recalculate = vi
        .spyOn(AuthService.prototype, "recalculateDuprRatings")
        .mockResolvedValue({} as never);
      const response = await request(app)
        .patch("/api/admin/matches/bulk-metadata")
        .set("Authorization", "Bearer admin-token")
        .send({ matchIds: [after.id], sessionId: after.session?.id ?? null });
      expect(response.status).toBe(200);
      const count = recalculate.mock.calls.length;
      recalculate.mockRestore();
      return count;
    };

    it("평점 반영 완료 경기가 대회 세션에 들어가거나 빠지면 다시 계산한다", async () => {
      expect(
        await linkMatch(
          completedMatch("m1", "custom"),
          completedMatch("m1", "tournament"),
        ),
      ).toBe(1);
      expect(
        await linkMatch(completedMatch("m1", "tournament"), completedMatch("m1")),
      ).toBe(1);
    });

    it("대회 여부가 그대로이거나 미반영·진행 중 경기면 다시 계산하지 않는다", async () => {
      expect(
        await linkMatch(completedMatch("m1"), completedMatch("m1", "custom")),
      ).toBe(0);
      expect(
        await linkMatch(
          completedMatch("m1", "custom", true),
          completedMatch("m1", "tournament", true),
        ),
      ).toBe(0);
      expect(await linkMatch(buildMatch("m1"), buildMatch("m1"))).toBe(0);
    });
  });

  it("일괄 세션 연결 해제(sessionId null)는 참여자를 건드리지 않는다", async () => {
    const addSessionParticipants = vi
      .spyOn(MatchRepository.prototype, "addSessionParticipants")
      .mockResolvedValue(undefined);
    vi.spyOn(MatchRepository.prototype, "updateMetadata").mockImplementation(
      async (matchId) => buildMatch(matchId),
    );

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({ matchIds: ["match-001"], sessionId: null });

    expect(response.status).toBe(200);
    expect(addSessionParticipants).not.toHaveBeenCalled();
  });

  it("선택한 매치의 장소를 중복 없이 일괄 수정한다", async () => {
    const updateMetadata = vi
      .spyOn(MatchRepository.prototype, "updateMetadata")
      .mockImplementation(async (matchId, input) => ({
        ...buildMatch(matchId),
        location: input.location ?? "PKELO Court A",
      }));

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({
        matchIds: ["match-001", "match-002", "match-001"],
        location: "  PKELO Court B  ",
      });

    expect(response.status).toBe(200);
    expect(response.body.matches).toHaveLength(2);
    expect(updateMetadata).toHaveBeenNthCalledWith(1, "match-001", {
      location: "PKELO Court B",
    });
    expect(updateMetadata).toHaveBeenNthCalledWith(2, "match-002", {
      location: "PKELO Court B",
    });
    expect(response.body.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ location: "PKELO Court B" }),
      ]),
    );
  });

  it("경기 예정 일시, 코트명, 장소를 독립적으로 수정한다", async () => {
    const matchStartsAt = "2026-07-23T11:15:00.000Z";
    const updateMetadata = vi
      .spyOn(MatchRepository.prototype, "updateMetadata")
      .mockImplementation(async (matchId, input) => ({
        ...buildMatch(matchId),
        courtName: input.courtName ?? undefined,
        location: input.location ?? "PKELO Court A",
        matchStartsAt: input.matchStartsAt
          ? new Date(input.matchStartsAt)
          : now,
      }));

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({
        matchIds: ["match-001"],
        courtName: "코트 B",
        location: "  PKELO Court C  ",
        matchStartsAt,
      });

    expect(response.status).toBe(200);
    expect(updateMetadata).toHaveBeenCalledWith("match-001", {
      courtName: "코트 B",
      location: "PKELO Court C",
      matchStartsAt,
    });
    expect(response.body.matches[0]).toMatchObject({
      courtName: "코트 B",
      location: "PKELO Court C",
      matchStartsAt,
    });
  });

  it.each([
    ["빈 문자열", "   "],
    ["문자열이 아닌 값", { name: "PKELO Court A" }],
  ])("%s 장소 일괄 수정을 거부한다", async (_label, location) => {
    const updateMetadata = vi.spyOn(MatchRepository.prototype, "updateMetadata");

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({ matchIds: ["match-001"], location });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("매치 장소");
    expect(updateMetadata).not.toHaveBeenCalled();
  });

  it("존재하지 않는 세션 ID 연결을 거부한다", async () => {
    const { MatchRepositoryError } = await import("../repositories/MatchRepository");
    vi.spyOn(MatchRepository.prototype, "updateMetadata").mockRejectedValue(
      new MatchRepositoryError("세션을 찾을 수 없습니다.", 400),
    );

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({ matchIds: ["match-001"], sessionId: "Smissing" });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("세션을 찾을 수 없습니다.");
  });

  it("세션명·날짜·장소 기반 연결 변경 요청을 거부한다", async () => {
    const updateMetadata = vi.spyOn(MatchRepository.prototype, "updateMetadata");

    const response = await request(app)
      .patch("/api/admin/matches/bulk-metadata")
      .set("Authorization", "Bearer admin-token")
      .send({
        matchIds: ["match-001"],
        sessionName: "중복 세션",
        sessionDate: "2026-07-23T10:00:00.000Z",
        sessionLocation: "PKELO Court A",
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toContain("sessionId");
    expect(updateMetadata).not.toHaveBeenCalled();
  });

  it("관리자 세션 조회 시 관리자 여부를 함께 반환한다", async () => {
    const response = await request(app)
      .get("/api/me")
      .set("Authorization", "Bearer admin-token");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: admin.id,
      isAdmin: true,
    });
    expect(response.body).not.toHaveProperty("accessToken");
  });
});
