import { useEffect, useRef } from "react";
import { useInvalidateData } from "@/context/DataSyncContext";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import { isNetworkError } from "@/lib/errors";
import {
  addMatchSessionParticipant,
  isSessionParticipant,
  type MatchSessionDetailInfo,
  removeMatchSessionParticipant,
} from "@/lib/matchSessions";
import { getErrorMessage } from "./saveError";
import {
  getJoinOnOpenErrorMessage,
  LEAVE_FAILED_MESSAGE,
  SESSION_ALREADY_JOINED_MESSAGE,
  SESSION_JOINED_MESSAGE,
  SESSION_LEFT_MESSAGE,
} from "./sessionJoinOnOpen";

/**
 * 카카오톡 초대 카드의 "참여하기"(세션 링크 `?join=1`)로 연 세션 상세에서 한 번만 본인을 참여시킨다. 확인 시트는 없다.
 * - 끝난 세션이면 참여하지 않는다.
 * - 이미 참여 중이면 요청 없이 "이미 참여 중이에요".
 * - 참여되면 "참여했어요" + [취소](바로 빠지기).
 * - 네트워크 오류는 저장 실패 토스트(다시 시도), 서버 오류는 `getJoinOnOpenErrorMessage` 토스트.
 * 화면이 처음 세션을 받은 뒤(`session`이 생긴 뒤)에 판단한다
 */
export const useSessionJoinOnOpen = ({
  enabled,
  session,
  isEnded,
  playerId,
}: {
  enabled: boolean;
  /** 화면이 받은 세션. 받기 전이면 null */
  session: MatchSessionDetailInfo | null;
  isEnded: boolean;
  playerId: string | undefined;
}) => {
  const { showToast, showSaveFailure } = useSystemNotice();
  const invalidateData = useInvalidateData();
  const handledRef = useRef(false);

  useEffect(() => {
    if (!enabled || handledRef.current || !session || !playerId) return;
    handledRef.current = true;
    if (isEnded) return;
    if (isSessionParticipant(session, playerId)) {
      showToast({ message: SESSION_ALREADY_JOINED_MESSAGE });
      return;
    }

    const sessionId = session.id;

    /** 네트워크 오류면 저장 실패 토스트로 다시 시도하게 하고, 다시 시도도 네트워크로 실패하면 던져 토스트를 남긴다 */
    const run = async (
      action: () => Promise<void>,
      onError: (err: unknown) => void,
      isRetry = false,
    ): Promise<void> => {
      try {
        await action();
      } catch (err) {
        if (isNetworkError(err)) {
          if (isRetry) throw err;
          showSaveFailure({ onRetry: () => run(action, onError, true) });
          return;
        }
        onError(err);
      }
    };

    const leave = () =>
      run(
        async () => {
          await removeMatchSessionParticipant(sessionId, playerId);
          invalidateData(["sessions"]);
          showToast({ message: SESSION_LEFT_MESSAGE });
        },
        (err) =>
          showToast({ message: getErrorMessage(err, LEAVE_FAILED_MESSAGE) }),
      );

    void run(
      async () => {
        await addMatchSessionParticipant(sessionId, playerId);
        invalidateData(["sessions"]);
        showToast({
          message: SESSION_JOINED_MESSAGE,
          actionLabel: "취소",
          onAction: () => void leave(),
        });
      },
      (err) => {
        const message = getJoinOnOpenErrorMessage(err);
        if (message) showToast({ message });
      },
    );
  }, [
    enabled,
    invalidateData,
    isEnded,
    playerId,
    session,
    showSaveFailure,
    showToast,
  ]);
};
