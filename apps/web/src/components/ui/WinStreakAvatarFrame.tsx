import React from "react";
import { WIN_STREAK_MIN } from "@pkpkdupr/shared/streak";
import { FlameIcon } from "./Icons";
import { cx } from "./cx";

type FrameSize = "sm" | "lg";
type StreakTier = 1 | 2 | 3;

const TAG_CLASS_NAME = {
  // 랭킹 줄 아바타 32: 숫자만
  sm: "-bottom-[7px] h-[15px] pr-1 pl-[3px]",
  // 프로필 머리 아바타 72: "N연승". 머리 높이가 아바타와 같아 아래 내용에 닿지 않게 덜 내려 붙인다
  lg: "-bottom-1 h-5 pr-[7px] pl-[5px]",
} as const;

const isWinStreakShown = (
  winStreak: number | null | undefined,
): winStreak is number => !!winStreak && winStreak >= WIN_STREAK_MIN;

/** 연승 단계: 3~9 → 1, 10~19 → 2, 20 이상 → 3. 단계가 오를수록 링이 굵어지고 3단계는 앰버 빛이 붙는다 */
const getStreakTier = (winStreak: number): StreakTier =>
  winStreak >= 20 ? 3 : winStreak >= 10 ? 2 : 1;

/** 크기별 흰 틈과 단계별 링 굵기(px) */
const RING_SIZE = {
  sm: { gap: 1.5, ring: [2, 3, 4] },
  lg: { gap: 2, ring: [2.5, 3.5, 4.5] },
} as const;

/** 아바타 아래 가운데에 걸치는 앰버 바탕·잉크 글자의 불꽃 + 연승 태그. 부모가 relative여야 한다 */
const StreakTag: React.FC<{ size: FrameSize; winStreak: number }> = ({
  size,
  winStreak,
}) => (
  <span
    className={cx(
      "absolute left-1/2 inline-flex -translate-x-1/2 items-center gap-px rounded-full bg-pk-hl text-pk-12 leading-none font-extrabold whitespace-nowrap text-pk-ink tabular-nums shadow-[0_0_0_2px_var(--color-white)]",
      TAG_CLASS_NAME[size],
    )}
  >
    <span aria-hidden="true" className="inline-flex items-center gap-px">
      <FlameIcon size={size === "sm" ? 10 : 12} />
      {size === "sm" ? winStreak : `${winStreak}연승`}
    </span>
    <span className="sr-only">{winStreak}연승 중</span>
  </span>
);

/**
 * 아바타를 하이라이트(앰버) 링(움직임 없음)으로 감싼다. winStreak을 주면 연승 태그를 붙이고, 없으면 링만 그린다
 */
const StreakRing: React.FC<{
  size: FrameSize;
  tier: StreakTier;
  winStreak?: number;
  children: React.ReactNode;
}> = ({ size, tier, winStreak, children }) => {
  const { gap, ring } = RING_SIZE[size];
  return (
    <span
      className="pk-streak-ring shrink-0"
      data-glow={tier === 3 ? "" : undefined}
      style={
        {
          "--pk-streak-gap": `${gap}px`,
          "--pk-streak-ring": `${ring[tier - 1]}px`,
        } as React.CSSProperties
      }
    >
      {children}
      {winStreak !== undefined ? (
        <StreakTag size={size} winStreak={winStreak} />
      ) : null}
    </span>
  );
};

/**
 * 연승 중(WIN_STREAK_MIN 이상)인 회원 아바타 아래에 링 없이 "N연승" 태그만 붙인다. 연승이 모자라면 아바타만 그린다.
 * 아바타에 이미 다른 둘레 장식이 있는 곳(세션 지배자 불꽃 후광)에 쓴다
 */
export const WinStreakAvatarTag: React.FC<{
  winStreak: number | null | undefined;
  children: React.ReactNode;
}> = ({ winStreak, children }) => {
  if (!isWinStreakShown(winStreak)) return <>{children}</>;
  return (
    <span className="relative inline-flex shrink-0">
      {children}
      <StreakTag size="lg" winStreak={winStreak} />
    </span>
  );
};

/**
 * 연승 중(WIN_STREAK_MIN 이상)인 회원 아바타를 하이라이트(앰버) 링(움직임 없음)으로 감싼다. 연승이 모자라면 아바타만 그린다.
 * 태그가 있으면(기본) 아바타 아래 가운데에 앰버 바탕·잉크 글자의 불꽃 + 연승 태그를 붙이고 링은 연승 수에 따라 굵어진다
 * (랭킹 줄·프로필 머리·세션 지배자 카드 연승 줄·추천 카드 연승 주인공).
 * showTag가 false면 링만 가장 얇은 1단계로 두른다(진행 중 경기·추천 카드의 작은 경기 아바타)
 */
export const WinStreakAvatarFrame: React.FC<{
  winStreak: number | null | undefined;
  size?: FrameSize;
  showTag?: boolean;
  children: React.ReactNode;
}> = ({ winStreak, size = "sm", showTag = true, children }) => {
  if (!isWinStreakShown(winStreak)) return <>{children}</>;
  return (
    <StreakRing
      size={size}
      tier={showTag ? getStreakTier(winStreak) : 1}
      winStreak={showTag ? winStreak : undefined}
    >
      {children}
    </StreakRing>
  );
};
