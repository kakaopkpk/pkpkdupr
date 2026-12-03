import { describe, expect, it } from "vitest";
import { IN_PROGRESS_MATCH_TIMEOUT_MS } from "@pkpkdupr/shared/session";
import {
  EMPTY_SLOTS,
  addSlotPlayer,
  buildPickList,
  getNextSlotIndex,
  getScoreBlockMessage,
  getSlotTeams,
  isExpiredInProgressEditMatch,
  removeSlotPlayer,
  slotsFromTeams,
  swapSlots,
  type RecordSlots,
} from "./recordMatch.utils";

const fill = (...ids: string[]) =>
  ids.reduce<RecordSlots>((slots, id) => addSlotPlayer(slots, id), EMPTY_SLOTS);

describe("addSlotPlayer", () => {
  it("왼쪽부터 첫 빈자리(1→2→3→4)에 채운다", () => {
    expect(fill("a")).toEqual(["a", null, null, null]);
    expect(fill("a", "b")).toEqual(["a", "b", null, null]);
    expect(fill("a", "b", "c", "d")).toEqual(["a", "b", "c", "d"]);
  });

  it("중간에 빈자리가 생기면 그 자리부터 다시 채운다", () => {
    const slots = removeSlotPlayer(fill("a", "b", "c"), "a");
    expect(addSlotPlayer(slots, "e")).toEqual(["e", "b", "c", null]);
  });

  it("고른 빈자리가 있으면 그 자리에 채운다", () => {
    expect(addSlotPlayer(fill("a"), "b", 2)).toEqual(["a", null, "b", null]);
  });

  it("고른 자리가 이미 차 있으면 왼쪽부터 첫 빈자리에 채운다", () => {
    expect(addSlotPlayer(fill("a"), "b", 0)).toEqual(["a", "b", null, null]);
  });

  it("이미 자리에 있거나 자리가 다 차면 그대로 둔다", () => {
    const full = fill("a", "b", "c", "d");
    expect(addSlotPlayer(full, "e")).toBe(full);
    const one = fill("a");
    expect(addSlotPlayer(one, "a")).toBe(one);
  });
});

describe("getNextSlotIndex", () => {
  it("고른 빈자리 → 왼쪽 첫 빈자리 → 없음 순으로 정한다", () => {
    expect(getNextSlotIndex(EMPTY_SLOTS)).toBe(0);
    expect(getNextSlotIndex(EMPTY_SLOTS, 3)).toBe(3);
    expect(getNextSlotIndex(fill("a"), 0)).toBe(1);
    expect(getNextSlotIndex(fill("a", "b", "c", "d"))).toBeNull();
  });
});

describe("removeSlotPlayer", () => {
  it("그 자리만 비우고 다른 플레이어는 움직이지 않는다", () => {
    expect(removeSlotPlayer(fill("a", "b", "c"), "b")).toEqual([
      "a",
      null,
      "c",
      null,
    ]);
    expect(removeSlotPlayer(fill("a", "b", "c"), "c")).toEqual([
      "a",
      "b",
      null,
      null,
    ]);
  });
});

describe("swapSlots", () => {
  it("두 플레이어 자리를 맞바꾼다", () => {
    expect(swapSlots(fill("a", "b", "c", "d"), 1, 2)).toEqual([
      "a",
      "c",
      "b",
      "d",
    ]);
  });

  it("빈자리로는 옮긴다", () => {
    expect(swapSlots(fill("a", "b"), 1, 2)).toEqual(["a", null, "b", null]);
  });
});

