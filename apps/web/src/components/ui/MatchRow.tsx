import React from "react";
import {
  getMatchRecordedAt,
  getWinningTeamIndex,
} from "@pkpkdupr/shared/match";
import { getTeamResultScores, type MatchInfo } from "@/types/match";
import {
  formatKstDateTime,
  formatKstTime,
  formatKstWeekdayTime,
} from "@/lib/format";
import {
  findPlayerTeamIndex,
  getMatchRatingDelta,
  getMatchResultName,
} from "@/lib/matchResult";
import { AppLogoMark } from "./AppLogoMark";
import { rowPressClassName } from "./Button";
import { RatingDelta } from "./Delta";
import { TeamAvatars } from "./PlayerAvatar";
import { SpecialMatchLabel } from "./SpecialMatchLabel";
import { cx } from "./cx";

type MatchTeam = MatchInfo["teams"][number];

/** 목록 줄 사이 구분선. 마지막 줄에는 긋지 않는다 */
export const rowDividerClassName =
  "not-last:shadow-[inset_0_-1px_0_var(--color-pk-divider)]";

/** 행을 누를 수 있으면 button, 아니면 div로 그린다 */
const RowContainer: React.FC<{
  onPress?: () => void;
  className: string;
  children: React.ReactNode;
}> = ({ onPress, className, children }) =>
  onPress ? (
    <button
      type="button"
      onClick={onPress}
      className={cx(
        "w-full text-left",
        rowPressClassName,
        className,
      )}
    >
      {children}
    </button>
  ) : (
    <div className={className}>{children}</div>
  );

/** 한 팀 칸: 아바타 쌍 + 아이디 두 줄. 오른쪽 칸은 아바타가 바깥쪽에 오고 글자가 오른쪽 정렬이다 */
const TeamSide: React.FC<{
  team: MatchTeam;
  side: "left" | "right";
  nameClassName: string;
  boldPlayerId?: string;
  ringColor?: string;
}> = ({ team, side, nameClassName, boldPlayerId, ringColor }) => (
  <div
    className={cx(
      "flex min-w-0 items-center gap-2",
      side === "right" && "flex-row-reverse text-right",
    )}
  >
    <TeamAvatars players={team.players} size={22} ringColor={ringColor} />
    <span
      className={cx(
        "flex min-w-0 flex-col text-pk-13 leading-[1.35]",
        nameClassName,
      )}
    >
      {team.players.map((player) => (
        <span
          key={player.id}
          className={cx("truncate", player.id === boldPlayerId && "font-bold")}
        >
          {player.username}
        </span>
      ))}
    </span>
  </div>
);

/** 진행 중 경기의 가운데 칸. 앰버 점은 진행 중 경기에만 쓰는 pk-hl 예외다 */
const InProgressMark: React.FC = () => (
  <span className="inline-flex items-center gap-1 whitespace-nowrap text-pk-12 font-bold text-pk-ink">
    <span aria-hidden="true" className="size-[7px] rounded-full bg-pk-hl" />
    진행 중
  </span>
);

/**
 * 팀 칸 강조. 기본은 이긴 팀 굵게·블루 점수, 진 팀 회색이다.
 * 기준 회원 승패가 있으면 그 팀은 이름 `pk-ink`·점수 승 블루/패 빨강, 상대 팀은 이름 `pk-sub`·점수 회색이다.
 * 승자가 없으면 두 팀이 같다(점수 없는 예정·진행 중은 굵게, 점수가 있으면 보통 굵기)
 */
const getTeamSideStyle = (
  isWinner: boolean,
  hasWinner: boolean,
  result: { isWin: boolean } | null,
  hasScores: boolean,
) => {
  if (result) {
    const isResultTeam = isWinner === result.isWin;
    return {
      nameClassName: cx("font-medium", isResultTeam ? "text-pk-ink" : "text-pk-sub"),
      scoreClassName: !isResultTeam
        ? "text-pk-muted"
        : result.isWin
          ? "text-pk-primary"
          : "text-pk-down",
    };
  }
  if (!hasWinner) {
    return {
      nameClassName: cx(hasScores ? "font-medium" : "font-bold", "text-pk-ink"),
      scoreClassName: "text-pk-muted",
    };
  }
  return isWinner
    ? { nameClassName: "font-bold text-pk-ink", scoreClassName: "text-pk-primary" }
    : { nameClassName: "font-medium text-pk-sub", scoreClassName: "text-pk-muted" };
};

