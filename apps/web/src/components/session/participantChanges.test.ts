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

  it("기준값 대비 체크한 회원은 추가, 푼 회원은 삭제한다", () => {
    expect(
      computeParticipantChanges({
        baselineIds: ids("a", "b"),
        selectedIds: ids("a", "c"),
        lockedIds: ids(),
      }),
    ).toEqual([
      { playerId: "c", action: "add" },
      { playerId: "b", action: "remove" },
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

  it("폼을 연 뒤 남이 참여한 회원은 기준값에 없어도 체크가 없으면 삭제하지 않는다", () => {
    // 기준값은 열 때의 {a}. 남이 b를 참여시켜도 기준값·체크는 그대로다
    const baselineIds = ids("a");
    expect(
      computeParticipantChanges({
        baselineIds,
        selectedIds: ids("a"),
        lockedIds: ids(),
      }),
    ).toEqual([]);
  });

  it("폼을 연 뒤 남이 취소한 회원은 체크가 남아 있어도 기준값에 있으면 추가하지 않는다", () => {
    // 기준값 {a, b}, 체크 {a, b}. 남이 b를 취소해도 요청에는 변경이 없다
    expect(
      computeParticipantChanges({
        baselineIds: ids("a", "b"),
        selectedIds: ids("a", "b"),
        lockedIds: ids(),
      }),
    ).toEqual([]);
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
