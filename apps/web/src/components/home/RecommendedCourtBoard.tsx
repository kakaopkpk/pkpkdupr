import React from "react";
import { specialMatchKindLabels } from "@pkpkdupr/shared/specialMatch";
import { WIN_STREAK_MIN } from "@pkpkdupr/shared/streak";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { SpecialMatchIcon } from "@/components/ui/SpecialMatchLabel";
import { WinStreakAvatarFrame } from "@/components/ui/WinStreakAvatarFrame";
import { cx } from "@/components/ui/cx";
import {
  BoardRallyBall,
  BoardRallyHits,
  getBoardRallyTrack,
} from "@/components/match/LiveMatchRally";
import { useIsScreenVisible } from "@/context/ScreenVisibilityContext";
import { formatRating } from "@/utils/dupr";
import type { BoardCourt, BoardPlayer } from "./recommendedMatch.utils";

/** highlight: 연한 파랑 칸(지키는 쪽, 최강자전은 두 칸 모두). plain: 회색 칸 */
type CellTone = "highlight" | "plain";

const CELL_BACKGROUND: Record<CellTone, string> = {
  highlight: "var(--color-pk-primary-soft)",
  plain: "var(--color-pk-bg)",
};

const PROTAGONIST_AVATAR_SIZE = 40;
const PROTAGONIST_TEAMMATE_AVATAR_SIZE = 28;
/** 주인공 없는 칸의 아바타 크기 */
const PLAIN_AVATAR_SIZE = 32;
const CELL_AVATAR_OVERLAP = 8;
/** 판 위 랠리에서 공이 출발하는 높이(판 위 끝 기준 px). 칸의 아바타 줄 높이다 */
const RALLY_BALL_Y = 36;

/** 두 칸을 104° 사선으로 나누고 가운데에 0.8% 폭의 흰 틈을 남긴다 */
const getBoardBackground = ([left, right]: [CourtCell, CourtCell]) =>
  `linear-gradient(104deg, ${CELL_BACKGROUND[left.tone]} 0 49.6%, var(--color-white) 49.6% 50.4%, ${CELL_BACKGROUND[right.tone]} 50.4% 100%)`;

interface CourtCell {
  /** 주인공이 있으면 주인공이 첫 번째다 */
  players: readonly BoardPlayer[];
  /** 앞세울 주인공. 없으면 모두 같은 크기로 둔다 */
  protagonist: BoardPlayer | null;
  tone: CellTone;
  /** 순위 칩 모양. 라이벌전 주인공만 있다 */
  rankChip: "defending" | "attacking" | null;
  /** 주인공 아바타에 연승 링·태그를 두른다(연승 매치·최강자전) */
  showsStreak: boolean;
  /** 이름 아래 "평점 N 높음" 줄의 평점 차. 도전 매치의 높은(지키는) 팀만 있다 */
  higherRatingGap: number | null;
}

/**
 * 서버가 준 protagonistIds·defendingTeamIndex만으로 두 칸을 만든다(웹이 다시 판정하지 않는다).
 * 지키는 쪽 팀을 왼쪽에 둔다.
 * isLive(홈 진행 중 경기 카드)면 "평점 N 높음" 줄을 두지 않는다
 */
const buildCells = (
  court: BoardCourt,
  isLive: boolean,
): [CourtCell, CourtCell] => {
  const special = court.specialMatch;
  const toCell = (teamIndex: 0 | 1): CourtCell => {
    const players = court.teams[teamIndex];
    const protagonistId = special?.protagonistIds[teamIndex] ?? null;
    const protagonist =
      players.find((player) => player.id === protagonistId) ?? null;
    const isDefending = special?.defendingTeamIndex === teamIndex;
    // 최강자전은 지키는 쪽이 없어도 두 칸 모두 연한 파랑이다
    const tone: CellTone =
      special?.kind === "champions" || isDefending ? "highlight" : "plain";
    return {
      players: protagonist
        ? [protagonist, ...players.filter((player) => player !== protagonist)]
        : players,
      protagonist,
      tone,
      rankChip:
        special?.kind === "rival" && protagonist
          ? isDefending
            ? "defending"
            : "attacking"
          : null,
      showsStreak:
        special?.kind === "streak_stopper" || special?.kind === "champions",
      higherRatingGap:
        !isLive && special?.kind === "challenge" && isDefending
          ? (special.ratingGap ?? null)
          : null,
    };
  };
  return special?.defendingTeamIndex === 1
    ? [toCell(1), toCell(0)]
    : [toCell(0), toCell(1)];
};

