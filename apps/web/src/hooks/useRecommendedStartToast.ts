import { useEffect } from "react";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";
import {
  getRecommendedStartToast,
  readShownRecommendedStartKey,
  writeShownRecommendedStartKey,
} from "@/lib/recommendedStart";
import type { MatchInfo } from "@/types/match";

/**
 * 진행 중 세션에서 남이 추천 매칭을 시작하면 세션 참여자에게 토스트를 한 번 띄운다(조건은 getRecommendedStartToast).
 * 셸이 진행 중 세션을 다시 받을 때마다 판정하므로 어느 탭에서나 뜨고, 앱을 켜 둔 사람은 변경 신호로, 나중에 들어온 사람은 앱 진입 때 받는다.
 * 추천 매칭 시트를 열어 둔 사람은 시트가 남의 매칭 화면으로 바뀌므로 토스트 없이 띄운 것으로만 남긴다
 */
export const useRecommendedStartToast = ({
  playerId,
  liveSession,
  inProgressMatches,
  isSheetOpen,
}: {
  playerId: string | undefined;
  liveSession: MatchSessionDetailInfo | null;
  inProgressMatches: readonly MatchInfo[];
  /** 추천 매칭 시트가 열려 있는지 */
  isSheetOpen: boolean;
}) => {
  const { showToast } = useSystemNotice();

  useEffect(() => {
    const toast = getRecommendedStartToast({
      session: liveSession,
      playerId,
      inProgressMatches,
      now: new Date(),
      lastShownKey: readShownRecommendedStartKey(),
    });
    if (!toast) return;
    writeShownRecommendedStartKey(toast.key);
    if (isSheetOpen) return;
    showToast({ message: toast.message });
  }, [inProgressMatches, isSheetOpen, liveSession, playerId, showToast]);
};
