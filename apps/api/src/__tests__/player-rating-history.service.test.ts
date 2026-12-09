import type { Match } from "@pkpkdupr/shared/match";
import type { Player, PlayerRatingChangeLog } from "@pkpkdupr/shared/player";
import { describe, expect, it } from "vitest";
import { buildPlayerRatingHistory } from "../services/PlayerRatingHistoryService";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date("2026-08-01T12:00:00.000Z");
const player: Player = {
  isGuest: false,
  id: "cloud",
  username: "cloud.lee",
  gender: "M",
  status: "active",
  duprRating: { singles: 3, doubles: 3 },
  createdAt: now,
  updatedAt: now,
};

const buildMatch = (
  id: string,
  completedAt: Date,
  rating: number,
  category: "singles" | "doubles" = "doubles",
) => {
  const type = category === "singles" ? "singles" : "men-doubles";
  const log: PlayerRatingChangeLog = {
    id: `log-${id}`,
    playerId: player.id,
    source: "match_completed",
    sourceLogId: `match-completed-${id}-${completedAt.getTime()}`,
    previousRating: { singles: 3, doubles: rating - 0.01 },
    nextRating: { singles: category === "singles" ? rating : 3, doubles: category === "doubles" ? rating : 3 },
    delta: { singles: category === "singles" ? 0.01 : 0, doubles: category === "doubles" ? 0.01 : 0 },
    createdAt: completedAt,
  };
  const match: Match = {
    ratingExcluded: false,
    id,
    type,
    source: "player_created",
    creatorPlayerId: player.id,
    status: "completed",
    teams: [
      { id: `${id}-a`, name: "A", players: [player] },
      { id: `${id}-b`, name: "B", players: [player] },
    ],
    scores: [{ scoreA: 11, scoreB: 8 }],
    resultSubmittedByPlayerId: player.id,
    resultSubmittedAt: completedAt,
    location: "Court",
    matchStartsAt: completedAt,
    completedAt,
    createdAt: completedAt,
    updatedAt: completedAt,
  };
  return { ...match, ratingChanges: [log] };
};

describe("buildPlayerRatingHistory", () => {
  it("경기별 평점 변경 로그의 점을 그대로 반환한다", () => {
    const first = buildMatch("first", new Date(now.getTime() - 2 * DAY_MS), 3.1);
    const second = buildMatch("second", new Date(now.getTime() - DAY_MS), 3.2);

    const history = buildPlayerRatingHistory(
      [second, first],
      player.id,
      { singles: 3, doubles: 3.2 },
      now,
    );

    expect(history.doubles).toEqual([
      expect.objectContaining({ rating: 3.1, source: "match" }),
      expect.objectContaining({ rating: 3.2, source: "match" }),
    ]);
    expect(history.singles).toEqual([
      expect.objectContaining({ rating: 3, source: "current" }),
    ]);
  });

  it("마지막 경기 점이 현재 평점과 다르면 현재 평점 점을 붙인다", () => {
    const first = buildMatch("first", new Date(now.getTime() - 2 * DAY_MS), 3.1);

    const history = buildPlayerRatingHistory(
      [first],
      player.id,
      { singles: 3, doubles: 3.25 },
      now,
    );

    expect(history.doubles).toEqual([
      expect.objectContaining({ rating: 3.1, source: "match" }),
      expect.objectContaining({ rating: 3.25, source: "current", createdAt: now }),
    ]);
  });

  it("같은 날 여러 완료 경기를 모두 유지하고 종목을 섞지 않는다", () => {
    const date = new Date(now.getTime() - DAY_MS);
    const doubles = buildMatch("doubles", date, 3.2);
    const singles = buildMatch("singles", new Date(date.getTime() + 1), 3.4, "singles");
    const doublesAgain = buildMatch("doubles-again", new Date(date.getTime() + 2), 3.3);

    const history = buildPlayerRatingHistory(
      [doubles, singles, doublesAgain],
      player.id,
      { singles: 3.4, doubles: 3.3 },
      now,
    );

    expect(history.doubles.map((point) => point.rating)).toEqual([3.2, 3.3]);
    expect(history.singles.map((point) => point.rating)).toEqual([3.4]);
  });

  it("완료 경기가 없는 종목은 현재 레이팅 하나만 반환한다", () => {
    const history = buildPlayerRatingHistory(
      [],
      player.id,
      { singles: 3.4, doubles: 3.8 },
      now,
    );

    expect(history).toEqual({
      singles: [expect.objectContaining({ rating: 3.4, source: "current" })],
      doubles: [expect.objectContaining({ rating: 3.8, source: "current" })],
    });
  });
});