const timeLabelFormatters = {
  time: formatKstTime,
  "weekday-time": formatKstWeekdayTime,
  "date-time": formatKstDateTime,
  none: () => null,
} satisfies Record<string, (date: Date | string) => string | null>;

/**
 * 경기 한 줄. 왼쪽 팀 · 가운데 칸 · 오른쪽 팀을 가로로 놓는다.
 * 가운데 칸은 점수가 있으면 점수, 진행 중(created)이면 앰버 점 + "진행 중", 그 밖(예정 등)은 vs다.
 * 기본은 이긴 팀이 왼쪽이고 이긴 쪽만 굵게·블루 점수로 강조한다. 승자가 없으면 팀 순서(대진 순서) 그대로다.
 * 줄 맨 위 메타 줄에 시간을 두고, 내 경기면 시간 뒤에 " · 내 경기" 글자만 붙는다(바탕 강조 없음).
 * 메타 줄 오른쪽 묶음은 특수 매치 유형 이름 → 기준 회원 평점 변화 → 앱 로고 순서다(간격 8px).
 * 특수 매치면 유형 이름만 두고, 결과(라이벌전 승리 등)는 쓰지 않는다.
 * 한 사람의 경기 목록(resultPlayerId)이면 그 사람 팀을 왼쪽에 두고, 승패가 갈린 경기면 그 사람 아이디만 굵게,
 * 그 팀 점수를 승(블루)·패(빨강)로 칠하고 오른쪽 묶음에 그 경기로 바뀐 그 사람 평점(ratingChanges)을 둔다.
 * 평점 반영 경기(completed이고 ratingExcluded false)는 묶음 맨 끝에 18px 앱 로고를 둔다. 미반영 경기는 아무 표시가 없다.
 * 대회 세션 경기는 늘 반영 경기라 로고를 두지 않는다.
 * 메타 줄은 보일 것(시간·내 경기·특수 매치·평점 변화·로고)이 하나도 없으면 그리지 않는다.
 * 긴 아이디는 13px 그대로 말줄임한다. 코트 번호는 보이지 않는다.
 */
