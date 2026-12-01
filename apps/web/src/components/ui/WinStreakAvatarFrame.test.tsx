import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WIN_STREAK_MIN } from "@pkpkdupr/shared/streak";
import {
  WinStreakAvatarFrame,
  WinStreakAvatarTag,
} from "@/components/ui/WinStreakAvatarFrame";

const render = (winStreak: number | null) =>
  renderToStaticMarkup(
    <WinStreakAvatarFrame winStreak={winStreak} size="lg">
      <span>avatar</span>
    </WinStreakAvatarFrame>,
  );

describe("WinStreakAvatarFrame", () => {
  it("연승 기준점(3연승)부터 링과 연승 태그를 붙인다", () => {
    expect(WIN_STREAK_MIN).toBe(3);
    const markup = render(3);
    expect(markup).toContain("pk-streak-ring");
    expect(markup).toContain("3연승 중");
  });

  it("기준점보다 짧은 연승이나 연승 없음은 아바타만 그린다", () => {
    expect(render(2)).not.toContain("pk-streak-ring");
    expect(render(null)).not.toContain("pk-streak-ring");
  });

  it("태그가 있으면 3~9연승은 1단계, 10연승부터 굵은 링이다", () => {
    expect(render(9)).toContain("--pk-streak-ring:2.5px");
    expect(render(10)).toContain("--pk-streak-ring:3.5px");
  });

  it("태그 없이 쓰면 연승 수와 상관없이 1단계 링만 두른다", () => {
    const renderTagless = (winStreak: number) =>
      renderToStaticMarkup(
        <WinStreakAvatarFrame winStreak={winStreak} showTag={false}>
          <span>avatar</span>
        </WinStreakAvatarFrame>,
      );
    const markup = renderTagless(22);
    expect(markup).toContain("--pk-streak-ring:2px");
    expect(markup).not.toContain("data-glow");
    expect(markup).not.toContain("연승 중");
    expect(renderTagless(2)).not.toContain("pk-streak-ring");
  });

  it("WinStreakAvatarTag는 링 없이 연승 태그만 붙이고, 기준점보다 짧으면 아바타만 그린다", () => {
    const renderTag = (winStreak: number) =>
      renderToStaticMarkup(
        <WinStreakAvatarTag winStreak={winStreak}>
          <span>avatar</span>
        </WinStreakAvatarTag>,
      );
    expect(renderTag(4)).toContain("4연승 중");
    expect(renderTag(4)).not.toContain("pk-streak-ring");
    expect(renderTag(2)).toBe("<span>avatar</span>");
  });
});
