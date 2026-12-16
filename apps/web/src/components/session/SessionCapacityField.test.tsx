import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));

import { SessionCapacityField } from "@/components/session/SessionCapacityField";
import { ParticipationControls } from "@/components/session/SessionBlueCard";
import {
  decreaseSessionCapacity,
  formatSessionParticipantsLabel,
  increaseSessionCapacity,
} from "@/components/session/sessionCapacity";

const isDisabled = (markup: string, label: string) =>
  new RegExp(`<button[^>]*aria-label="${label}"[^>]*disabled=""`).test(markup);

describe("정원 스테퍼", () => {
  it("+는 제한 없음에서 4명부터, 20명에서 멈추고 −는 4명에서 제한 없음으로 돌아간다", () => {
    expect(increaseSessionCapacity(null)).toBe(4);
    expect(increaseSessionCapacity(8)).toBe(9);
    expect(increaseSessionCapacity(20)).toBe(20);
    expect(decreaseSessionCapacity(9)).toBe(8);
    expect(decreaseSessionCapacity(4)).toBeNull();
    expect(decreaseSessionCapacity(null)).toBeNull();
  });

  it("값이 없으면 제한 없음이고 −가 꺼진다. 20명이면 +가 꺼진다", () => {
    const empty = renderToStaticMarkup(
      <SessionCapacityField value={null} onChange={() => {}} />,
    );
    expect(empty).toContain("제한 없음");
    expect(isDisabled(empty, "정원 줄이기")).toBe(true);
    expect(isDisabled(empty, "정원 늘리기")).toBe(false);

    const max = renderToStaticMarkup(
      <SessionCapacityField value={20} onChange={() => {}} />,
    );
    expect(max).toContain("20명");
    expect(isDisabled(max, "정원 줄이기")).toBe(false);
    expect(isDisabled(max, "정원 늘리기")).toBe(true);
  });
});

describe("블루 카드 정원 표시", () => {
  const participants = [1, 2, 3, 4, 5].map((index) => ({
    id: `P${index}`,
    username: `p${index}`,
    gender: "M" as const,
    duprRating: null,
    isGuest: false,
  }));

  it("정원이 있으면 N/M명, 없으면 N명이고 진행 중이면 예정이 빠진다", () => {
    expect(
      formatSessionParticipantsLabel({ participants, capacity: 8 }, false),
    ).toBe("5/8명 참여 예정");
    expect(
      formatSessionParticipantsLabel({ participants, capacity: null }, false),
    ).toBe("5명 참여 예정");
    expect(
      formatSessionParticipantsLabel({ participants, capacity: 8 }, true),
    ).toBe("5/8명 참여");
  });

  it("정원이 찼으면 참여하기 대신 꺼진 정원 마감, 이미 참여했으면 취소 버튼 그대로", () => {
    const full = renderToStaticMarkup(
      <ParticipationControls
        isJoined={false}
        pendingAction={null}
        onJoin={() => {}}
        onLeave={() => {}}
        isFull
      />,
    );
    expect(full).toContain("정원 마감");
    expect(full).toMatch(/<button[^>]*disabled=""/);
    expect(full).not.toContain("참여하기");

    const joined = renderToStaticMarkup(
      <ParticipationControls
        isJoined
        pendingAction={null}
        onJoin={() => {}}
        onLeave={() => {}}
        isFull
      />,
    );
    expect(joined).toContain("참여 중");
    expect(joined).not.toContain("정원 마감");
  });
});
