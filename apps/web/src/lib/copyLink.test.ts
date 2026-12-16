import { afterEach, describe, expect, it, vi } from "vitest";
import { copyLink } from "@/lib/copyLink";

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
