import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getRulesGuideUrl,
  isOpenRulesGuideState,
  shareRulesGuideLink,
} from "@/lib/rulesGuideLink";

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

describe("shareRulesGuideLink", () => {
  const URL_ = `${ORIGIN}/rules`;

  const stubBrowser = (navigatorValue: Partial<Navigator>) => {
    vi.stubGlobal("window", { location: { origin: ORIGIN } });
    vi.stubGlobal("navigator", navigatorValue);
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("공유 시트가 있으면 제목과 링크로 공유한다", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    stubBrowser({ share, clipboard: { writeText } as unknown as Clipboard });
    await expect(shareRulesGuideLink("피클볼 기본 규칙")).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "피클볼 기본 규칙", url: URL_ });
    expect(writeText).not.toHaveBeenCalled();
  });

  it("사용자가 공유 시트를 닫으면 복사하지 않는다", async () => {
    const writeText = vi.fn();
    stubBrowser({
      share: vi.fn().mockRejectedValue(new DOMException("", "AbortError")),
      clipboard: { writeText } as unknown as Clipboard,
    });
    await expect(shareRulesGuideLink("t")).resolves.toBe("canceled");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("공유가 거절되면 링크를 복사한다", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubBrowser({
      share: vi.fn().mockRejectedValue(new DOMException("", "NotAllowedError")),
      clipboard: { writeText } as unknown as Clipboard,
    });
    await expect(shareRulesGuideLink("t")).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith(URL_);
  });

  it("공유 시트가 없으면 링크를 복사한다", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubBrowser({ clipboard: { writeText } as unknown as Clipboard });
    await expect(shareRulesGuideLink("t")).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith(URL_);
  });

  it("복사도 못 하면 failed다", async () => {
    stubBrowser({});
    await expect(shareRulesGuideLink("t")).resolves.toBe("failed");
    stubBrowser({
      clipboard: {
        writeText: vi.fn().mockRejectedValue(new Error("denied")),
      } as unknown as Clipboard,
    });
    await expect(shareRulesGuideLink("t")).resolves.toBe("failed");
  });
});
