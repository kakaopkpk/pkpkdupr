import type { MatchRatingLockReason } from "@pkpkdupr/shared/match";

const RATING_LOCK_REASON_LABELS: Record<MatchRatingLockReason, string> = {
  regular_evening: "정기 세션 8시 이후",
  tournament: "대회",
  guest: "게스트 포함",
};

/** 추천 매칭에서 체크된 대기자 중 게스트가 있을 때 이유 자리 문구. 게스트 코트만 서버가 미반영으로 만든다 */
export const RECOMMENDED_GUEST_COURT_NOTE = "게스트 코트는 제외";

export interface RatedSelection {
  /** 보이는 값이자 요청 rated. 고정이면 고정값, 아니면 회원 선택 값 */
  rated: boolean;
  isLocked: boolean;
  /** 고정 이유 글자. 고정이 아니면 null */
  lockLabel: string | null;
}

/**
 * 평점 반영 스위치의 보이는 값. 회원 선택(choice)은 따로 두므로 고정이 풀리면 마지막 선택으로 돌아간다.
 * guest는 꺼짐 고정, tournament·regular_evening은 켬 고정이다(getMatchRatingLockReason)
 */
export const resolveRatedSelection = (
  choice: boolean,
  lockReason: MatchRatingLockReason | null,
): RatedSelection =>
  lockReason
    ? {
        rated: lockReason !== "guest",
        isLocked: true,
        lockLabel: RATING_LOCK_REASON_LABELS[lockReason],
      }
    : { rated: choice, isLocked: false, lockLabel: null };
