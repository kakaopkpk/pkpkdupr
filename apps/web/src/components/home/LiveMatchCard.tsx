import React from "react";
import type { MatchInfo } from "@/types/match";
import { PkButton, rowPressClassName } from "@/components/ui/Button";
import type { SessionWinStreakByPlayer } from "@/components/ui/PlayerAvatar";
import { cx } from "@/components/ui/cx";
import { useIsMatchScheduled } from "@/hooks/useIsMatchScheduled";
import { formatElapsed } from "@/lib/format";
import {
  formatBracketRoundLabel,
  getBracketTeamAverageRating,
} from "@/lib/tournament";
import { formatRating } from "@/utils/dupr";
import RecommendedCourtBoard from "./RecommendedCourtBoard";
import { toBoardCourt } from "./recommendedMatch.utils";

const NO_WIN_STREAKS: ReadonlyMap<string, number> = new Map();

/** 두 팀 평균 평점 차. 평점 없는 선수(게스트 포함)는 대진 줄 팀 평균과 같이 3.0으로 친다 */
export const getMatchRatingGap = (
  match: Pick<MatchInfo, "type" | "teams">,
): number =>
  Math.abs(
    getBracketTeamAverageRating(match, 0) -
      getBracketTeamAverageRating(match, 1),
  );

/**
 * 판 아래 줄. "4라운드 · 6분째 · 평점 차 0.066" 순서이고 라운드 없는 경기는 라운드를, 시작 전 경기(elapsed 없음)는 경과 시간을 뺀다
 */
export const formatLiveMatchMeta = (
  match: Pick<MatchInfo, "type" | "teams" | "round">,
  elapsed: string | null,
): string =>
  [
    match.round == null ? null : formatBracketRoundLabel(match.round),
    elapsed,
    `평점 차 ${formatRating(getMatchRatingGap(match))}`,
  ]
    .filter((part) => part !== null)
    .join(" · ");

/** 판 왼쪽 위 모서리에 얹는 블루 알약 */
const CornerChip: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="pointer-events-none absolute top-1.5 left-1.5 z-20 rounded-full bg-pk-primary px-[9px] py-[3px] text-pk-12 font-extrabold text-white">
    {children}
  </span>
);

/**
 * 카드 본문. 추천 매칭 결과 판(순위 칩·"평점 N 높음" 줄 없음)과 판 아래 가운데 회색 한 줄이다.
 * 연승은 sessionWinStreaks에 든 회원 아바타의 태그 없는 링으로 보이고,
 * 연승 매치·최강자전의 연승 주인공만 winStreaks의 연승 수로 추천 판과 같은 링 + 숫자 태그를 두른다
 */
const LiveMatchBoard: React.FC<{
  match: MatchInfo;
  /** 판 아래 줄의 경과 시간. 시작 전 경기면 null */
  elapsed: string | null;
  chip?: string;
  hasRally?: boolean;
  sessionWinStreaks?: SessionWinStreakByPlayer;
  /** 지금 WIN_STREAK_MIN 이상 연승인 회원(진행 중 경기 응답 winStreaks). 주인공 연승 태그의 숫자다 */
  winStreaks?: SessionWinStreakByPlayer;
}> = ({
  match,
  elapsed,
  chip,
  hasRally = false,
  sessionWinStreaks,
  winStreaks = NO_WIN_STREAKS,
}) => (
  <>
    <RecommendedCourtBoard
      court={toBoardCourt(match, null, winStreaks)}
      revealFrom={null}
      sessionWinStreaks={sessionWinStreaks}
      isLive
      hasRally={hasRally}
    >
      {chip ? <CornerChip>{chip}</CornerChip> : null}
    </RecommendedCourtBoard>
    <span className="flex items-center justify-center pt-2 text-pk-12 text-pk-muted tabular-nums">
      {formatLiveMatchMeta(match, elapsed)}
    </span>
  </>
);

/**
 * 남의 경기 아바타 연승 링 대상. 세션 연승 회원에 더해, 이 경기 참가자 중 지금 WIN_STREAK_MIN 이상
 * 연승인 회원을 넣는다(특수 매치 여부와 상관없음). 둘 다면 세션 연승 값을 둔다.
 * 태그 없는 링이라 연승 수 값은 보이지 않는다
 */
export const withWinStreakPlayers = (
  match: Pick<MatchInfo, "teams">,
  sessionWinStreaks: SessionWinStreakByPlayer | undefined,
  winStreaks: SessionWinStreakByPlayer | undefined,
): SessionWinStreakByPlayer | undefined => {
  if (!winStreaks || winStreaks.size === 0) return sessionWinStreaks;
  const merged = new Map(sessionWinStreaks);
  for (const team of match.teams) {
    for (const player of team.players) {
      const streak = winStreaks.get(player.id);
      if (streak !== undefined && !merged.has(player.id)) {
        merged.set(player.id, streak);
      }
    }
  }
  return merged;
};

