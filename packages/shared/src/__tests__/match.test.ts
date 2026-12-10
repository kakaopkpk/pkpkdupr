import { describe, expect, it } from "vitest";
import {
  getMatchEditFields,
  getMatchRatingLockReason,
  isMatchRecordDeletable,
  isMatchRecordEditable,
  isMatchScoreBelowWinMinimum,
  isStandardMatchScore,
  isValidBracketRound,
  isWithinMatchEditWindow,
  MATCH_EDIT_WINDOW_MS,
  resolveMatchRatingExcluded,
  resolveRatingExcludedAfterEdit,
  type Match,
} from "../match";

describe("isWithinMatchEditWindow", () => {
  const startsAt = new Date("2026-07-31T10:00:00.000Z");

  it("경기 시작 전이면 true를 반환한다", () => {
    expect(
      isWithinMatchEditWindow(startsAt, new Date("2026-07-31T09:00:00.000Z")),
    ).toBe(true);
  });

  it("시작 후 정확히 24시간이면 true를 반환한다", () => {
    expect(
      isWithinMatchEditWindow(
        startsAt,
        new Date(startsAt.getTime() + MATCH_EDIT_WINDOW_MS),
      ),
    ).toBe(true);
  });

  it("시작 후 24시간 + 1ms이면 false를 반환한다", () => {
    expect(
      isWithinMatchEditWindow(
        startsAt,
        new Date(startsAt.getTime() + MATCH_EDIT_WINDOW_MS + 1),
      ),
    ).toBe(false);
  });
});

describe("isMatchRecordEditable", () => {
  const startsAt = new Date("2026-07-31T10:00:00.000Z");
  const now = new Date("2026-07-31T12:00:00.000Z");
  const match = {
    status: "completed",
    matchStartsAt: startsAt,
  } as Pick<Match, "status" | "matchStartsAt">;

  it("완료 경기와 점수 없는 진행 중 경기는 true를 반환한다", () => {
    expect(isMatchRecordEditable(match, now)).toBe(true);
    expect(
      isMatchRecordEditable({ ...match, status: "created" }, now),
    ).toBe(true);
  });

  it("취소된 경기면 false를 반환한다", () => {
    expect(isMatchRecordEditable({ ...match, status: "cancelled" }, now)).toBe(
      false,
    );
  });

  it("시작 후 정확히 24시간이면 true, +1ms면 false를 반환한다", () => {
    expect(
      isMatchRecordEditable(
        match,
        new Date(startsAt.getTime() + MATCH_EDIT_WINDOW_MS),
      ),
    ).toBe(true);
    expect(
      isMatchRecordEditable(
        match,
        new Date(startsAt.getTime() + MATCH_EDIT_WINDOW_MS + 1),
      ),
    ).toBe(false);
  });
});

describe("isMatchRecordDeletable", () => {
  const startsAt = new Date("2026-07-31T10:00:00.000Z");
  const now = new Date("2026-07-31T12:00:00.000Z");
  const match = {
    status: "completed" as const,
    matchStartsAt: startsAt,
    source: "player_created" as const,
  };

  it("시작 후 24시간 이내의 완료·진행 중 경기는 true를 반환한다", () => {
    expect(isMatchRecordDeletable(match, now)).toBe(true);
    expect(
      isMatchRecordDeletable({ ...match, status: "created" }, now),
    ).toBe(true);
  });

  it("막 만든 진행 중 경기(시작 시각 = 지금)는 true를 반환한다", () => {
    expect(
      isMatchRecordDeletable(
        { ...match, status: "created" },
        startsAt,
      ),
    ).toBe(true);
  });

  it("대진 경기(admin_created)는 예정·진행 중이면 false, 완료면 true를 반환한다", () => {
    const bracket = { ...match, source: "admin_created" as const };
    expect(
      isMatchRecordDeletable({ ...bracket, status: "scheduled" }, now),
    ).toBe(false);
    expect(
      isMatchRecordDeletable({ ...bracket, status: "created" }, now),
    ).toBe(false);
    expect(isMatchRecordDeletable(bracket, now)).toBe(true);
  });

  it("아직 시작하지 않은 경기는 false를 반환한다", () => {
    expect(
      isMatchRecordDeletable(match, new Date(startsAt.getTime() - 1)),
    ).toBe(false);
  });

  it("완료되지 않은 관리자 예정 경기는 false, 완료됐으면 true를 반환한다", () => {
    expect(
      isMatchRecordDeletable(
        { ...match, source: "admin_created", status: "created" },
        now,
      ),
    ).toBe(false);
    expect(
      isMatchRecordDeletable({ ...match, source: "admin_created" }, now),
    ).toBe(true);
  });

  it("취소·24시간 경과 경기는 false를 반환한다", () => {
    expect(isMatchRecordDeletable({ ...match, status: "cancelled" }, now)).toBe(
      false,
    );
    expect(
      isMatchRecordDeletable(
        match,
        new Date(startsAt.getTime() + MATCH_EDIT_WINDOW_MS + 1),
      ),
    ).toBe(false);
  });
});

