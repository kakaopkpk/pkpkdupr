import type { PushAvailability } from "@/lib/pushSubscription";

/** 알림 켜기 안내를 닫은 시각(ISO)을 기억하는 localStorage 키 */
const PUSH_PROMPT_DISMISSED_AT_STORAGE_KEY = "pkpkdupr:push-prompt-dismissed-at";

/** 닫은 뒤 안내를 다시 띄우지 않는 시간(7일) */
export const PUSH_PROMPT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

export const readPushPromptDismissedAt = (): string | null => {
  try {
    return localStorage.getItem(PUSH_PROMPT_DISMISSED_AT_STORAGE_KEY);
  } catch {
    return null;
  }
};

export const writePushPromptDismissedAt = (now: Date) => {
  try {
    localStorage.setItem(
      PUSH_PROMPT_DISMISSED_AT_STORAGE_KEY,
      now.toISOString(),
    );
  } catch {
    // 저장소를 쓸 수 없으면 다음 앱 진입 때 다시 뜬다
  }
};

/** 닫은 지 7일(168시간)이 지나지 않았으면 true. 값이 없거나 읽을 수 없거나 미래 시각이면 닫지 않은 것으로 본다 */
export const isPushPromptSnoozed = (
  dismissedAt: string | null,
  now: Date,
): boolean => {
  if (!dismissedAt) return false;
  const dismissedMs = Date.parse(dismissedAt);
  if (Number.isNaN(dismissedMs)) return false;
  const elapsedMs = now.getTime() - dismissedMs;
  return elapsedMs >= 0 && elapsedMs < PUSH_PROMPT_SNOOZE_MS;
};

export interface PushPromptEligibilityInput {
  availability: PushAvailability;
  isGuest: boolean;
  /** 서버 알림 기능이 켜져 있는지(공개키가 있는지) */
  hasServerKey: boolean;
  /** 이 기기에 푸시 구독이 있는지 */
  isSubscribed: boolean;
  /** 홈 화면 추가 안내가 먼저 떠야 하는 상태(모바일에서 아직 설치 전) */
  isInstallPending: boolean;
  dismissedAt: string | null;
  now: Date;
}

/** 앱 진입 때 알림 켜기 안내를 띄울지 */
export const shouldShowPushPrompt = ({
  availability,
  isGuest,
  hasServerKey,
  isSubscribed,
  isInstallPending,
  dismissedAt,
  now,
}: PushPromptEligibilityInput): boolean =>
  availability === "available" &&
  !isGuest &&
  hasServerKey &&
  !isSubscribed &&
  !isInstallPending &&
  !isPushPromptSnoozed(dismissedAt, now);
