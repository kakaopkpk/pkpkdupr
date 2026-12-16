import { afterEach, describe, expect, it, vi } from "vitest";
import { copyLink, getAppUrl } from "@/lib/copyLink";

describe("getAppUrl", () => {
  it("앞 슬래시가 있든 없든 base 뒤에 붙인다", () => {
    expect(getAppUrl("/rules", "https://a.io", "/pkpkdupr/")).toBe(
      "https://a.io/pkpkdupr/rules",
    );
    expect(getAppUrl("sessions/x", "https://a.io", "/")).toBe("https://a.io/sessions/x");
  });
});

describe("copyLink", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("공유 시트를 열지 않고 클립보드에 복사한다", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const share = vi.fn();
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    await expect(copyLink("https://a.io/x")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://a.io/x");
    expect(share).not.toHaveBeenCalled();
  });

  it("클립보드가 없으면 false다", async () => {
    vi.stubGlobal("navigator", {});
    await expect(copyLink("https://a.io/x")).resolves.toBe(false);
  });

  it("복사가 거부되면 false다", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new DOMException("", "NotAllowedError")) },
    });
    await expect(copyLink("https://a.io/x")).resolves.toBe(false);
  });
});
