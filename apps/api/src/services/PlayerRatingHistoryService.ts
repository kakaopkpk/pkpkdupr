import {
  getMatchTopLevelType,
  type Match,
} from "@pkpkdupr/shared/match";
import {
  roundDuprRating,
  type PlayerDuprCategory,
  type PlayerRatingChangeLog,
  type PlayerRatingHistory,
  type PublicPlayerDupr,
} from "@pkpkdupr/shared/player";

type MatchWithRatingChanges = Match & {
  ratingChanges?: PlayerRatingChangeLog[];
};

const categories: PlayerDuprCategory[] = ["singles", "doubles"];

const createEmptyHistory = (): PlayerRatingHistory => ({
  singles: [],
  doubles: [],
});

const isValidDate = (value: Date) => Number.isFinite(value.getTime());

/**
 * 경기별 평점 변경 로그로 프로필 차트 이력을 만든다.
 * 마지막 경기 점이 현재 평점과 다르면 현재 평점 점을 하나 더 붙여 차트가 현재 평점으로 끝나게 한다.
 */
export const buildPlayerRatingHistory = (
  matches: MatchWithRatingChanges[],
  playerId: string,
  currentRating: PublicPlayerDupr | null | undefined,
  now: Date = new Date(),
): PlayerRatingHistory => {
  const history = createEmptyHistory();

  for (const match of matches) {
    if (match.status !== "completed") continue;

    const change = match.ratingChanges?.find(
      (candidate) => candidate.playerId === playerId,
    );
    if (!change || !isValidDate(change.createdAt)) continue;

    const category = getMatchTopLevelType(match.type);
    const rating = change.nextRating[category];
    if (!Number.isFinite(rating)) continue;

    history[category].push({
      rating,
      createdAt: new Date(change.createdAt),
      source: "match",
    });
  }

  for (const category of categories) {
    history[category].sort(
      (left, right) => left.createdAt.getTime() - right.createdAt.getTime(),
    );

    const targetRating = currentRating?.[category];
    if (typeof targetRating !== "number" || !Number.isFinite(targetRating)) {
      // 프로필이 NR로 표시되는 종목에는 현재값과 불일치하는 과거 선을
      // 노출하지 않는다.
      history[category] = [];
      continue;
    }

    const latestPoint = history[category].at(-1);
    if (
      !latestPoint ||
      roundDuprRating(latestPoint.rating) !== roundDuprRating(targetRating)
    ) {
      history[category].push({
        rating: targetRating,
        createdAt: new Date(
          Math.max(now.getTime(), latestPoint?.createdAt.getTime() ?? 0),
        ),
        source: "current",
      });
    }
  }

  return history;
};
