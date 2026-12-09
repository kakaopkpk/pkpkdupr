import React from "react";
import type { TournamentRatingRiseEntry } from "@pkpkdupr/shared/tournament";
import { TeamAvatars } from "@/components/ui/PlayerAvatar";
import { RankBadge } from "@/components/ui/RankBadge";
import { cx } from "@/components/ui/cx";
import { formatRatingDelta } from "@/lib/format";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

const MAX_LIVE_RANKS = 3;
export const RANK_ROW_AVATAR_SIZE = 24;
export const DEEP_RING_COLOR = "var(--color-pk-deep)";

/** 카드 안 구분선(흰색 14%) */
export const dividerClassName = "border-t border-white/[0.14]";

/** 남색 바탕 위 평점 변화 색. 상승·하락은 연한 초록·코랄, 0은 흐린 흰색 */
export const getDeepDeltaClassName = (delta: number) => {
  // formatRatingDelta와 같이 소수 셋째 자리에서 0이 되는 값은 보합으로 본다
  const rounded = Math.round(delta * 1000) / 1000;
  if (rounded > 0) return "text-pk-up-on-deep";
  if (rounded < 0) return "text-pk-down-on-deep";
  return "text-white/70";
};

/** 순위 줄 오른쪽 평점 변화 글자 */
export const DeepRatingDelta: React.FC<{ delta: number }> = ({ delta }) => (
  <span
    className={cx(
      "shrink-0 text-pk-15 font-extrabold tabular-nums",
      getDeepDeltaClassName(delta),
    )}
  >
    {formatRatingDelta(delta)}
  </span>
);

/** 내 줄(구분선 아래)의 순위 숫자. 메달 없이 흐린 흰색 */
const MineRankNumber: React.FC<{ rank: number }> = ({ rank }) => (
  <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-pk-13 font-extrabold tabular-nums text-white/60">
    {rank}
  </span>
);

/**
 * 남색 카드 위 순위 한 줄: 순위 → 아바타 24 → 이름 15 굵게 → 오른쪽 끝(trailing).
 * isMine이면 흰색 12% 둥근 띠를 두르고 아바타 링을 뺀다.
 * 평점 상승 LIVE 영역과 끝난 대회 순위 카드가 같이 쓴다
 */
export const DeepRankRow: React.FC<{
  rank: React.ReactNode;
  players: React.ComponentProps<typeof TeamAvatars>["players"];
  name: string;
  trailing?: React.ReactNode;
  isMine?: boolean;
  as?: "li" | "div";
}> = ({ rank, players, name, trailing, isMine = false, as = "li" }) => {
  const Row = as;
  return (
    <Row
      className={cx(
        "flex h-8 items-center gap-2.5",
        isMine && "-mx-2 rounded-full bg-white/[0.12] px-2",
      )}
    >
      {rank}
      <TeamAvatars
        players={players}
        size={RANK_ROW_AVATAR_SIZE}
        ringColor={isMine ? "transparent" : DEEP_RING_COLOR}
      />
      <span className="min-w-0 flex-1 truncate text-pk-15 font-bold">
        {name}
      </span>
      {trailing}
    </Row>
  );
};

/** 구분선 아래 내 줄(3위 밖이거나 1~3위 줄에 없을 때). 순위는 흐린 흰색 숫자 */
export const RatingRiseMineRow: React.FC<{
  entry: TournamentRatingRiseEntry;
  className?: string;
}> = ({ entry, className }) => (
  <div className={cx(dividerClassName, "pt-4", className)}>
    <DeepRankRow
      as="div"
      rank={<MineRankNumber rank={entry.rank} />}
      players={[entry.player]}
      name={entry.player.username}
      trailing={<DeepRatingDelta delta={entry.ratingDelta} />}
    />
  </div>
);

/** 평점 상승 방식 대회의 순위. 그 밖의 세션은 null */
export const getRatingRiseRanking = (session: MatchSessionDetailInfo) =>
  session.kind === "tournament" && session.placementMethod === "rating_rise"
    ? (session.ratingRiseRanking ?? [])
    : null;

/**
 * 평점 상승 방식 대회 LIVE 영역: 구분선 → "평점 상승 순위" 라벨 → 1~3위 줄,
 * 내가 3위 밖이면 구분선 아래 내 줄, 1~3위면 그 줄에 띠를 두른다.
 * 관리자 입력 방식이거나 순위가 비면(완료 경기·대상 없음) 아무것도 그리지 않는다.
 * 홈 대회 LIVE 카드와 세션 상세 LIVE 머리 카드(SessionBlueCard children)가 같이 쓴다
 */
export const TournamentRatingRiseSection: React.FC<{
  session: MatchSessionDetailInfo;
  /** 로그인 회원 id. 순위에 있으면 내 줄이나 띠를 둔다 */
  currentPlayerId?: string | null;
  /** 아래에 참여 버튼이 이어지면(세션 상세) 내 줄 아래에 여백을 조금 더 둔다 */
  beforeButton?: boolean;
}> = ({ session, currentPlayerId, beforeButton = false }) => {
  const ranking = getRatingRiseRanking(session);
  if (!ranking || ranking.length === 0) return null;

  const topEntries = ranking.slice(0, MAX_LIVE_RANKS);
  const isMine = (entry: TournamentRatingRiseEntry) =>
    Boolean(currentPlayerId) && entry.player.id === currentPlayerId;
  const mineEntry = ranking.find(isMine);
  const isMineInTop = topEntries.some(isMine);

  return (
    <>
      <div className={cx(dividerClassName, "flex flex-col gap-2.5 pt-4")}>
        <span className="text-pk-13 font-bold text-white/70">평점 상승 순위</span>
        <ol aria-label="평점 상승 순위" className="flex flex-col gap-1.5">
          {topEntries.map((entry) => (
            <DeepRankRow
              key={entry.player.id}
              rank={<RankBadge rank={entry.rank} />}
              players={[entry.player]}
              name={entry.player.username}
              trailing={<DeepRatingDelta delta={entry.ratingDelta} />}
              isMine={isMine(entry)}
            />
          ))}
        </ol>
      </div>
      {mineEntry && !isMineInTop ? (
        <RatingRiseMineRow
          entry={mineEntry}
          className={beforeButton ? "pb-1" : undefined}
        />
      ) : null}
    </>
  );
};