// 2026-12-10(목) KST 19:59·20:00
const BEFORE_EVENING = new Date("2026-12-10T10:59:00.000Z");
const EVENING = new Date("2026-12-10T11:00:00.000Z");

describe("getMatchRatingLockReason", () => {
  it("게스트가 있으면 세션·시각과 상관없이 guest다", () => {
    expect(
      getMatchRatingLockReason({
        hasGuest: true,
        sessionKind: "tournament",
        startsAt: EVENING,
      }),
    ).toBe("guest");
    expect(
      getMatchRatingLockReason({
        hasGuest: true,
        sessionKind: "regular",
        startsAt: EVENING,
      }),
    ).toBe("guest");
  });

  it("대회 세션이면 시각과 상관없이 tournament다", () => {
    expect(
      getMatchRatingLockReason({
        hasGuest: false,
        sessionKind: "tournament",
        startsAt: BEFORE_EVENING,
      }),
    ).toBe("tournament");
  });

  it("정기 세션은 20:00 KST부터 regular_evening이고 19:59는 고정이 아니다", () => {
    expect(
      getMatchRatingLockReason({
        hasGuest: false,
        sessionKind: "regular",
        startsAt: EVENING,
      }),
    ).toBe("regular_evening");
    expect(
      getMatchRatingLockReason({
        hasGuest: false,
        sessionKind: "regular",
        startsAt: BEFORE_EVENING,
      }),
    ).toBeNull();
  });

  it("회원 세션·세션 없음은 20시 이후여도 고정이 아니다", () => {
    expect(
      getMatchRatingLockReason({
        hasGuest: false,
        sessionKind: "custom",
        startsAt: EVENING,
      }),
    ).toBeNull();
    expect(
      getMatchRatingLockReason({
        hasGuest: false,
        sessionKind: null,
        startsAt: EVENING,
      }),
    ).toBeNull();
  });
});

describe("resolveMatchRatingExcluded", () => {
  it("게스트면 rated가 true여도 미반영이다", () => {
    expect(
      resolveMatchRatingExcluded({
        hasGuest: true,
        sessionKind: "regular",
        startsAt: EVENING,
        rated: true,
      }),
    ).toBe(true);
  });

  it("대회·정기 20시 이후면 rated가 false여도 반영이다", () => {
    expect(
      resolveMatchRatingExcluded({
        hasGuest: false,
        sessionKind: "tournament",
        startsAt: BEFORE_EVENING,
        rated: false,
      }),
    ).toBe(false);
    expect(
      resolveMatchRatingExcluded({
        hasGuest: false,
        sessionKind: "regular",
        startsAt: EVENING,
      }),
    ).toBe(false);
  });

  it("고정이 아니면 rated가 true일 때만 반영이고 생략은 미반영이다", () => {
    const input = {
      hasGuest: false,
      sessionKind: "regular",
      startsAt: BEFORE_EVENING,
    } as const;
    expect(resolveMatchRatingExcluded({ ...input, rated: true })).toBe(false);
    expect(resolveMatchRatingExcluded({ ...input, rated: false })).toBe(true);
    expect(resolveMatchRatingExcluded(input)).toBe(true);
  });
});