/** 칸의 아바타 묶음 폭(px). 랠리 공이 오가는 구간 계산에 쓴다 */
const getCellAvatarGroupWidth = (cell: CourtCell): number => {
  const count = cell.players.length;
  if (count === 0) return 0;
  const sizes = cell.protagonist
    ? PROTAGONIST_AVATAR_SIZE + PROTAGONIST_TEAMMATE_AVATAR_SIZE * (count - 1)
    : PLAIN_AVATAR_SIZE * count;
  return sizes - CELL_AVATAR_OVERLAP * (count - 1);
};

/** 연출 순번을 CSS 변수로 넘긴다(index.css `.pk-match-*`가 지연 계산에 쓴다) */
const orderStyle = (order: number, hopOrder: number): React.CSSProperties =>
  ({
    "--pk-match-order": order,
    "--pk-match-hop-order": hopOrder,
    // 뒤 판은 제 차례가 올 때까지 물결을 되풀이한다(앞 판 선수 4명마다 한 번 더)
    "--pk-match-hop-count": 1 + Math.floor(Math.max(0, order - hopOrder) / 4),
  }) as React.CSSProperties;

/**
 * 아바타 한 자리. order가 있으면(연출 중) 물음표 원이 통통 튀다가 뒤집히며 아바타가 드러난다.
 * 아바타의 링·태그까지 숨겨야 해서 물음표를 덮지 않고 아바타 쪽을 투명하게 둔다
 */
const AvatarSlot: React.FC<{
  size: number;
  order: number | null;
  hopOrder: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ size, order, hopOrder, className, style, children }) =>
  order === null ? (
    <span className={cx("inline-flex", className)} style={style}>
      {children}
    </span>
  ) : (
    <span
      className={cx("pk-match-slot relative inline-flex", className)}
      style={{ ...style, ...orderStyle(order, hopOrder) }}
    >
      <span className="pk-match-face inline-flex">{children}</span>
      <span
        aria-hidden="true"
        className="pk-match-question absolute top-1/2 left-1/2 inline-flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-pk-neutral text-pk-13 font-extrabold text-pk-muted"
        style={{ width: size, height: size }}
      >
        ?
      </span>
    </span>
  );

/** 연출 중 그 선수가 드러난 뒤 나타나는 글자 줄 */
const revealTextProps = (order: number | null) =>
  order === null
    ? {}
    : { "data-reveal": "", style: orderStyle(order, 0) };

/**
 * 한 칸. 앞 아바타가 왼쪽이고 뒤 아바타가 오른쪽으로 겹치며 칸 바탕색 테로 겹친 곳을 띄운다.
 * 주인공이 있으면 주인공이 앞에서 뒤 아바타를 덮고 두 아바타의 아래 끝을 맞춘다.
 * firstOrder는 연출 중 이 칸 첫 선수의 순번이다(연출이 없으면 null)
 */