export const MatchRow: React.FC<{
  match: MatchInfo;
  /** 이 선수가 든 경기면 메타 줄 시간 뒤에 " · 내 경기"를 붙인다 */
  currentPlayerId?: string;
  onPress?: () => void;
  /** 기본 "time"("20:01"), "weekday-time"은 "목 20:01", "date-time"은 "11월 13일 목 20:01", "none"은 시간 없음(대진 라운드 경기 줄). 기준은 기록 시각(getMatchRecordedAt, 완료 경기는 점수 입력 시각) */
  timeLabel?: keyof typeof timeLabelFormatters;
  /** 팀 아바타 테 색. 흰 바탕이 아닌 곳에 놓을 때 바탕색을 넘긴다(기본 흰색) */
  avatarRingColor?: string;
  /**
   * 한 사람의 경기 목록에서 기준이 되는 회원. 이 회원이 든 경기면 그 팀을 왼쪽에 두고,
   * 승패가 갈린 경기면 이 회원 기준 강조·평점 변화를 보인다
   */
  resultPlayerId?: string;
  /** 기준 회원 평점 변화를 메타 줄에 두지 않는다. 대진 라운드 제목 줄로 올릴 때 쓴다 */
  hideRatingDelta?: boolean;
}> = ({
  match,
  currentPlayerId,
  onPress,
  timeLabel = "time",
  avatarRingColor,
  resultPlayerId,
  hideRatingDelta = false,
}) => {
  const hasScores = (match.scores?.length ?? 0) > 0;
  const [scoreA, scoreB] = getTeamResultScores(match);
  const isMine = findPlayerTeamIndex(match, currentPlayerId) >= 0;
  const winnerIndex = getWinningTeamIndex(match);
  const hasWinner = winnerIndex !== null;
  // 경기 상세 결과 이름과 같은 기준의 승패. 경기하지 않았거나 승패가 갈리지 않으면 null
  const result = resultPlayerId
    ? getMatchResultName(match, resultPlayerId)
    : null;
  const resultTeamIndex = findPlayerTeamIndex(match, resultPlayerId);
  // 기준 회원이 든 경기면 그 팀, 아니면 이긴 팀이 왼쪽. 둘 다 아니면 팀 순서 그대로다
  const isTeamALeft =
    resultTeamIndex >= 0 ? resultTeamIndex === 0 : winnerIndex !== 1;
  const resultRatingDelta = hideRatingDelta
    ? null
    : getMatchRatingDelta(match, resultPlayerId);
  const sides = [
    { team: match.teams[0], score: scoreA, isWinner: winnerIndex === 0 },
    { team: match.teams[1], score: scoreB, isWinner: winnerIndex === 1 },
  ].map((side) => ({
    ...side,
    ...getTeamSideStyle(side.isWinner, hasWinner, result, hasScores),
  }));
  const [left, right] = isTeamALeft ? sides : [sides[1], sides[0]];
  const boldPlayerId = result ? resultPlayerId : undefined;

  const center = hasScores ? (
    <span className="inline-flex items-center gap-1 text-pk-17 font-extrabold tabular-nums">
      <span className={cx("min-w-5 text-right", left.scoreClassName)}>
        {left.score}
      </span>
      <span className="text-pk-12 text-pk-quiet">:</span>
      <span className={cx("min-w-5 text-left", right.scoreClassName)}>
        {right.score}
      </span>
    </span>
  ) : match.status === "created" ? (
    <InProgressMark />
  ) : (
    <span className="text-pk-12 font-bold text-pk-muted">vs</span>
  );

  const time = timeLabelFormatters[timeLabel](getMatchRecordedAt(match));
  const metaLeft = [
    time,
    isMine ? (
      <span key="mine" className="font-bold text-pk-sub">
        내 경기
      </span>
    ) : null,
  ].filter((part) => part !== null);
  const isRatedMatch =
    match.status === "completed" &&
    !match.ratingExcluded &&
    match.session?.kind !== "tournament";
  const hasMetaRight =
    !!match.specialMatch || resultRatingDelta !== null || isRatedMatch;
  const meta =
    metaLeft.length > 0 || hasMetaRight ? (
      <div className="flex min-w-0 items-center gap-2 text-pk-12 text-pk-muted tabular-nums">
        <span className="min-w-0 truncate">
          {metaLeft.map((part, index) => (
            <React.Fragment key={index}>
              {index > 0 ? " · " : null}
              {part}
            </React.Fragment>
          ))}
        </span>
        {hasMetaRight ? (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {match.specialMatch ? (
              <SpecialMatchLabel kind={match.specialMatch.kind} />
            ) : null}
            {resultRatingDelta !== null ? (
              <RatingDelta value={resultRatingDelta} className="text-pk-12 font-bold" />
            ) : null}
            {isRatedMatch ? <AppLogoMark size={18} label="평점 반영 경기" /> : null}
          </span>
        ) : null}
      </div>
    ) : null;

  return (
    <RowContainer
      onPress={onPress}
      className={cx(
        "flex min-w-0 flex-col gap-1.5 py-3 text-pk-ink",
        rowDividerClassName,
      )}
    >
      {meta}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
        <TeamSide
          team={left.team}
          side="left"
          nameClassName={left.nameClassName}
          boldPlayerId={boldPlayerId}
          ringColor={avatarRingColor}
        />
        <span className="flex min-w-10 justify-center">{center}</span>
        <TeamSide
          team={right.team}
          side="right"
          nameClassName={right.nameClassName}
          boldPlayerId={boldPlayerId}
          ringColor={avatarRingColor}
        />
      </div>
      {result ? (
        <span className="sr-only" data-match-result={result.isWin ? "win" : "lose"}>
          {result.isWin ? "승" : "패"}
        </span>
      ) : null}
    </RowContainer>
  );
};