describe("resolveRatingExcludedAfterEdit", () => {
  const teamsOf = (...guestFlags: boolean[][]) =>
    guestFlags.map((flags) => ({
      players: flags.map((isGuest) => ({ isGuest })),
    }));
  const members = teamsOf([false, false], [false, false]);
  const withGuest = teamsOf([false, false], [false, true]);
  const nextOf = (
    teams: ReturnType<typeof teamsOf>,
    sessionKind: "regular" | "custom" | "tournament" | null = null,
    matchStartsAt = BEFORE_EVENING,
  ) => ({ teams, sessionKind, matchStartsAt });

  it("진행 중 경기에 처음 점수를 넣으면 게스트가 있을 때 미반영이다", () => {
    const created = { status: "created", ratingExcluded: false } as const;
    expect(resolveRatingExcludedAfterEdit(created, nextOf(withGuest))).toBe(
      true,
    );
  });

  it("진행 중 경기에 처음 점수를 넣으면 고정 규칙이 없을 때 시작 때 저장값을 유지한다", () => {
    const rated = { status: "created", ratingExcluded: false } as const;
    const unrated = { status: "created", ratingExcluded: true } as const;
    expect(resolveRatingExcludedAfterEdit(rated, nextOf(members))).toBe(false);
    expect(resolveRatingExcludedAfterEdit(unrated, nextOf(members))).toBe(true);
    expect(
      resolveRatingExcludedAfterEdit(unrated, nextOf(members, "regular")),
    ).toBe(true);
  });

  it("진행 중 경기에 처음 점수를 넣을 때 대회·정기 20시 이후면 저장값이 미반영이어도 반영이다", () => {
    const unrated = { status: "scheduled", ratingExcluded: true } as const;
    expect(
      resolveRatingExcludedAfterEdit(unrated, nextOf(members, "tournament")),
    ).toBe(false);
    expect(
      resolveRatingExcludedAfterEdit(
        unrated,
        nextOf(members, "regular", EVENING),
      ),
    ).toBe(false);
  });

  it("이미 completed이고 미반영이면 게스트가 모두 정회원이 돼도, 정기 20시 이후여도 true를 유지한다", () => {
    const excluded = { status: "completed", ratingExcluded: true } as const;
    expect(resolveRatingExcludedAfterEdit(excluded, nextOf(members))).toBe(
      true,
    );
    expect(
      resolveRatingExcludedAfterEdit(
        excluded,
        nextOf(members, "regular", EVENING),
      ),
    ).toBe(true);
  });

  it("이미 completed이고 반영이면 게스트가 새로 들어올 때만 true다", () => {
    const included = { status: "completed", ratingExcluded: false } as const;
    expect(resolveRatingExcludedAfterEdit(included, nextOf(members))).toBe(
      false,
    );
    expect(resolveRatingExcludedAfterEdit(included, nextOf(withGuest))).toBe(
      true,
    );
  });
});

describe("getMatchEditFields", () => {
  const player = (id: string) => ({ id }) as Match["teams"][0]["players"][0];
  const base = {
    type: "singles",
    location: "야탑초등학교",
    teams: [
      { id: "a", name: "Team A", players: [player("p1")] },
      { id: "b", name: "Team B", players: [player("p2")] },
    ],
    scores: [{ scoreA: 11, scoreB: 7 }],
    matchStartsAt: new Date("2026-11-19T10:00:00.000Z"),
  } as unknown as Match;

  it("JSON 스냅샷 날짜·빈 이름만 다르면 바뀐 것이 없다", () => {
    const json = JSON.parse(JSON.stringify({ ...base, name: "" })) as Match;
    expect(getMatchEditFields(base, json)).toEqual([]);
  });

  it("점수·선수·세션이 바뀌면 그 항목을 돌려준다", () => {
    const after = {
      ...base,
      teams: [base.teams[0], { ...base.teams[1], players: [player("p3")] }],
      scores: [{ scoreA: 7, scoreB: 11 }],
      session: { id: "Ssess001" },
    } as unknown as Match;
    expect(getMatchEditFields(base, after)).toEqual(["scores", "players", "session"]);
  });

  it("평점 반영 여부만 바뀌면 ratingExcluded를 돌려준다", () => {
    const included = { ...base, ratingExcluded: false } as Match;
    const excluded = { ...base, ratingExcluded: true } as Match;
    expect(getMatchEditFields(included, excluded)).toEqual(["ratingExcluded"]);
    expect(getMatchEditFields(excluded, included)).toEqual(["ratingExcluded"]);
    // ratingExcluded가 없는 오래된 스냅샷은 반영(false)으로 본다
    expect(getMatchEditFields(base, included)).toEqual([]);
  });

  describe("복식 팀 순서", () => {
    const doubles = {
      ...base,
      type: "men-doubles",
      teams: [
        { id: "a", name: "Team A", players: [player("p1"), player("p2")] },
        { id: "b", name: "Team B", players: [player("p3"), player("p4")] },
      ],
    } as unknown as Match;
    const withTeams = (teamA: string[], teamB: string[]) =>
      ({
        ...doubles,
        teams: [
          { id: "a", name: "Team A", players: teamA.map(player) },
          { id: "b", name: "Team B", players: teamB.map(player) },
        ],
      }) as unknown as Match;

    it("팀 안 선수 순서만 바뀌면 바뀐 것이 없다", () => {
      expect(
        getMatchEditFields(doubles, withTeams(["p2", "p1"], ["p4", "p3"])),
      ).toEqual([]);
    });

    it("팀 순서가 바뀌면 players를 돌려준다", () => {
      expect(
        getMatchEditFields(doubles, withTeams(["p3", "p4"], ["p1", "p2"])),
      ).toEqual(["players"]);
    });

    it("팀 사이로 선수가 옮겨 가면 players를 돌려준다", () => {
      expect(
        getMatchEditFields(doubles, withTeams(["p1", "p3"], ["p2", "p4"])),
      ).toEqual(["players"]);
    });
  });
});