const CourtCellContent: React.FC<{
  cell: CourtCell;
  firstOrder: number | null;
  /** 이 코트 안에서 이 칸 첫 선수의 순번(물결 순서) */
  firstHopOrder: number;
  sessionWinStreaks?: ReadonlyMap<string, number>;
  /** 랠리 중 친 팀 아바타 묶음이 공 쪽으로 밀린다. 왼쪽 칸은 "left", 오른쪽 칸은 "right" */
  rallySide?: "left" | "right";
}> = ({ cell, firstOrder, firstHopOrder, sessionWinStreaks, rallySide }) => {
  const gapShadow = { boxShadow: `0 0 0 2px ${CELL_BACKGROUND[cell.tone]}` };
  const orderOf = (index: number) =>
    firstOrder === null ? null : firstOrder + index;

  const renderAvatar = (player: BoardPlayer, index: number) => {
    const isProtagonist = cell.protagonist === player;
    const size = !cell.protagonist
      ? PLAIN_AVATAR_SIZE
      : isProtagonist
        ? PROTAGONIST_AVATAR_SIZE
        : PROTAGONIST_TEAMMATE_AVATAR_SIZE;
    // 연승 주인공은 연승 링 + 숫자 태그를 두르고 세션 연승 링을 겹쳐 두르지 않는다.
    // 링 아래 숫자 태그만큼 띄워 뒤 아바타와 아래 끝을 맞춘다. 그 밖은 세션 연승 링만 두른다.
    // 주인공의 지금 연승을 모르거나 WIN_STREAK_MIN보다 적으면(진행 중 경기 카드) 태그 없이 세션 연승 링으로 돌아간다
    const showsStreakTag =
      isProtagonist && cell.showsStreak && player.winStreak >= WIN_STREAK_MIN;
    return (
      <AvatarSlot
        key={player.id}
        size={size}
        order={orderOf(index)}
        hopOrder={firstHopOrder + index}
        className={cx(
          "rounded-full",
          isProtagonist && "relative z-10",
          showsStreakTag && "mb-1",
        )}
        style={{
          ...(showsStreakTag ? {} : gapShadow),
          marginLeft: index > 0 ? -CELL_AVATAR_OVERLAP : undefined,
        }}
      >
        <WinStreakAvatarFrame
          winStreak={
            showsStreakTag ? player.winStreak : sessionWinStreaks?.get(player.id)
          }
          showTag={showsStreakTag}
        >
          <PlayerAvatar player={player} size={size} />
        </WinStreakAvatarFrame>
      </AvatarSlot>
    );
  };

  const [front, ...rest] = cell.players;
  return (
    <div className="flex min-w-0 flex-col items-center justify-center gap-1 px-2 py-2.5 text-center">
      <span
        aria-hidden="true"
        className={cx(
          "mt-0.5 inline-flex shrink-0 items-end",
          rallySide && "pk-rally-lunge",
          rallySide === "right" && "pk-rally-lunge-reverse",
        )}
      >
        {cell.players.map(renderAvatar)}
      </span>
      {cell.protagonist ? (
        <>
          <span className="flex max-w-full flex-col items-center">
            <span
              className="pk-match-text max-w-full truncate text-pk-15 font-extrabold text-pk-ink"
              {...revealTextProps(orderOf(0))}
            >
              {front.username}
            </span>
            {rest.map((player, index) => (
              <span
                key={player.id}
                className="pk-match-text max-w-full truncate text-pk-13 font-medium text-pk-sub"
                {...revealTextProps(orderOf(index + 1))}
              >
                {player.username}
              </span>
            ))}
          </span>
          {cell.rankChip ? (
            <span
              className="pk-match-text inline-flex max-w-full items-center gap-1.5"
              {...revealTextProps(orderOf(0))}
            >
              {front.doublesRank !== null ? (
                <span
                  className={cx(
                    "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-pk-12 font-extrabold whitespace-nowrap tabular-nums",
                    cell.rankChip === "defending"
                      ? "bg-pk-primary text-white"
                      : "bg-white text-pk-sub",
                  )}
                >
                  {front.doublesRank}위
                </span>
              ) : null}
              <span className="truncate text-pk-13 font-bold text-pk-sub tabular-nums">
                {formatRating(front.doublesRating)}
              </span>
            </span>
          ) : null}
        </>
      ) : (
        <>
          {cell.players.map((player, index) => (
            <span
              key={player.id}
              className="pk-match-text max-w-full truncate text-pk-15 font-bold text-pk-ink"
              {...revealTextProps(orderOf(index))}
            >
              {player.username}
            </span>
          ))}
          {cell.higherRatingGap !== null ? (
            <span
              className="pk-match-text text-pk-12 font-bold text-pk-primary tabular-nums"
              {...revealTextProps(orderOf(cell.players.length - 1))}
            >
              평점 {formatRating(cell.higherRatingGap)} 높음
            </span>
          ) : null}
        </>
      )}
    </div>
  );
};

