import {
  formatParticipantCount,
  MATCH_SESSION_CAPACITY_MAX,
  MATCH_SESSION_CAPACITY_MIN,
} from "@pkpkdupr/shared/session";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

/** 정원 스테퍼에서 −를 누른 값. 하한에서 누르면 제한 없음(null)으로 돌아간다 */
export const decreaseSessionCapacity = (value: number | null): number | null =>
  value == null || value <= MATCH_SESSION_CAPACITY_MIN ? null : value - 1;

/** 정원 스테퍼에서 +를 누른 값. 제한 없음이면 하한부터, 상한이면 그대로다 */
export const increaseSessionCapacity = (value: number | null): number =>
  value == null
    ? MATCH_SESSION_CAPACITY_MIN
    : Math.min(value + 1, MATCH_SESSION_CAPACITY_MAX);

/**
 * 블루 카드 참여자 줄 라벨. 정원이 있으면 "5/8명 참여 예정", 없으면 "5명 참여 예정".
 * 진행 중 세션(isLive)은 "예정" 없이 "5/8명 참여"다
 */
export const formatSessionParticipantsLabel = (
  session: Pick<MatchSessionDetailInfo, "participants" | "capacity">,
  isLive: boolean,
) =>
  `${formatParticipantCount(session.participants.length, session.capacity)}명 참여${isLive ? "" : " 예정"}`;
