import React, { useMemo } from "react";
import { Card } from "@/components/ui/Card";
import {
  MatchFilterControl,
  useMatchFilter,
} from "@/components/ui/MatchFilterControl";
import { Section } from "@/components/ui/Section";
import { SegmentSwitchFade } from "@/components/ui/SegmentedControl";
import { RatingDelta } from "@/components/ui/Delta";
import { MatchRow } from "@/components/ui/MatchRow";
import { StateMessage } from "@/components/ui/StateMessage";
import { useAppNavigation } from "@/context/AppNavigationContext";
import {
  formatBracketRoundLabel,
  groupBracketRounds,
} from "@/lib/tournament";
import { getMatchRatingDelta } from "@/lib/matchResult";
import { getMatchPlayerIds, type MatchInfo } from "@/types/match";

/** 전환 라벨 개수. 대진에 보이는 줄 수(예정·진행 중·끝난 경기)다 */
const countMatches = (groups: readonly { matches: readonly MatchInfo[] }[]) =>
  groups.reduce((sum, group) => sum + group.matches.length, 0);

/**
 * "내 경기" 보기 라운드 제목 줄 오른쪽의 내 평점 변화. 라운드마다 내 경기는 하나라 경기 줄 대신 여기에 둔다.
 * 라운드 없는 경기 묶음·내 경기가 둘 이상·평점 변화가 없으면 null
 */
const getRoundRatingDelta = (
  round: number | null,
  matches: readonly MatchInfo[],
  playerId: string | undefined,
) =>
  round !== null && matches.length === 1
    ? getMatchRatingDelta(matches[0], playerId)
    : null;

/**
 * 라운드 카드 하나. 라운드 줄의 평점 변화는 제목 줄로 올리고, 그 밖의 경기는 일반 경기 줄 그대로다.
 * "내 경기" 보기에서 한 라운드에 내 경기가 둘 이상이면(관리자가 그렇게 만든 경우) 제목 줄 대신 경기 줄마다 메타 줄을 보인다
 */
export const BracketRoundCard: React.FC<{
  round: number | null;
  matches: readonly MatchInfo[];
  /** "내 경기" 보기에서만 넘기는 승패 기준 회원(나) */
  resultPlayerId?: string;
  onOpenMatch: (matchId: string) => void;
}> = ({ round, matches, resultPlayerId, onOpenMatch }) => {
  const roundDelta = getRoundRatingDelta(round, matches, resultPlayerId);
  const showRowMeta =
    round === null || (resultPlayerId !== undefined && matches.length > 1);
  return (
    <Card className="pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-pk-13 font-extrabold text-pk-ink">
          {formatBracketRoundLabel(round)}
        </h3>
        {roundDelta !== null ? (
          <RatingDelta value={roundDelta} className="text-pk-12 font-bold" />
        ) : null}
      </div>
      {matches.map((match) => (
        <MatchRow
          key={match.id}
          match={match}
          resultPlayerId={resultPlayerId}
          showMeta={showRowMeta}
          onPress={() => onOpenMatch(match.id)}
        />
      ))}
    </Card>
  );
};

/**
 * 대회 세션의 "대진" 섹션. 라운드마다 흰 카드 하나이고 라운드 이름은 카드 안 첫 줄이다.
 * 라운드 경기 줄은 메타 줄(시각) 없이 가로 경기 줄만이고, 라운드 없는 "그 밖의 경기"는 일반 경기 줄(메타 줄 포함)이다
 */
export const TournamentBracketSection: React.FC<{
  /** 그 세션의 경기 전부(GET /api/match-sessions/:sessionId/matches) */
  matches: MatchInfo[];
  currentPlayerId?: string;
  /** 제목 줄 오른쪽 전체/내 경기 전환. 기본 true */
  showFilter?: boolean;
}> = ({ matches, currentPlayerId, showFilter = true }) => {
  const { openMatchDetail } = useAppNavigation();
  const { filter, changeFilter, isListFading, finishListFade } =
    useMatchFilter();
  const isMineOnly = showFilter && filter === "mine";

  const allGroups = useMemo(() => groupBracketRounds(matches), [matches]);
  const myGroups = useMemo(
    () =>
      allGroups
        .map((group) => ({
          ...group,
          matches: group.matches.filter(
            (match) =>
              !!currentPlayerId &&
              getMatchPlayerIds(match).includes(currentPlayerId),
          ),
        }))
        .filter((group) => group.matches.length > 0),
    [allGroups, currentPlayerId],
  );
  const groups = isMineOnly ? myGroups : allGroups;

  return (
    <Section
      title="대진"
      right={
        showFilter ? (
          <MatchFilterControl
            value={filter}
            onChange={changeFilter}
            allCount={countMatches(allGroups)}
            mineCount={countMatches(myGroups)}
            ariaLabel="대진 보기"
          />
        ) : null
      }
    >
      <SegmentSwitchFade
        isPlaying={isListFading}
        onFinish={finishListFade}
      >
        {groups.length > 0 ? (
          <div className="flex flex-col gap-3">
            {groups.map((group) => (
              <BracketRoundCard
                key={group.round ?? "none"}
                round={group.round}
                matches={group.matches}
                resultPlayerId={isMineOnly ? currentPlayerId : undefined}
                onOpenMatch={openMatchDetail}
              />
            ))}
          </div>
        ) : (
          <Card>
            <StateMessage
              kind="empty"
              message={
                allGroups.length > 0 ? "내 경기가 없어요" : "아직 대진이 없어요"
              }
            />
          </Card>
        )}
      </SegmentSwitchFade>
    </Section>
  );
};