/**
 * 추천 매칭 결과 판(docs/design.md "특수 매치"의 추천 매칭 판). 두 팀 칸이 사선으로 나뉜 둥근 판 가운데에 블루 VS 원,
 * 특수 유형이면 그 위에 흰 유형 알약이다.
 * revealFrom이 있으면(연출 중) 선수가 그 순번부터 왼쪽 칸 → 오른쪽 칸 순서로 한 명씩 뒤집혀 드러나고,
 * 이 판의 마지막 선수 뒤에 VS 원과 유형 알약이 나온다.
 * 홈 진행 중 경기 카드도 이 판을 쓴다(isLive). hasRally면 판 위에서 공이 두 팀 아바타 사이를 오가고, children은 판 위에 얹는 모서리 칩이다
 */
const RecommendedCourtBoard: React.FC<{
  court: BoardCourt;
  /** 연출 중 이 판 첫 선수의 순번(앞 판들의 선수 수 합). 연출이 없으면 null */
  revealFrom: number | null;
  sessionWinStreaks?: ReadonlyMap<string, number>;
  /** 진행 중 경기 카드의 판. "평점 N 높음" 줄이 없다 */
  isLive?: boolean;
  hasRally?: boolean;
  children?: React.ReactNode;
}> = ({
  court,
  revealFrom,
  sessionWinStreaks,
  isLive = false,
  hasRally = false,
  children,
}) => {
  const isVisible = useIsScreenVisible();
  const cells = buildCells(court, isLive);
  const rallyTrack = hasRally
    ? getBoardRallyTrack(
        getCellAvatarGroupWidth(cells[0]),
        getCellAvatarGroupWidth(cells[1]),
        RALLY_BALL_Y,
      )
    : null;
  const kind = court.specialMatch?.kind;
  const leftCount = cells[0].players.length;
  const lastOrder =
    revealFrom === null
      ? null
      : revealFrom + leftCount + cells[1].players.length - 1;
  const afterLastProps = revealTextProps(lastOrder);

  return (
    // 판 최소 높이 134px는 가장 높은 칸(라이벌전 주인공 칸: 아바타 + 이름 두 줄 + 순위 칩 줄)이다.
    // 유형이 달라도 판 높이가 그대로이게 한다
    <div
      className={cx(
        "relative grid min-h-[134px] shrink-0 grid-cols-2 overflow-hidden rounded-pk-sm",
        rallyTrack && !isVisible && "pk-rally-paused",
      )}
      style={{ background: getBoardBackground(cells) }}
    >
      {cells.map((cell, index) => (
        <CourtCellContent
          key={index}
          cell={cell}
          firstOrder={
            revealFrom === null ? null : revealFrom + (index === 0 ? 0 : leftCount)
          }
          firstHopOrder={index === 0 ? 0 : leftCount}
          sessionWinStreaks={sessionWinStreaks}
          rallySide={rallyTrack ? (index === 0 ? "left" : "right") : undefined}
        />
      ))}
      {rallyTrack ? <BoardRallyHits track={rallyTrack} /> : null}
      <span
        aria-hidden="true"
        className="pk-match-vs pointer-events-none absolute top-1/2 left-1/2 inline-flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-pk-primary text-pk-12 font-extrabold text-white shadow-[0_0_0_3px_var(--color-white)]"
        {...afterLastProps}
      >
        VS
      </span>
      {/* 유형 알약은 아래 끝을 VS 원 중심에서 24px 위에 둔다 */}
      {kind ? (
        <span
          className="pk-match-after pointer-events-none absolute top-[calc(50%-24px)] left-1/2 inline-flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-full bg-white px-[9px] py-[3px] text-pk-12 font-extrabold whitespace-nowrap text-pk-primary shadow-[0_1px_4px_rgb(15_23_38/0.08)]"
          {...afterLastProps}
        >
          <SpecialMatchIcon kind={kind} size={12} />
          {specialMatchKindLabels[kind]}
        </span>
      ) : null}
      {rallyTrack ? <BoardRallyBall track={rallyTrack} /> : null}
      {children}
    </div>
  );
};

export default RecommendedCourtBoard;
