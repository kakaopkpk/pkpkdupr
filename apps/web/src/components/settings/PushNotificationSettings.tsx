import React, { useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Section } from "@/components/ui/Section";
import { Switch } from "@/components/ui/Switch";
import { useIsGuest } from "@/context/AuthContext";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import { isNetworkError } from "@/lib/errors";
import { RequestError } from "@/lib/rankings";
import {
  describePermissionFailure,
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  PushEnableError,
  fetchPushPublicKey,
  getCachedPushPublicKey,
  getCurrentPushSubscription,
  getPushAvailability,
  PUSH_UNAVAILABLE_MESSAGE,
  requestNotificationPermission,
  type PushAvailability,
} from "@/lib/pushSubscription";

const LABEL = "정기운동 알림";

/**
 * 설정의 "알림" 묶음. "정기운동 알림" 스위치 하나이고, 상태는 이 기기에 푸시 구독이 있는지다.
 * 게스트이거나 서버 알림 기능이 꺼져 있으면(공개키 null) 묶음을 그리지 않는다.
 */
export default function PushNotificationSettings({
  isOpen,
}: {
  /** 설정 화면이 열려 있는지. 열 때마다 공개키·권한·구독 상태를 다시 읽는다 */
  isOpen: boolean;
}): React.ReactElement | null {
  const isGuest = useIsGuest();
  const { showSaveFailure } = useSystemNotice();
  const [publicKey, setPublicKey] = useState(getCachedPushPublicKey);
  const [availability, setAvailability] =
    useState<PushAvailability>(getPushAvailability);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 공개키는 스위치를 누르기 전에 미리 받아 둔다(클릭 핸들러에서 권한 요청보다 먼저 기다리지 않게)
  useEffect(() => {
    if (!isOpen || isGuest) return;
    let isCurrent = true;
    setError(null);
    setAvailability(getPushAvailability());
    fetchPushPublicKey()
      .then((key) => {
        if (isCurrent) setPublicKey(key);
      })
      .catch(() => {
        // 못 받으면 묶음을 그리지 않는다. 다음에 설정을 열 때 다시 받는다
      });
    getCurrentPushSubscription()
      .then((subscription) => {
        if (isCurrent) setIsSubscribed(subscription !== null);
      })
      .catch(() => {
        if (isCurrent) setIsSubscribed(false);
      });
    return () => {
      isCurrent = false;
    };
  }, [isOpen, isGuest]);

  if (isGuest || !publicKey) return null;

  const turnOn = async (serverKey: string) => {
    // iOS는 사용자 동작 안에서만 권한을 물을 수 있어 다른 await보다 먼저 부른다
    const permissionRequest = requestNotificationPermission();
    setError(null);
    try {
      const permission = await permissionRequest;
      const failure = describePermissionFailure(permission);
      if (failure) {
        setAvailability(getPushAvailability());
        setError(failure);
        return;
      }
      setIsBusy(true);
      await enablePushOnThisDevice(serverKey);
      setIsSubscribed(true);
    } catch (err) {
      if (isNetworkError(err)) {
        // 다시 시도는 권한을 다시 묻지 않는다(이미 허용됨)
        showSaveFailure({
          onRetry: async () => {
            await enablePushOnThisDevice(serverKey);
            setIsSubscribed(true);
          },
        });
      } else {
        // 서버 4xx·5xx는 서버 문구, 브라우저 구독 실패(DOMException 등)는 기술 문구 대신 기본 문구
        setError(
          err instanceof RequestError || err instanceof PushEnableError
            ? err.message
            : "알림을 켜지 못했어요",
        );
      }
    } finally {
      setIsBusy(false);
    }
  };

  const turnOff = async () => {
    setError(null);
    setIsBusy(true);
    try {
      await disablePushOnThisDevice();
    } catch (err) {
      console.warn("[PUSH] 알림 끄기 실패", err);
    } finally {
      setIsSubscribed(false);
      setIsBusy(false);
    }
  };

  const unavailableMessage =
    availability === "available" ? null : PUSH_UNAVAILABLE_MESSAGE[availability];
  // 권한을 거부했어도 이미 켜 둔 구독은 끌 수 있게 둔다
  const isDisabled = isBusy || (unavailableMessage !== null && !isSubscribed);

  return (
    <Section title="알림">
      <Card>
        <div className="flex min-h-[52px] items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-pk-15 font-medium text-pk-ink">
            {LABEL}
          </span>
          <Switch
            checked={isSubscribed}
            disabled={isDisabled}
            ariaLabel={LABEL}
            onChange={(next) => void (next ? turnOn(publicKey) : turnOff())}
          />
        </div>
        {unavailableMessage || error ? (
          <p
            role={error ? "alert" : undefined}
            className={
              error
                ? "pb-3 text-pk-13 font-bold text-pk-down"
                : "pb-3 text-pk-13 text-pk-muted"
            }
          >
            {error ?? unavailableMessage}
          </p>
        ) : null}
      </Card>
    </Section>
  );
}
