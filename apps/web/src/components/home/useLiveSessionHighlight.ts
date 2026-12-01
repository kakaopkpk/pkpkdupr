import { useMemo } from "react";
import type { SessionPlayerReport } from "@pkpkdupr/shared/ranking";
import type { SessionWinStreakByPlayer } from "@/components/ui/PlayerAvatar";
import type { DataVersionOptions } from "@/context/DataSyncContext";
import { useLiveSession } from "@/context/LiveSessionContext";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";
import {
  getSessionWinStreaks,
  type SessionWinStreak,
} from "@/lib/sessionWinStreak";
import { useLiveSessionTopRiser } from "./useLiveSessionTopRiser";

export interface LiveSessionHighlight {
  topRiser: SessionPlayerReport | null;
  /** 세션 참여자인 정회원 중 누적 연승 3 이상인 회원. LiveSessionHighlightCard 연승 줄에 쓴다 */
  streaks: SessionWinStreak[];
  /** 회원 id → 세션 연승. 진행 중 경기·추천 매칭 아바타 링에 쓴다 */
  streakByPlayer: SessionWinStreakByPlayer;
}

const EMPTY_STREAKS: SessionWinStreak[] = [];

/**
 * 진행 중 일반 세션의 세션 지배자와 세션 참여자의 누적 연승. 홈 진행 화면과 진행 중 세션 상세가 같이 쓴다.
 * session은 진행 중 세션(셸의 useLiveSession().liveSession)이고, 없거나 대회 세션이면(대회 진행 화면에는 지배자가 없다) 비어 있다.
 * 연승·세션 경기는 셸이 받은 값을 쓰고, dataVersionOptions는 지배자 재조회의 useDataVersion에 넘긴다
 */
export const useLiveSessionHighlight = (
  session: Pick<MatchSessionDetailInfo, "id" | "kind" | "participants"> | null,
  dataVersionOptions?: DataVersionOptions,
): LiveSessionHighlight => {
  const { matches, sessionWinStreaks } = useLiveSession();
  const regularSession = session && session.kind !== "tournament" ? session : null;
  const topRiser = useLiveSessionTopRiser(
    regularSession?.id ?? null,
    dataVersionOptions,
  );
  const participants = regularSession?.participants;
  const streaks = useMemo(
    () =>
      participants
        ? getSessionWinStreaks(participants, matches, sessionWinStreaks)
        : EMPTY_STREAKS,
    [matches, participants, sessionWinStreaks],
  );
  return useMemo(
    () => ({
      topRiser,
      streaks,
      streakByPlayer: new Map(
        streaks.map((entry) => [entry.player.id, entry.winStreak]),
      ),
    }),
    [streaks, topRiser],
  );
};