describe("isValidBracketRound", () => {
  it("1 이상 정수만 true를 반환한다", () => {
    expect(isValidBracketRound(1)).toBe(true);
    expect(isValidBracketRound(12)).toBe(true);
    for (const value of [0, -1, 1.5, Number.NaN, "1", null, undefined]) {
      expect(isValidBracketRound(value)).toBe(false);
    }
  });
});

describe("isMatchScoreBelowWinMinimum", () => {
  it("이긴 팀 점수가 11점 미만이면 true다", () => {
    expect(isMatchScoreBelowWinMinimum({ scoreA: 1, scoreB: 0 })).toBe(true);
    expect(isMatchScoreBelowWinMinimum({ scoreA: 8, scoreB: 10 })).toBe(true);
    expect(isMatchScoreBelowWinMinimum({ scoreA: 10, scoreB: 9 })).toBe(true);
  });

  it("어느 팀이든 11점 이상이면 false다", () => {
    expect(isMatchScoreBelowWinMinimum({ scoreA: 11, scoreB: 0 })).toBe(false);
    expect(isMatchScoreBelowWinMinimum({ scoreA: 9, scoreB: 11 })).toBe(false);
    expect(isMatchScoreBelowWinMinimum({ scoreA: 11, scoreB: 10 })).toBe(
      false,
    );
    expect(isMatchScoreBelowWinMinimum({ scoreA: 15, scoreB: 21 })).toBe(
      false,
    );
  });
});

describe("isStandardMatchScore", () => {
  const isStandard = (scoreA: number, scoreB: number) =>
    isStandardMatchScore({ scoreA, scoreB });

  it("11:0~11:9는 11점제 점수다", () => {
    for (let loserScore = 0; loserScore <= 9; loserScore += 1) {
      expect(isStandard(11, loserScore)).toBe(true);
      expect(isStandard(loserScore, 11)).toBe(true);
    }
  });

  it("듀스는 2점 차로 끝나고 15점이 상한이다", () => {
    expect(isStandard(12, 10)).toBe(true);
    expect(isStandard(13, 11)).toBe(true);
    expect(isStandard(14, 12)).toBe(true);
    expect(isStandard(15, 13)).toBe(true);
    expect(isStandard(15, 14)).toBe(true);
    expect(isStandard(14, 15)).toBe(true);
  });

  it("11점제로 끝날 수 없는 점수는 아니다", () => {
    expect(isStandard(11, 10)).toBe(false);
    expect(isStandard(13, 10)).toBe(false);
    expect(isStandard(12, 11)).toBe(false);
    expect(isStandard(12, 5)).toBe(false);
    expect(isStandard(14, 13)).toBe(false);
    expect(isStandard(15, 12)).toBe(false);
    expect(isStandard(15, 0)).toBe(false);
    expect(isStandard(16, 14)).toBe(false);
    expect(isStandard(21, 15)).toBe(false);
  });

  it("이긴 팀이 11점 미만이거나 승패가 없는 점수는 아니다", () => {
    expect(isStandard(10, 8)).toBe(false);
    expect(isStandard(1, 0)).toBe(false);
    expect(isStandard(11, 11)).toBe(false);
    expect(isStandard(15, 15)).toBe(false);
  });

  it("정수가 아니거나 음수인 점수는 아니다", () => {
    expect(isStandard(11, -1)).toBe(false);
    expect(isStandard(11, 8.5)).toBe(false);
    expect(isStandard(Number.NaN, 5)).toBe(false);
  });
});
