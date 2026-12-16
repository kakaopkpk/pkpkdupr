import { describe, expect, it } from "vitest";
import {
  getOpenSessionIdFromState,
  getSessionLinkCopyText,
  getSessionLinkUrl,
  toOpenSessionState,
} from "@/lib/sessionLink";

describe("getSessionLinkUrl", () => {
  it("배포 base 아래 sessions/<id> 주소를 만든다", () => {
    expect(getSessionLinkUrl("abc-1", "https://a.io", "/pkpkdupr/")).toBe(
      "https://a.io/pkpkdupr/sessions/abc-1",
    );
  });

  it("id의 경로 구분자는 이스케이프한다", () => {
    expect(getSessionLinkUrl("a/b", "https://a.io", "/")).toBe("https://a.io/sessions/a%2Fb");
  });
});

describe("getOpenSessionIdFromState", () => {
  it("세션 열기 표시에서 id를 읽는다", () => {
    expect(getOpenSessionIdFromState(toOpenSessionState("s1"))).toBe("s1");
    expect(getOpenSessionIdFromState(null)).toBeNull();
    expect(getOpenSessionIdFromState({ openSessionId: "" })).toBeNull();
    expect(getOpenSessionIdFromState({ openSessionId: 1 })).toBeNull();
    expect(getOpenSessionIdFromState({ openRulesGuide: true })).toBeNull();
  });
});

describe("getSessionLinkCopyText", () => {
  it("끝나기 전은 초대 링크, 끝난 세션은 세션 링크다", () => {
    expect(getSessionLinkCopyText(false)).toEqual({
      label: "초대 링크 복사",
      copiedMessage: "초대 링크를 복사했어요",
    });
    expect(getSessionLinkCopyText(true)).toEqual({
      label: "세션 링크 복사",
      copiedMessage: "링크를 복사했어요",
    });
  });
});
