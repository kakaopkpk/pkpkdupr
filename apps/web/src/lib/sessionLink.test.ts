import { describe, expect, it } from "vitest";
import {
  getOpenSessionFromState,
  isSessionJoinSearch,
  toOpenSessionState,
} from "@/lib/sessionLink";

describe("getOpenSessionFromState", () => {
  it("세션 열기 표시에서 id와 참여 여부를 읽는다", () => {
    expect(getOpenSessionFromState(toOpenSessionState("s1"))).toEqual({
      sessionId: "s1",
      join: false,
    });
    expect(getOpenSessionFromState(toOpenSessionState("s1", true))).toEqual({
      sessionId: "s1",
      join: true,
    });
    expect(getOpenSessionFromState(null)).toBeNull();
    expect(getOpenSessionFromState({ openSessionId: "" })).toBeNull();
    expect(getOpenSessionFromState({ openSessionId: 1 })).toBeNull();
    expect(getOpenSessionFromState({ openRulesGuide: true })).toBeNull();
    expect(getOpenSessionFromState({ openSessionId: "s1", joinSession: "1" })).toEqual({
      sessionId: "s1",
      join: false,
    });
  });
});

describe("isSessionJoinSearch", () => {
  it("join=1일 때만 참여 표시다", () => {
    expect(isSessionJoinSearch("?join=1")).toBe(true);
    expect(isSessionJoinSearch("?a=b&join=1")).toBe(true);
    expect(isSessionJoinSearch("")).toBe(false);
    expect(isSessionJoinSearch("?join=0")).toBe(false);
    expect(isSessionJoinSearch("?join")).toBe(false);
  });
});
