import { describe, expect, it } from "vitest";
import type { MatchInfo } from "@/types/match";
import {
  findOthersNewSessionMatches,
  getFreeCourtCount,
  getRecommendationAvailability,
  getRevealDurationMs,
  orderMyCourtFirst,
  toBoardCourt,
  type BoardCourt,
} from "./recommendedMatch.utils";

const sessionMatch = (id: string, sessionId: string | null, creator = "me") =>
  ({
    id,
    creatorPlayerId: creator,
    session: sessionId ? { id: sessionId } : undefined,
  }) as MatchInfo;

const boardPlayer = (id: string) => ({
  id,
  username: id,
  doublesRating: null,
  doublesRank: null,
  winStreak: 0,
});

const court = (matchId: string, ids: string[]): BoardCourt => ({
  matchId,
  teams: [ids.slice(0, 2).map(boardPlayer), ids.slice(2).map(boardPlayer)],
  specialMatch: null,
});

describe("getFreeCourtCount", () => {
  it("기본 코트 3개에서 이 세션 진행 중 경기만 뺀다", () => {
    const matches = [
      sessionMatch("m1", "s1"),
      sessionMatch("m2", "s2"),
      sessionMatch("m3", null),
    ];
    expect(getFreeCourtCount("s1", matches)).toBe(2);
  });

  it("0보다 작아지지 않고 세션이 없으면 0이다", () => {
    const matches = ["a", "b", "c", "d"].map((id) => sessionMatch(id, "s1"));
    expect(getFreeCourtCount("s1", matches)).toBe(0);
    expect(getFreeCourtCount(null, [])).toBe(0);
  });
});

describe("getRecommendationAvailability", () => {
  it("빈 코트가 있고 대기 4명 이상이면 추천할 수 있다", () => {
    expect(getRecommendationAvailability(4, 1)).toBe("available");
  });

  it("대기 4명 미만이면 인원 부족이다", () => {
    expect(getRecommendationAvailability(3, 3)).toBe("too_few_waiting");
  });

  it("빈 코트가 없으면 대기 인원과 상관없이 코트가 찬 것이다", () => {
    expect(getRecommendationAvailability(8, 0)).toBe("courts_full");
    expect(getRecommendationAvailability(0, 0)).toBe("courts_full");
  });
});

describe("toBoardCourt", () => {
  const match = {
    id: "m1",
    specialMatch: null,
    teams: [
      {
        players: [
          { id: "a", username: "a", duprRating: { singles: 3, doubles: 3.5 } },
          { id: "g", username: "g", isGuest: true, duprRating: { singles: 3, doubles: 3 } },
        ],
      },
      { players: [{ id: "c", username: "c", duprRating: null }] },
    ],
  } as unknown as MatchInfo;

  it("응답의 순위·연승을 쓰고 게스트·NR 평점은 null이다", () => {
    const board = toBoardCourt(
      match,
      { a: { doublesRank: 2, winStreak: 4 } },
      new Map([["a", 9]]),
    );
    expect(board.teams[0]).toEqual([
      { id: "a", username: "a", avatarUrl: undefined, doublesRating: 3.5, doublesRank: 2, winStreak: 4 },
      { id: "g", username: "g", avatarUrl: undefined, doublesRating: null, doublesRank: null, winStreak: 0 },
    ]);
    expect(board.teams[1][0].doublesRating).toBeNull();
  });

  it("응답 정보가 없으면 순위는 모르고 연승은 진행 중 경기 연승으로 채운다", () => {
    const board = toBoardCourt(match, null, new Map([["a", 5]]));
    expect(board.teams[0][0]).toMatchObject({ doublesRank: null, winStreak: 5 });
    expect(board.teams[1][0].winStreak).toBe(0);
  });
});

describe("orderMyCourtFirst", () => {
  it("내가 든 코트를 맨 위로 올리고 나머지 순서는 그대로 둔다", () => {
    const courts = [
      court("m1", ["a", "b", "c", "d"]),
      court("m2", ["e", "f", "g", "h"]),
      court("m3", ["i", "me", "k", "l"]),
    ];
    expect(orderMyCourtFirst(courts, "me").map((c) => c.matchId)).toEqual([
      "m3",
      "m1",
      "m2",
    ]);
    expect(orderMyCourtFirst(courts, "x").map((c) => c.matchId)).toEqual([
      "m1",
      "m2",
      "m3",
    ]);
  });
});

describe("findOthersNewSessionMatches", () => {
  it("시트를 연 뒤 이 세션에 생긴 남의 경기만 고른다", () => {
    const matches = [
      sessionMatch("old", "s1", "other"),
      sessionMatch("mine", "s1", "me"),
      sessionMatch("elsewhere", "s2", "other"),
      sessionMatch("noSession", null, "other"),
      sessionMatch("new", "s1", "other"),
    ];
    expect(
      findOthersNewSessionMatches(matches, "s1", new Set(["old"]), "me").map(
        (match) => match.id,
      ),
    ).toEqual(["new"]);
  });
});

describe("getRevealDurationMs", () => {
  it("코트 하나면 2.2초이고 코트가 늘면 선수 한 명마다 0.3초씩 길어진다", () => {
    const one = [court("m1", ["a", "b", "c", "d"])];
    expect(getRevealDurationMs(one)).toBe(2200);
    expect(
      getRevealDurationMs([...one, court("m2", ["e", "f", "g", "h"])]),
    ).toBe(3400);
  });
});
