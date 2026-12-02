import { randomUUID } from "crypto";
import { authService, matchRepository } from "../appContext";

/** 평점 재계산이 읽는 경기 수 상한 */
const MAX_RECALCULATION_MATCHES = 10000;

/** 평점 재계산 입력. 평점 쓰기 잠금 안에서 불려 최신 완료 경기 목록을 읽는다 */
export const loadCompletedMatches = async () => {
  const { matches } = await matchRepository.findAll(
    0,
    MAX_RECALCULATION_MATCHES,
  );
  return matches.filter((match) => match.status === "completed");
};

/** 평점에 반영돼 있던(completed) 경기를 지운 뒤 평점을 처음부터 다시 계산한다 */
export const recalculateRatingsAfterMatchDelete = (
  matchId: string,
  sourceLogIdPrefix: string,
) =>
  authService.recalculateDuprRatings(loadCompletedMatches, {
    source: "manual_recalculation",
    sourceLogId: `${sourceLogIdPrefix}-${matchId}-${Date.now()}-${randomUUID()}`,
    perMatchLogs: true,
  });
