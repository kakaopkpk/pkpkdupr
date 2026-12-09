import React from "react";
import type { SessionPlayerReport } from "@pkpkdupr/shared/ranking";
import type { TournamentPlacement } from "@pkpkdupr/shared/tournament";
import { SessionBlueCard } from "@/components/session/SessionBlueCard";
import { formatSessionTimePlace } from "@/components/session/sessionTimeLabel";
import { RankBadge } from "@/components/ui/RankBadge";
import { cx } from "@/components/ui/cx";
import { formatRatingDelta } from "@/lib/format";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";
import { getDeepDeltaClassName, getRatingRiseRanking } from "@/lib/tournament";
import {
  DeepRankRow,
  DeepRatingDelta,
  RatingRiseMineRow,
  dividerClassName,
} from "./TournamentRatingRiseSection";

const MAX_UNIT_AVATARS = 4;
/** 이 인원까지는 이름을 모두 나열하고, 넘으면 "대표 외 N명" */
const MAX_LISTED_UNIT_NAMES = 2;

/** 참가 단위 이름: 1명 아이디, 2명 "a · b", 3명 이상 "대표 외 N명"(대표는 첫 사람) */
export const formatPlacementUnitName = (
  players: TournamentPlacement["players"],
) => {
  if (players.length <= MAX_LISTED_UNIT_NAMES) {
    return players.map((player) => player.username).join(" · ");
  }
  return `${players[0].username} 외 ${players.length - 1}명`;
};

const formatRecord = (record: { wins: number; losses: number }) =>
  `${record.wins}승 ${record.losses}패`;

/**
 * 순위 한 줄. 인원과 상관없이 줄 높이가 같다.
 * 오른쪽은 관리자 입력 방식이면 승패, 평점 상승 방식이면 상승폭(ratingDelta, 없으면 비움)이다
 */
const PlacementRow: React.FC<{
  placement: TournamentPlacement;
  ratingDelta?: number;
  isRatingRise: boolean;
  isMine: boolean;
}> = ({ placement, ratingDelta, isRatingRise, isMine }) => {
  let trailing: React.ReactNode = null;
  if (isRatingRise) {
    if (ratingDelta !== undefined) trailing = <DeepRatingDelta delta={ratingDelta} />;
  } else if (placement.record) {
    trailing = (
      <span className="shrink-0 text-pk-13 font-bold text-white/85 tabular-nums">
        {formatRecord(placement.record)}
      </span>
    );
  }
  return (
    <DeepRankRow
      rank={<RankBadge rank={placement.place} />}
      players={placement.players.slice(0, MAX_UNIT_AVATARS)}
      name={formatPlacementUnitName(placement.players)}
      trailing={trailing}
      isMine={isMine}
    />
  );
};

/** 내 기록 줄: "내 기록  3승 1패  +0.084". 세션 후 평점이 없으면 승패만 */
const MineRow: React.FC<{ mine: SessionPlayerReport }> = ({ mine }) => (
  <div className="flex items-center gap-2.5 text-pk-15 tabular-nums">
    <span className="font-bold text-white/70">내 기록</span>
    <span className="font-extrabold">{formatRecord(mine)}</span>
    {mine.ratingAfter !== null ? (
      <span
        className={cx(
          "font-extrabold",
          getDeepDeltaClassName(mine.ratingDelta),
        )}
      >
        {formatRatingDelta(mine.ratingDelta)}
      </span>
    ) : null}
  </div>
);

/**
 * 끝난 대회 순위 카드. 대회 카드 틀에 D-day 자리 "종료"이고,
 * 참여 줄 아래 구분선 → 1~3위 줄 → 구분선 → 내 줄이다.
 * - 관리자 입력 방식: 순위 줄 오른쪽은 승패, 내 줄은 "내 기록" 줄(안 뛰었으면 mine null로 뺀다).
 * - 평점 상승 방식: 순위 줄 오른쪽은 상승폭이고, 내 줄은 ratingRiseRanking의 내 순위·변화다.
 *   내가 1~3위 줄에 있으면 내 줄 대신 그 줄에 띠를 두르고, 순위에 없으면 내 줄도 띠도 없다.
 * 순위가 없으면 순위 줄을 그 위 구분선과 함께 뺀다. 카드 전체가 하나의 누름 영역(onPress)이다
 */
export const TournamentRankCard: React.FC<{
  /** 끝난 대회 세션. placements·participants·ratingRiseRanking을 쓴다 */
  session: MatchSessionDetailInfo;
  /** 이 세션 내 기록(세션 리포트 players의 내 줄과 같음). 안 뛰었거나 내 줄을 두지 않는 곳(세션 상세)은 null */
  mine: SessionPlayerReport | null;
  /** 카드를 누르면. 세션 상세 열기 */
  onPress?: () => void;
  /** 참여 줄을 누르면(세션 상세). 생략하면 참여 줄은 누를 수 없다 */
  onOpenParticipants?: () => void;
}> = ({ session, mine, onPress, onOpenParticipants }) => {
  const placements = [...(session.placements ?? [])].sort(
    (a, b) => a.place - b.place,
  );
  const ratingRiseRanking = getRatingRiseRanking(session);
  const isRatingRise = ratingRiseRanking !== null;
  const mineId = mine?.player.id;
  const mineRiseEntry =
    isRatingRise && mineId
      ? ratingRiseRanking.find((entry) => entry.player.id === mineId)
      : undefined;
  const isMineInPlacements = mineRiseEntry
    ? placements.some((placement) =>
        placement.players.some((player) => player.id === mineRiseEntry.player.id),
      )
    : false;

  // 평점 상승 방식 순위 줄의 상승폭: 1명 단위이고 순위에 있을 때만
  const getPlacementDelta = (placement: TournamentPlacement) => {
    if (!ratingRiseRanking || placement.players.length !== 1) return undefined;
    const playerId = placement.players[0].id;
    return ratingRiseRanking.find((entry) => entry.player.id === playerId)
      ?.ratingDelta;
  };

  return (
    <SessionBlueCard
      session={session}
      dDayLabel="종료"
      meta={formatSessionTimePlace(session)}
      participantsLabel={`${session.participants.length}명 참여`}
      onPress={onPress}
      onOpenParticipants={onOpenParticipants}
    >
      {placements.length > 0 ? (
        <ol
          aria-label="최종 순위"
          className={cx(dividerClassName, "flex flex-col gap-1.5 pt-4")}
        >
          {placements.map((placement) => (
            <PlacementRow
              key={placement.place}
              placement={placement}
              ratingDelta={getPlacementDelta(placement)}
              isRatingRise={isRatingRise}
              isMine={
                isMineInPlacements &&
                placement.players.some((player) => player.id === mineId)
              }
            />
          ))}
        </ol>
      ) : null}
      {isRatingRise ? (
        mineRiseEntry && !isMineInPlacements ? (
          <RatingRiseMineRow entry={mineRiseEntry} />
        ) : null
      ) : mine ? (
        <div className={cx(dividerClassName, "pt-4")}>
          <MineRow mine={mine} />
        </div>
      ) : null}
    </SessionBlueCard>
  );
};
