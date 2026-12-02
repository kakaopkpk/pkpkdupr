import { useCallback, useEffect, useRef, useState } from "react";
import { useAppUpdate } from "@/context/AppUpdateContext";
import { useIsGuest } from "@/context/AuthContext";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import { isNetworkError } from "@/lib/errors";
import {
  isPushPromptSnoozed,
  readPushPromptDismissedAt,
  shouldShowPushPrompt,
  writePushPromptDismissedAt,
} from "@/lib/pushPrompt";
import {
  describePermissionFailure,
  enablePushOnThisDevice,
  PushEnableError,
  fetchPushPublicKey,
  getCurrentPushSubscription,
  getPushAvailability,
  requestNotificationPermission,
} from "@/lib/pushSubscription";
import { isMobileInstallTarget, isStandaloneDisplay } from "@/lib/pwaDisplay";

const TOAST_KEY = "push-enable-prompt";
const PROMPT_MESSAGE = "정기운동 알림을 켜 보세요";

/** 홈 화면 추가 안내(PwaInstallPrompt)가 먼저 떠야 하는 모바일 설치 전 상태 */
const isInstallPending = () => isMobileInstallTarget() && !isStandaloneDisplay();

/**
 * 알림이 꺼져 있는 정회원에게 앱 진입(콜드 스타트·포그라운드 복귀)마다 켜기 토스트를 띄운다.
 * 닫기 버튼으로 닫으면 7일간 숨기고, 닫지 않으면 다음 앱 진입 때 다시 뜬다.
 */
export default function PushEnablePrompt({
  isActive,
}: {
  /** 홈 탭이 보이고 그 위를 덮는 화면·메뉴가 없을 때 true */
  isActive: boolean;
}): null {
  const isGuest = useIsGuest();
  const { showToast, hideToast, showSaveFailure } = useSystemNotice();
  const [isEligible, setIsEligible] = useState(false);
  const [serverKey, setServerKey] = useState<string | null>(null);
  const { isUpdateAvailable } = useAppUpdate();
  // 진입 판정이 늦게 끝난 결과가 더 새로운 판정을 덮지 않게 한다
  const checkIdRef = useRef(0);
  // 켜기 요청이 진행되는 동안에는 재판정이 토스트를 다시 올리지 않게 한다
  const isEnablingRef = useRef(false);

  const checkEligibility = useCallback(async () => {
    if (isEnablingRef.current) return;
    checkIdRef.current += 1;
    const checkId = checkIdRef.current;
    if (isGuest) {
      setIsEligible(false);
      return;
    }
    const availability = getPushAvailability();
    // 동기 조건으로 이미 결과가 정해지면 서비스 워커 구독 조회를 건너뛴다
    if (
      availability !== "available" ||
      isInstallPending() ||
      isPushPromptSnoozed(readPushPromptDismissedAt(), new Date())
    ) {
      setIsEligible(false);
      return;
    }
    try {
      const [key, subscription] = await Promise.all([
        fetchPushPublicKey(),
        getCurrentPushSubscription(),
      ]);
      if (checkId !== checkIdRef.current) return;
      setServerKey(key);
      setIsEligible(
        shouldShowPushPrompt({
          availability,
          isGuest,
          hasServerKey: key !== null,
          isSubscribed: subscription !== null,
          isInstallPending: isInstallPending(),
          dismissedAt: readPushPromptDismissedAt(),
          now: new Date(),
        }),
      );
    } catch {
      // 판정하지 못하면 이번 진입에는 띄우지 않는다
      if (checkId === checkIdRef.current) setIsEligible(false);
    }
  }, [isGuest]);

  useEffect(() => {
    void checkEligibility();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void checkEligibility();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [checkEligibility]);

  useEffect(() => {
    // 새 버전 안내(PwaUpdatePrompt)가 뜰 수 있게 업데이트가 있으면 자리를 내준다
    if (!isActive || !isEligible || !serverKey || isUpdateAvailable) {
      hideToast(TOAST_KEY);
      return;
    }

    const key = serverKey;
    const turnOn = () => {
      // iOS는 사용자 동작 안에서만 권한을 물을 수 있어 다른 await보다 먼저 부른다
      const permissionRequest = requestNotificationPermission();
      isEnablingRef.current = true;
      checkIdRef.current += 1;
      setIsEligible(false);
      void (async () => {
        try {
          const permission = await permissionRequest;
          const failure = describePermissionFailure(permission);
          if (failure) {
            if (permission === "denied") writePushPromptDismissedAt(new Date());
            showToast({ message: failure });
            return;
          }
          await enablePushOnThisDevice(key);
        } catch (err) {
          if (isNetworkError(err)) {
            showSaveFailure({ onRetry: () => enablePushOnThisDevice(key) });
          } else {
            showToast({
              message:
                err instanceof PushEnableError
                  ? err.message
                  : "알림을 켜지 못했어요",
            });
          }
        } finally {
          isEnablingRef.current = false;
        }
      })();
    };

    showToast({
      message: PROMPT_MESSAGE,
      actionLabel: "켜기",
      onAction: turnOn,
      persistent: {
        key: TOAST_KEY,
        onDismiss: () => {
          writePushPromptDismissedAt(new Date());
          setIsEligible(false);
        },
      },
    });
    return () => hideToast(TOAST_KEY);
  }, [
    hideToast,
    isActive,
    isEligible,
    isUpdateAvailable,
    serverKey,
    showSaveFailure,
    showToast,
  ]);

  return null;
}
