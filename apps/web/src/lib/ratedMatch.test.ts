import { describe, expect, it } from "vitest";
import { resolveRatedSelection } from "./ratedMatch";

describe("resolveRatedSelection", () => {
  it("고정이 아니면 회원 선택 값이다", () => {
    expect(resolveRatedSelection(true, null)).toEqual({
      rated: true,
      isLocked: false,
      lockLabel: null,
    });
    expect(resolveRatedSelection(false, null).rated).toBe(false);
  });

  it("게스트 포함은 선택과 상관없이 꺼짐 고정이다", () => {
    expect(resolveRatedSelection(true, "guest")).toEqual({
      rated: false,
      isLocked: true,
      lockLabel: "게스트 포함",
    });
  });

  it("대회·정기 세션 8시 이후는 켬 고정이다", () => {
    expect(resolveRatedSelection(false, "tournament")).toEqual({
      rated: true,
      isLocked: true,
      lockLabel: "대회",
    });
    expect(resolveRatedSelection(false, "regular_evening")).toEqual({
      rated: true,
      isLocked: true,
      lockLabel: "정기 세션 8시 이후",
    });
  });
});
