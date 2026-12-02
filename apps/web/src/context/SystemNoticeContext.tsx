import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cx } from "@/components/ui/cx";
import SystemToast from "@/components/SystemToast";
import ToastCloseButton from "@/components/ToastCloseButton";
import { PkButton, buttonPressClassName } from "@/components/ui/Button";
import { usePresence } from "@/hooks/usePresence";

const SAVE_FAILURE_IDLE_DISMISS_MS = 10_000;
const TOAST_DEFAULT_DURATION_MS = 5_000;

export interface SaveFailureNoticeOptions {
  /**
   * "다시 시도"를 누르면 실행. 정상 종료(resolve)하면 토스트가 닫힌다.
   * 실패는 throw(reject)로 알려야 하며, 그러면 토스트가 남아 다시 시도할 수 있다.
   */
  onRetry: () => void | Promise<void>;
}

export interface ToastOptions {
  message: string;
  /** 동작 버튼 라벨(알약은 파란 글자, persistent는 카드의 PkButton). 누르면 토스트를 닫고 onAction을 부른다 */
  actionLabel?: string;
  onAction?: () => void;
  /** 기본 5000. persistent면 쓰지 않는다 */
  durationMs?: number;
  /**
   * 자동으로 사라지지 않고 닫기 버튼이 붙는 카드 토스트. hideToast(key)나 닫기·동작 버튼으로만 사라진다.
   * 저장 실패·일반 토스트가 뜨면 그동안 가려졌다가 그것이 사라지면 다시 보인다. 한 번에 하나만 둔다
   */
  persistent?: { key: string; onDismiss?: () => void };
}

export interface SystemNoticeContextValue {
  /**
   * 저장 실패 알림. 네트워크 오류(fetch 자체 실패·오프라인)에만 쓴다.
   * 서버가 돌려준 4xx·5xx 오류는 각 화면이 인라인으로 보인다.
   */
  showSaveFailure: (options: SaveFailureNoticeOptions) => void;
  /** 하단 바 위 알약 토스트. 새로 띄우면 이전 토스트를 바꾼다. 저장 실패 알림이 떠 있는 동안은 가려진다 */
  showToast: (options: ToastOptions) => void;
  /** key가 같은 persistent 토스트를 걷는다(닫기 콜백은 부르지 않는다) */
  hideToast: (key: string) => void;
}

type ShownToast = ToastOptions & { id: number };

/** 하단에 보일 알림. 저장 실패가 일반 토스트보다 먼저다 */
type NoticeItem = { kind: "save-failure" } | { kind: "toast"; toast: ShownToast };

const SAVE_FAILURE_NOTICE: NoticeItem = { kind: "save-failure" };

const getNoticeKey = (item: NoticeItem) =>
  item.kind === "save-failure" ? "save-failure" : `toast-${item.toast.id}`;

const SystemNoticeContext = createContext<SystemNoticeContextValue | null>(
  null,
);

/** 하단 토스트 우선순위(저장 실패·일반 토스트 > 업데이트 > 홈 화면 추가) 판단용 */
const SystemNoticeVisibleContext = createContext(false);

/** 일반 알약 토스트의 동작 글자 */
const PillToastAction: React.FC<{
  shown: ShownToast;
  onAction: (shown: ShownToast) => void;
}> = ({ shown, onAction }) =>
  shown.actionLabel ? (
    <button
      type="button"
      onClick={() => onAction(shown)}
      className={cx(
        "h-11 shrink-0 rounded-full px-3 text-pk-15 font-extrabold text-pk-primary",
        buttonPressClassName,
      )}
    >
      {shown.actionLabel}
    </button>
  ) : null;

