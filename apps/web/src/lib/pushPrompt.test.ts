import { describe, expect, it } from "vitest";
import {
  PUSH_PROMPT_SNOOZE_MS,
  isPushPromptSnoozed,
  shouldShowPushPrompt,
  type PushPromptEligibilityInput,
} from "@/lib/pushPrompt";

const NOW = new Date("2026-12-10T09:00:00.000Z");

describe("isPushPromptSnoozed", () => {
  it("닫은 기록이 없거나 읽을 수 없으면 숨기지 않는다", () => {
    expect(isPushPromptSnoozed(null, NOW)).toBe(false);
    expect(isPushPromptSnoozed("not-a-date", NOW)).toBe(false);
  });

  it("168시간이 지나기 전까지 숨기고 지나면 다시 보인다", () => {
    const dismissedAt = new Date(NOW.getTime() - PUSH_PROMPT_SNOOZE_MS + 1);
    expect(isPushPromptSnoozed(dismissedAt.toISOString(), NOW)).toBe(true);
    const expired = new Date(NOW.getTime() - PUSH_PROMPT_SNOOZE_MS);
    expect(isPushPromptSnoozed(expired.toISOString(), NOW)).toBe(false);
  });

  it("미래 시각이면 숨기지 않는다", () => {
    const future = new Date(NOW.getTime() + 1000);
    expect(isPushPromptSnoozed(future.toISOString(), NOW)).toBe(false);
  });
});

describe("shouldShowPushPrompt", () => {
  const base: PushPromptEligibilityInput = {
    availability: "available",
    isGuest: false,
    hasServerKey: true,
    isSubscribed: false,
    isInstallPending: false,
    dismissedAt: null,
    now: NOW,
  };

  it("모든 조건이 맞으면 보인다", () => {
    expect(shouldShowPushPrompt(base)).toBe(true);
  });

  it.each([
    ["알림을 쓸 수 없는 환경", { availability: "unsupported" as const }],
    ["권한 거부", { availability: "denied" as const }],
    ["iOS 설치 전", { availability: "ios-not-installed" as const }],
    ["게스트", { isGuest: true }],
    ["서버 알림 꺼짐", { hasServerKey: false }],
    ["이미 구독", { isSubscribed: true }],
    ["홈 화면 추가 전", { isInstallPending: true }],
    ["7일 안에 닫음", { dismissedAt: NOW.toISOString() }],
  ])("%s이면 보이지 않는다", (_name, patch) => {
    expect(shouldShowPushPrompt({ ...base, ...patch })).toBe(false);
  });
});
