import { describe, expect, it } from "vitest";
import { getAppUrl } from "@/lib/appUrl";

describe("getAppUrl", () => {
  it("앞 슬래시가 있든 없든 base 뒤에 붙인다", () => {
    expect(getAppUrl("/rules", "https://a.io", "/pkpkdupr/")).toBe(
      "https://a.io/pkpkdupr/rules",
    );
    expect(getAppUrl("sessions/x", "https://a.io", "/")).toBe("https://a.io/sessions/x");
  });
});