export const SystemNoticeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [saveFailure, setSaveFailure] =
    useState<SaveFailureNoticeOptions | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  // 실패가 다시 오거나 재시도가 끝날 때마다 바뀌어 10초 무동작 타이머를 다시 건다
  const [idleTimerKey, setIdleTimerKey] = useState(0);
  // 재시도 중 새 실패가 와서 교체됐으면 이전 재시도 결과로 닫지 않는다
  const saveFailureRef = useRef<SaveFailureNoticeOptions | null>(null);
  // id는 같은 내용을 다시 띄워도 표시 시간을 새로 세기 위해 쓴다
  const [toast, setToast] = useState<ShownToast | null>(null);
  const toastIdRef = useRef(0);
  // persistent 토스트는 저장 실패·일반 토스트에 가려질 뿐 따로 남는다
  const [persistentToast, setPersistentToast] = useState<ShownToast | null>(
    null,
  );

  const showSaveFailure = useCallback((options: SaveFailureNoticeOptions) => {
    saveFailureRef.current = options;
    setSaveFailure(options);
    setIdleTimerKey((key) => key + 1);
  }, []);

  const showToast = useCallback((options: ToastOptions) => {
    toastIdRef.current += 1;
    const shown = { ...options, id: toastIdRef.current };
    if (options.persistent) {
      setPersistentToast((current) =>
        current?.persistent?.key === options.persistent?.key
          ? current
          : shown,
      );
    } else {
      setToast(shown);
    }
  }, []);

  const hideToast = useCallback((key: string) => {
    setPersistentToast((current) =>
      current?.persistent?.key === key ? null : current,
    );
  }, []);

  useEffect(() => {
    if (!toast) return;
    const toastId = toast.id;
    const timeoutId = window.setTimeout(
      () =>
        setToast((current) => (current?.id === toastId ? null : current)),
      toast.durationMs ?? TOAST_DEFAULT_DURATION_MS,
    );
    return () => window.clearTimeout(timeoutId);
  }, [toast]);

  const closePersistentToast = (shown: ShownToast) =>
    setPersistentToast((current) => (current?.id === shown.id ? null : current));

  const handleToastAction = (shown: ShownToast) => {
    setToast(null);
    closePersistentToast(shown);
    shown.onAction?.();
  };

  const handlePersistentDismiss = (shown: ShownToast) => {
    closePersistentToast(shown);
    shown.persistent?.onDismiss?.();
  };

  useEffect(() => {
    if (!saveFailure || isRetrying) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      saveFailureRef.current = null;
      setSaveFailure(null);
    }, SAVE_FAILURE_IDLE_DISMISS_MS);

    return () => window.clearTimeout(timeoutId);
  }, [idleTimerKey, isRetrying, saveFailure]);

  const handleRetry = async () => {
    const current = saveFailureRef.current;
    if (!current || isRetrying) {
      return;
    }

    setIsRetrying(true);
    try {
      await current.onRetry();
      if (saveFailureRef.current === current) {
        saveFailureRef.current = null;
        setSaveFailure(null);
      }
    } catch (err) {
      console.error("Failed to retry save", err);
    } finally {
      setIsRetrying(false);
      setIdleTimerKey((key) => key + 1);
    }
  };

  const shownToast = toast ?? persistentToast;
  const toastNotice = useMemo<NoticeItem | null>(
    () => (shownToast ? { kind: "toast", toast: shownToast } : null),
    [shownToast],
  );
  // 다른 알림으로 바뀌면(저장 실패 ↔ 일반, 일반 토스트 id 변경) 이전 것은 퇴장 없이 바로 바뀐다
  const activeNotice = saveFailure ? SAVE_FAILURE_NOTICE : toastNotice;
  const notice = usePresence<NoticeItem>(activeNotice, {
    key: activeNotice ? getNoticeKey(activeNotice) : undefined,
  });

  const noticeToast = notice?.item.kind === "toast" ? notice.item.toast : null;

  const value = useMemo<SystemNoticeContextValue>(
    () => ({ showSaveFailure, showToast, hideToast }),
    [showSaveFailure, showToast, hideToast],
  );

  return (
    <SystemNoticeContext.Provider value={value}>
      {/* 퇴장 중에도 true로 두어 다른 하단 토스트가 겹쳐 뜨지 않게 한다 */}
      <SystemNoticeVisibleContext.Provider value={notice !== null}>
        {children}
        {notice?.item.kind === "save-failure" ? (
          // 열린 바텀시트·드로어(layer 50~80)보다 위
          <SystemToast
            key={notice.key}
            className="z-[1000]"
            isExiting={notice.isExiting}
            actions={
              <PkButton
                size="md"
                variant="soft"
                disabled={isRetrying}
                onClick={() => void handleRetry()}
              >
                다시 시도
              </PkButton>
            }
          >
            저장하지 못했어요
          </SystemToast>
        ) : notice?.item.kind === "toast" ? (
          noticeToast?.persistent ? (
            // 닫을 때까지 남는 안내는 설치 안내와 같은 카드 모양
            <SystemToast
              key={notice.key}
              className="z-[1000]"
              isExiting={notice.isExiting}
              actions={
                <>
                  {notice.item.toast.actionLabel ? (
                    <PkButton
                      size="md"
                      onClick={() => handleToastAction(noticeToast)}
                    >
                      {notice.item.toast.actionLabel}
                    </PkButton>
                  ) : null}
                  <ToastCloseButton
                    onClick={() => handlePersistentDismiss(noticeToast)}
                  />
                </>
              }
            >
              {notice.item.toast.message}
            </SystemToast>
          ) : (
            <SystemToast
              key={notice.key}
              variant="pill"
              className="z-[1000]"
              isExiting={notice.isExiting}
              actions={
                <PillToastAction
                  shown={notice.item.toast}
                  onAction={handleToastAction}
                />
              }
            >
              {notice.item.toast.message}
            </SystemToast>
          )
        ) : null}
      </SystemNoticeVisibleContext.Provider>
    </SystemNoticeContext.Provider>
  );
};

export const useSystemNotice = (): SystemNoticeContextValue => {
  const context = useContext(SystemNoticeContext);
  if (!context) {
    throw new Error("useSystemNotice must be used within SystemNoticeProvider");
  }
  return context;
};

/** 저장 실패 알림이나 일반 토스트가 떠 있으면(퇴장 중 포함) true. 다른 하단 토스트는 그동안 퇴장 없이 바로 숨는다 */
export const useIsSystemNoticeVisible = () =>
  useContext(SystemNoticeVisibleContext);
