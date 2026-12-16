import { describe, expect, it } from "vitest";
import { getRulesGuideUrl, isOpenRulesGuideState } from "@/lib/rulesGuideLink";

const ORIGIN = "https://example.github.io";

describe("getRulesGuideUrl", () => {
  it("배포 base를 붙인 절대 주소를 만든다", () => {
    expect(getRulesGuideUrl(ORIGIN, "/pkpkdupr/")).toBe(`${ORIGIN}/pkpkdupr/rules`);
    expect(getRulesGuideUrl("http://localhost:8080", "/")).toBe(
      "http://localhost:8080/rules",
    );
  });

  it("끝 슬래시 없는 base도 받는다", () => {
    expect(getRulesGuideUrl(ORIGIN, "/pkpkdupr")).toBe(`${ORIGIN}/pkpkdupr/rules`);
  });
});

describe("isOpenRulesGuideState", () => {
  it("규칙 안내 열기 표시만 참이다", () => {
    expect(isOpenRulesGuideState({ openRulesGuide: true })).toBe(true);
    expect(isOpenRulesGuideState(null)).toBe(false);
    expect(isOpenRulesGuideState({ openRulesGuide: "true" })).toBe(false);
  });
});
