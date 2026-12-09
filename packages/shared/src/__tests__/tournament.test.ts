import { describe, expect, it } from "vitest";
import {
  countTournamentUnitRecord,
  isTournamentPlace,
  rankTournamentRatingRise,
  type TournamentRatingRiseCandidate,
  type TournamentRecordMatch,
} from "../tournament";

const match = (
  teamA: string[],
  teamB: string[],
  scoreA: number,
  scoreB: number,
  overrides: Partial<TournamentRecordMatch> = {},
): TournamentRecordMatch => ({
  status: "completed",
  round: 1,
  teams: [
    { players: teamA.map((id) => ({ id })) },
    { players: teamB.map((id) => ({ id })) },
  ],
  scores: [{ scoreA, scoreB }],
  ...overrides,
});

describe("countTournamentUnitRecord", () => {
  it("1명 단위는 그 사람이 뛴 대진 경기를 모두 센다", () => {
    expect(
      countTournamentUnitRecord(
        ["a"],
        [
          match(["a", "b"], ["c", "d"], 11, 5),
          match(["c", "a"], ["b", "d"], 3, 11),
          match(["a"], ["e"], 11, 9),
          match(["b", "c"], ["d", "e"], 11, 0),
        ],
      ),
    ).toEqual({ wins: 2, losses: 1 });
  });

  it("2명 단위는 둘이 같은 팀인 경기만 센다", () => {
    expect(
      countTournamentUnitRecord(
        ["a", "b"],
        [
          match(["a", "b"], ["c", "d"], 11, 5),
          match(["c", "d"], ["a", "b"], 11, 7),
          match(["a", "c"], ["b", "d"], 11, 5),
        ],
      ),
    ).toEqual({ wins: 1, losses: 1 });
  });

  it("팀 단위는 팀 선수가 모두 단위 안에 있는 경기를 센다", () => {
    const unit = ["a", "b", "c", "d"];
    expect(
      countTournamentUnitRecord(unit, [
        match(["a", "b"], ["e", "f"], 11, 5),
        match(["g", "h"], ["c", "d"], 11, 5),
        match(["a", "e"], ["f", "g"], 11, 5),
      ]),
    ).toEqual({ wins: 1, losses: 1 });
  });

  it("두 팀 모두 단위의 팀이면 세지 않는다", () => {
    expect(
      countTournamentUnitRecord(
        ["a", "b", "c", "d"],
        [match(["a", "b"], ["c", "d"], 11, 5)],
      ),
    ).toBeNull();
  });

  it("라운드 없는 경기·완료 아닌 경기·무승부는 세지 않고, 센 경기가 없으면 null이다", () => {
    expect(
      countTournamentUnitRecord(
        ["a"],
        [
          match(["a"], ["b"], 11, 5, { round: null }),
          match(["a"], ["b"], 11, 5, { round: undefined }),
          match(["a"], ["b"], 0, 0, { status: "scheduled", scores: [] }),
          match(["a"], ["b"], 11, 5, { status: "created" }),
          match(["a"], ["b"], 11, 5, { status: "cancelled" }),
          match(["a"], ["b"], 11, 11),
        ],
      ),
    ).toBeNull();
  });

  it("빈 단위는 null이다", () => {
    expect(
      countTournamentUnitRecord([], [match(["a"], ["b"], 11, 5)]),
    ).toBeNull();
  });
});

describe("isTournamentPlace", () => {
  it("1~3 정수만 순위다", () => {
    expect([1, 2, 3].every(isTournamentPlace)).toBe(true);
    expect([0, 4, 1.5, "1", null].some(isTournamentPlace)).toBe(false);
  });
});

describe("rankTournamentRatingRise", () => {
  const candidate = (
    id: string,
    overrides: Partial<Omit<TournamentRatingRiseCandidate, "player">> & {
      username?: string;
    } = {},
  ): TournamentRatingRiseCandidate => ({
    player: { id, username: overrides.username ?? id.toLowerCase() },
    ratingDelta: overrides.ratingDelta ?? 0,
    wins: overrides.wins ?? 0,
    pointDiff: overrides.pointDiff ?? 0,
  });

  const rankedIds = (candidates: TournamentRatingRiseCandidate[]) =>
    rankTournamentRatingRise(candidates).map((entry) => [
      entry.player.id,
      entry.rank,
    ]);

  it("평점 변화 내림차순으로 1부터 빈틈없이 매긴다", () => {
    expect(
      rankedIds([
        candidate("A", { ratingDelta: -0.02 }),
        candidate("B", { ratingDelta: 0.15 }),
        candidate("C", { ratingDelta: 0.03 }),
      ]),
    ).toEqual([
      ["B", 1],
      ["C", 2],
      ["A", 3],
    ]);
  });

  it("평점 변화가 같으면 승수 내림차순이다", () => {
    expect(
      rankedIds([
        candidate("A", { ratingDelta: 0.1, wins: 1, pointDiff: 20 }),
        candidate("B", { ratingDelta: 0.1, wins: 3, pointDiff: -5 }),
      ]),
    ).toEqual([
      ["B", 1],
      ["A", 2],
    ]);
  });

  it("승수까지 같으면 득실점 내림차순이다", () => {
    expect(
      rankedIds([
        candidate("A", { ratingDelta: 0.1, wins: 2, pointDiff: 3 }),
        candidate("B", { ratingDelta: 0.1, wins: 2, pointDiff: 9 }),
      ]),
    ).toEqual([
      ["B", 1],
      ["A", 2],
    ]);
  });

  it("득실점까지 같으면 아이디를 코드 포인트 오름차순으로 비교하고 공동 순위는 없다", () => {
    expect(
      rankedIds([
        candidate("A", { username: "b" }),
        candidate("B", { username: "Z" }),
        candidate("C", { username: "a" }),
      ]),
    ).toEqual([
      ["B", 1],
      ["C", 2],
      ["A", 3],
    ]);
  });

  it("아이디까지 같으면 id 오름차순이다", () => {
    expect(
      rankedIds([
        candidate("P2", { username: "same" }),
        candidate("P1", { username: "same" }),
      ]),
    ).toEqual([
      ["P1", 1],
      ["P2", 2],
    ]);
  });

  it("입력을 바꾸지 않고 대상이 없으면 빈 배열이다", () => {
    const input = [candidate("B", { ratingDelta: 0 }), candidate("A", { ratingDelta: 1 })];
    rankTournamentRatingRise(input);
    expect(input.map((entry) => entry.player.id)).toEqual(["B", "A"]);
    expect(rankTournamentRatingRise([])).toEqual([]);
  });
});
