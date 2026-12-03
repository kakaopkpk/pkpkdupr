import { isDataKind, type DataKind } from "@pkpkdupr/shared/dataSync";

/** 신호를 받은 뒤 무효화까지의 최대 무작위 지연. 모든 기기가 같은 순간 다시 받지 않게 흩는다 */
export const REMOTE_INVALIDATE_MAX_DELAY_MS = 1_500;

/** 변경 신호 payload에서 아는 종류만 고른다. 형식이 틀리면 빈 배열 */
export const parseDataSyncKinds = (payload: unknown): DataKind[] => {
  const kinds = (payload as { kinds?: unknown } | null | undefined)?.kinds;
  return Array.isArray(kinds) ? [...new Set(kinds.filter(isDataKind))] : [];
};

export interface RemoteInvalidationBatcher {
  /** 무작위 지연 뒤 무효화를 건다. 지연 중 온 종류는 합쳐 한 번에 무효화한다 */
  schedule: (kinds: readonly DataKind[]) => void;
  /** 걸린 무효화를 기다리지 않고 지금 한다 */
  flush: () => void;
  /** 걸린 무효화를 버린다 */
  cancel: () => void;
}

export const createRemoteInvalidationBatcher = (
  invalidate: (kinds: readonly DataKind[]) => void,
  {
    maxDelayMs = REMOTE_INVALIDATE_MAX_DELAY_MS,
    random = Math.random,
  }: { maxDelayMs?: number; random?: () => number } = {},
): RemoteInvalidationBatcher => {
  const pending = new Set<DataKind>();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timeoutId === null) return;
    clearTimeout(timeoutId);
    timeoutId = null;
  };

  const flush = () => {
    clearTimer();
    if (pending.size === 0) return;
    const kinds = [...pending];
    pending.clear();
    invalidate(kinds);
  };

  return {
    schedule: (kinds) => {
      kinds.forEach((kind) => pending.add(kind));
      if (pending.size === 0 || timeoutId !== null) return;
      timeoutId = setTimeout(flush, random() * maxDelayMs);
    },
    flush,
    cancel: () => {
      clearTimer();
      pending.clear();
    },
  };
};

/**
 * 보이는 구간 하나의 채널 구독 상태(REALTIME_SUBSCRIBE_STATES 값)를 받아, 놓친 변경을 따라잡아야(CATCH_UP 무효화) 하는지 돌려준다.
 * - 다시 SUBSCRIBED가 되면(재연결) 따라잡는다
 * - 첫 SUBSCRIBED는 앱 복귀 무효화와 겹치므로 따라잡지 않는다. 단, 그 전에 CHANNEL_ERROR·TIMED_OUT이 있었으면
 *   실패한 동안의 변경을 놓쳤을 수 있으므로 따라잡는다
 */
export const createSubscribeCatchUpTracker = () => {
  let hasSubscribed = false;
  let hasFailedBeforeSubscribe = false;
  return (status: string): boolean => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      if (!hasSubscribed) hasFailedBeforeSubscribe = true;
      return false;
    }
    if (status !== "SUBSCRIBED") return false;
    const shouldCatchUp = hasSubscribed || hasFailedBeforeSubscribe;
    hasSubscribed = true;
    return shouldCatchUp;
  };
};
