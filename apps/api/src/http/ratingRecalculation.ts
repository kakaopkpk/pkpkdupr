import { randomUUID } from "crypto";
import type { Match } from "@pkpkdupr/shared/match";
import { isTournamentRatingMatch } from "../services/RatingContract";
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

/** 평점에 반영되는 완료 경기인지(전체 재계산이 다시 계산하는 경기) */
export const isRatedCompletedMatch = (match: Match) =>
  match.status === "completed" && !match.ratingExcluded;

/**
 * 관리자가 세션 연결을 바꾼 경기 중 평점 반영 완료 경기의 대회 경기 여부가 바뀌었는지.
 * 대회 세션 경기는 K-factor가 고정이라 이때만 평점을 다시 계산하면 된다
 */
export const hasRatedTournamentFlip = (before: Match[], after: Match[]) => {
  const beforeById = new Map(before.map((match) => [match.id, match]));
  return after.some((match) => {
    const previous = beforeById.get(match.id);
    return (
      isRatedCompletedMatch(match) &&
      (previous == null ||
        isTournamentRatingMatch(previous) !== isTournamentRatingMatch(match))
    );
  });
};

/** 평점 계산 입력이 바뀐 뒤(경기 삭제, 대회 세션 여부 변경 등) 평점을 처음부터 다시 계산한다 */
export const recalculateRatingsAfterChange = (
  targetId: string,
  sourceLogIdPrefix: string,
) =>
  authService.recalculateDuprRatings(loadCompletedMatches, {
    source: "manual_recalculation",
    sourceLogId: `${sourceLogIdPrefix}-${targetId}-${Date.now()}-${randomUUID()}`,
    perMatchLogs: true,
  });