/** 내 경기 카드 틀. 2px 연한 블루 테두리, 위 본문(누르면 경기 상세)과 아래 버튼 */
const MyMatchCardFrame: React.FC<{
  onOpenDetail: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ onOpenDetail, footer, children }) => (
  <article className="flex flex-col gap-2.5 rounded-pk-lg border-2 border-pk-primary-line bg-white p-2.5">
    <button
      type="button"
      onClick={onOpenDetail}
      className={cx("flex flex-col text-left", rowPressClassName)}
    >
      {children}
    </button>
    {footer}
  </article>
);

/**
 * 진행 중인 내 경기. 2px 연한 블루 테두리, 판 모서리 "내 경기" 칩과 "점수 입력" 버튼(onEnterScore가 없는 게스트는 버튼 없음). 버튼 위 본문을 누르면 경기 상세를 연다.
 * 판 위에서 두 팀 아바타 사이로 공이 오가는 랠리를 그리고, 시작 전 관리자 예정 경기면 랠리가 없다.
 * 대진 경기면 판 아래 줄 앞에 라운드가 붙는다
 */
export const MyLiveMatchCard: React.FC<{
  match: MatchInfo;
  now: Date;
  /** 든 회원 아바타에 세션 연승 링을 두른다(홈 진행 중 세션) */
  sessionWinStreaks?: SessionWinStreakByPlayer;
  /** 연승 매치·최강자전 주인공 연승 태그의 숫자(GET /api/matches/in-progress의 winStreaks). 주인공이 아닌 회원 링에는 쓰지 않는다 */
  winStreaks?: SessionWinStreakByPlayer;
  onOpenDetail: () => void;
  onEnterScore?: () => void;
}> = ({
  match,
  now,
  sessionWinStreaks,
  winStreaks,
  onOpenDetail,
  onEnterScore,
}) => {
  const isScheduled = useIsMatchScheduled(match, now);
  return (
    <MyMatchCardFrame
      onOpenDetail={onOpenDetail}
      footer={
        onEnterScore ? (
          <PkButton size="md" fullWidth className="h-12" onClick={onEnterScore}>
            점수 입력
          </PkButton>
        ) : null
      }
    >
      <LiveMatchBoard
        match={match}
        elapsed={formatElapsed(match.matchStartsAt, now)}
        chip="내 경기"
        hasRally={!isScheduled}
        sessionWinStreaks={sessionWinStreaks}
        winStreaks={winStreaks}
      />
    </MyMatchCardFrame>
  );
};

/**
 * 대회 대진의 내 다음 예정 경기. 내 경기 카드 틀에 모서리 "다음 경기" 칩과 "경기 시작" 버튼이고 랠리·경과 시간이 없다.
 * 시작하는 동안 버튼을 막고, 서버가 거절한 문구는 카드 아래에 보인다
 */
export const MyNextBracketMatchCard: React.FC<{
  match: MatchInfo;
  isStarting: boolean;
  error: string | null;
  onOpenDetail: () => void;
  onStart: () => void;
}> = ({ match, isStarting, error, onOpenDetail, onStart }) => (
  <div className="flex flex-col gap-1.5">
    <MyMatchCardFrame
      onOpenDetail={onOpenDetail}
      footer={
        <PkButton
          size="md"
          fullWidth
          className="h-12"
          onClick={onStart}
          disabled={isStarting}
        >
          {isStarting ? "시작하는 중…" : "경기 시작"}
        </PkButton>
      }
    >
      <LiveMatchBoard match={match} elapsed={null} chip="다음 경기" />
    </MyMatchCardFrame>
    {error ? (
      <p role="alert" className="px-1 text-pk-13 font-medium text-pk-down">
        {error}
      </p>
    ) : null}
  </div>
);

/**
 * 진행 중인 남의 경기. 판과 판 아래 줄뿐이고(칩·테두리·버튼·랠리 없음) 누르면 경기 상세를 연다.
 * 지금 연승 중인 회원(winStreaks, WIN_STREAK_MIN 이상)은 세션 연승이 아니어도 아바타에 연승 링(태그 없음)을 두르고,
 * 연승 매치·최강자전의 연승 주인공은 링 + 숫자 태그다
 */
export const LiveMatchCard: React.FC<{
  match: MatchInfo;
  now: Date;
  /** 든 회원 아바타에 세션 연승 링을 두른다(홈 진행 중 세션) */
  sessionWinStreaks?: SessionWinStreakByPlayer;
  /** 지금 WIN_STREAK_MIN 이상 연승인 회원(GET /api/matches/in-progress의 winStreaks) */
  winStreaks?: SessionWinStreakByPlayer;
  onOpenDetail: () => void;
}> = ({ match, now, sessionWinStreaks, winStreaks, onOpenDetail }) => (
  <button
    type="button"
    onClick={onOpenDetail}
    className={cx(
      "flex w-full flex-col rounded-pk-lg bg-white p-2.5 text-left",
      rowPressClassName,
    )}
  >
    <LiveMatchBoard
      match={match}
      elapsed={formatElapsed(match.matchStartsAt, now)}
      sessionWinStreaks={withWinStreakPlayers(
        match,
        sessionWinStreaks,
        winStreaks,
      )}
      winStreaks={winStreaks}
    />
  </button>
);
