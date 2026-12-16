import { describe, expect, it } from "vitest";
import {
  applyParticipantChanges,
  computeParticipantChanges,
} from "./participantChanges";

const ids = (...values: string[]) => new Set(values);

describe("computeParticipantChanges", () => {
  it("체크를 바꾸지 않았으면 변경이 없다", () => {
    expect(
      computeParticipantChanges({
        baselineIds: ids("a", "b"),
        selectedIds: ids("a", "b"),
        lockedIds: ids(),
      }),
    ).toEqual([]);
  });

  it("기준값 대비 체크한 회원은 추가, 푼 회원은 삭제하고 삭제를 먼저 보낸다(정원이 찬 세션 맞바꾸기)", () => {
    expect(
      computeParticipantChanges({
        baselineIds: ids("a", "b"),
        selectedIds: ids("a", "c"),
        lockedIds: ids(),
      }),
    ).toEqual([
      { playerId: "b", action: "remove" },
      { playerId: "c", action: "add" },
    ]);
  });

  it("잠긴 선수는 체크가 없어도 삭제하지 않는다", () => {
    expect(
      computeParticipantChanges({
        baselineIds: ids("a", "b"),
        selectedIds: ids(),
        lockedIds: ids("a"),
      }),
    ).toEqual([{ playerId: "b", action: "remove" }]);
  });

  it("폼을 연 뒤 남이 바꾼 참여는 요청에 섞이지 않고 사용자가 바꾼 체크만 나온다", () => {
    // 열 때 {a, b}. 그사이 남이 b를 취소하고 c를 참여시켜 최신 참여자는 {a, c}다.
    // 사용자는 b·c 체크를 그대로 두고 d만 체크했다
    const baselineIds = ids("a", "b");
    const latestIds = ids("a", "c");
    const selectedIds = ids("a", "b", "d");
    expect(
      computeParticipantChanges({ baselineIds, selectedIds, lockedIds: ids() }),
    ).toEqual([{ playerId: "d", action: "add" }]);
    // 최신 참여자를 기준으로 삼으면 남의 취소(b)를 되살리고 남의 참여(c)를 지운다
    expect(
      computeParticipantChanges({
        baselineIds: latestIds,
        selectedIds,
        lockedIds: ids(),
      }),
    ).toEqual([
      { playerId: "c", action: "remove" },
      { playerId: "b", action: "add" },
      { playerId: "d", action: "add" },
    ]);
  });
});

describe("applyParticipantChanges", () => {
  it("반영된 변경만 기준값에 더하고 원본은 바꾸지 않는다", () => {
    const baselineIds = ids("a", "b");
    const next = applyParticipantChanges(baselineIds, [
      { playerId: "c", action: "add" },
      { playerId: "b", action: "remove" },
    ]);
    expect([...next].sort()).toEqual(["a", "c"]);
    expect([...baselineIds].sort()).toEqual(["a", "b"]);
  });

  it("일부만 반영되면 남은 변경만 다시 계산된다", () => {
    const selectedIds = ids("a", "c", "d");
    const first = computeParticipantChanges({
      baselineIds: ids("a"),
      selectedIds,
      lockedIds: ids(),
    });
    const baselineIds = applyParticipantChanges(ids("a"), [first[0]]);
    expect(
      computeParticipantChanges({ baselineIds, selectedIds, lockedIds: ids() }),
    ).toEqual([first[1]]);
  });
});
