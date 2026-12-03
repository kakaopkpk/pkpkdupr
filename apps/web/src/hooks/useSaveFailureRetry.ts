import { useEffect, useState } from "react";
import {
  type SaveFailureNoticeOptions,
  useSystemNotice,
} from "@/context/SystemNoticeContext";
import { isNetworkError } from "@/lib/errors";

export type SaveAttemptResult<R> = { saved: true; result: R } | { saved: false };

export interface SaveFailureRetry<A extends unknown[], R> {
  /** 저장 함수를 바꾼다. 다음 저장과 이미 떠 있는 토스트의 다시 시도가 이 함수를 부른다 */
  setSave: (save: (...args: A) => Promise<R>) => void;
  /**
   * 지금 저장 함수로 저장한다. 성공하면 이 묶음이 띄운 실패 토스트를 닫는다.
   * 네트워크 오류면 실패 토스트를 띄우고 `{ saved: false }`, 그 밖의 오류는 그대로 던진다.
   */
  run: (...args: A) => Promise<SaveAttemptResult<R>>;
}

/** 실패 토스트 닫기 함수를 담는 자리. 여러 묶음이 같은 자리를 쓰면 한쪽 성공이 다른 쪽 토스트도 닫는다 */
export interface SaveFailureNoticeSlot {
  dismiss: (() => void) | null;
}

/**
 * 저장 실패 토스트 하나를 쓰는 저장 흐름. React 밖에서도 쓸 수 있게 훅과 나눴다.
 * - 다시 시도는 실패 당시 저장 함수가 아니라 가장 최근 저장 함수를 가장 최근 run 인자로 부른다.
 * - run이나 다시 시도로 저장이 성공하면, 이 묶음(같은 slot)이 띄운 실패 토스트가 남아 있으면 닫는다.
 *   다른 경로로 이미 저장했는데 남은 토스트로 옛 입력을 다시 보내지 않게 하려는 것이다.
 */
export const createSaveFailureRetry = <A extends unknown[], R>(
  showSaveFailure: (options: SaveFailureNoticeOptions) => () => void,
  initialSave: (...args: A) => Promise<R>,
  slot: SaveFailureNoticeSlot = { dismiss: null },
): SaveFailureRetry<A, R> => {
  let save = initialSave;
  let lastArgs: A | null = null;

  const closeNotice = () => {
    slot.dismiss?.();
    slot.dismiss = null;
  };

  return {
    setSave: (next) => {
      save = next;
    },
    run: async (...args) => {
      lastArgs = args;
      try {
        const result = await save(...args);
        closeNotice();
        return { saved: true, result };
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        slot.dismiss = showSaveFailure({
          onRetry: async () => {
            await save(...(lastArgs ?? args));
            closeNotice();
          },
        });
        return { saved: false };
      }
    },
  };
};

/** 같은 sharedKey를 쓰는 훅들이 함께 쓰는 닫기 자리(앱 전체에 저장 실패 토스트는 하나다) */
const sharedNoticeSlots = new Map<string, SaveFailureNoticeSlot>();

const getSharedNoticeSlot = (key: string) => {
  let slot = sharedNoticeSlots.get(key);
  if (!slot) {
    slot = { dismiss: null };
    sharedNoticeSlots.set(key, slot);
  }
  return slot;
};

/**
 * 저장 실패 토스트("다시 시도")를 쓰는 화면의 저장 훅. save는 렌더마다 넘기며,
 * 인자 없이 쓰면 다시 시도가 그 시점 입력(마지막 렌더의 상태)으로 저장한다.
 * 규칙은 `createSaveFailureRetry`와 같다.
 * 같은 저장을 여러 화면이 동시에 마운트해 쓰면(keep-alive 탭) sharedKey를 같게 주어,
 * 한 화면의 성공이 다른 화면이 띄운 실패 토스트도 닫게 한다.
 */
export const useSaveFailureRetry = <A extends unknown[], R>(
  save: (...args: A) => Promise<R>,
  sharedKey?: string,
): SaveFailureRetry<A, R>["run"] => {
  const { showSaveFailure } = useSystemNotice();
  const [retry] = useState(() =>
    createSaveFailureRetry(
      showSaveFailure,
      save,
      sharedKey ? getSharedNoticeSlot(sharedKey) : undefined,
    ),
  );
  useEffect(() => {
    retry.setSave(save);
  }, [retry, save]);
  return retry.run;
};