describe("getSlotTeams", () => {
  it("양 팀 1명씩이면 단식, 2명씩이면 복식 팀이다", () => {
    expect(getSlotTeams(["a", null, "b", null])).toEqual([["a"], ["b"]]);
    expect(getSlotTeams([null, "a", null, "b"])).toEqual([["a"], ["b"]]);
    expect(getSlotTeams(fill("a", "b", "c", "d"))).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("한쪽 팀에만 2명이거나 인원이 맞지 않으면 null이다", () => {
    expect(getSlotTeams(fill("a", "b"))).toBeNull();
    expect(getSlotTeams(fill("a", "b", "c"))).toBeNull();
    expect(getSlotTeams(EMPTY_SLOTS)).toBeNull();
  });
});

describe("getScoreBlockMessage", () => {
  it("아직 다 고르지 않은 점수는 막지 않는다", () => {
    expect(getScoreBlockMessage({ scoreA: null, scoreB: null })).toBeNull();
    expect(getScoreBlockMessage({ scoreA: 5, scoreB: null })).toBeNull();
  });

  it("같은 점수는 막는다", () => {
    expect(getScoreBlockMessage({ scoreA: 11, scoreB: 11 })).toBe(
      "같은 점수는 저장할 수 없어요",
    );
    expect(getScoreBlockMessage({ scoreA: 5, scoreB: 5 })).toBe(
      "같은 점수는 저장할 수 없어요",
    );
  });

  it("이긴 팀이 11점 미만이면 막는다", () => {
    expect(getScoreBlockMessage({ scoreA: 1, scoreB: 0 })).toBe(
      "이긴 팀은 11점 이상이어야 해요",
    );
    expect(getScoreBlockMessage({ scoreA: 8, scoreB: 10 })).toBe(
      "이긴 팀은 11점 이상이어야 해요",
    );
  });

  it("이긴 팀이 11점 이상이면 11점제 밖 점수여도 막지 않는다", () => {
    expect(getScoreBlockMessage({ scoreA: 11, scoreB: 7 })).toBeNull();
    expect(getScoreBlockMessage({ scoreA: 11, scoreB: 10 })).toBeNull();
    expect(getScoreBlockMessage({ scoreA: 15, scoreB: 21 })).toBeNull();
  });
});

describe("slotsFromTeams", () => {
  it("팀 순서대로 자리에 그대로 둔다", () => {
    expect(slotsFromTeams([["a"], ["b"]])).toEqual(["a", null, "b", null]);
    expect(slotsFromTeams([["a", "b"], ["c", "d"]])).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("buildPickList", () => {
  const player = (id: string, lastPlayedAt: string | null = null) => ({
    id,
    username: id,
    status: "active",
    lastPlayedAt,
  });
  const players = [
    player("me", "2026-11-01T00:00:00Z"),
    player("busy", "2026-11-16T00:00:00Z"),
    player("joined", "2026-11-02T00:00:00Z"),
    player("recent", "2026-11-15T00:00:00Z"),
  ];
  const ids = (list: { id: string }[]) => list.map((item) => item.id);

  it("나를 세션 참여자·경기 중인 사람보다 먼저 맨 위에 둔다", () => {
    expect(
      ids(
        buildPickList(players, {
          query: "",
          participantIds: ["joined"],
          busyIds: new Set(["busy", "me"]),
          currentPlayerId: "me",
        }),
      ),
    ).toEqual(["me", "joined", "busy", "recent"]);
  });

  it("검색어에 맞지 않으면 나도 거른다", () => {
    expect(
      ids(
        buildPickList(players, {
          query: "rec",
          participantIds: [],
          busyIds: new Set(),
          currentPlayerId: "me",
        }),
      ),
    ).toEqual(["recent"]);
  });
});

describe("isExpiredInProgressEditMatch", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");
  const startedAgo = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const inProgress = {
    status: "created" as const,
    round: null,
    scores: [],
    matchStartsAt: startedAgo(IN_PROGRESS_MATCH_TIMEOUT_MS),
  };

  it("시작 2시간이 지난 라운드·점수 없는 진행 중 경기면 true", () => {
    expect(isExpiredInProgressEditMatch(inProgress, now)).toBe(true);
  });

  it("시작 2시간 전이면 false", () => {
    expect(
      isExpiredInProgressEditMatch(
        {
          ...inProgress,
          matchStartsAt: startedAgo(IN_PROGRESS_MATCH_TIMEOUT_MS - 1000),
        },
        now,
      ),
    ).toBe(false);
  });

  it("라운드 있는 대진 경기는 false", () => {
    expect(isExpiredInProgressEditMatch({ ...inProgress, round: 1 }, now)).toBe(
      false,
    );
  });

  it("점수가 있거나 완료된 경기는 false", () => {
    expect(
      isExpiredInProgressEditMatch(
        { ...inProgress, scores: [{ scoreA: 11, scoreB: 5 }] },
        now,
      ),
    ).toBe(false);
    expect(
      isExpiredInProgressEditMatch({ ...inProgress, status: "completed" }, now),
    ).toBe(false);
  });
});
