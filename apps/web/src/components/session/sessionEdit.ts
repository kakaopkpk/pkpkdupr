import type { UpdateMatchSessionRequest } from "@pkpkdupr/shared/session";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

export interface SessionFormValues {
  name: string;
  location: string;
  dateKey: string;
  /** 시각을 고르지 않았으면(시각 없는 옛 세션) null */
  timeRange: { startTime: string; endTime: string } | null;
  capacity: number | null;
}

/**
 * 세션 수정 시트 값에서 바뀐 항목만 골라 PATCH 요청을 만든다. 시작·종료 시각은 서버가 함께 받으므로 둘 중 하나만 바뀌어도 함께 보낸다.
 * 자정을 넘겨 진행 중인 세션처럼 날짜·시각을 그대로 다시 보내면 거절되는 경우를 피하려고 바뀐 것만 보낸다
 */
export const buildSessionUpdateRequest = (
  session: Pick<
    MatchSessionDetailInfo,
    "name" | "location" | "dateKey" | "startTime" | "endTime" | "capacity"
  >,
  values: SessionFormValues,
): UpdateMatchSessionRequest => {
  const { timeRange } = values;
  return {
    ...(values.name !== session.name ? { name: values.name } : {}),
    ...(values.location !== session.location
      ? { location: values.location }
      : {}),
    ...(values.dateKey !== session.dateKey ? { dateKey: values.dateKey } : {}),
    ...(timeRange &&
    (timeRange.startTime !== session.startTime ||
      timeRange.endTime !== session.endTime)
      ? timeRange
      : {}),
    ...(values.capacity !== session.capacity
      ? { capacity: values.capacity }
      : {}),
  };
};
