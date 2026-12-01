import { getWinningTeamIndex } from "@pkpkdupr/shared/match";
import type { MatchSessionMember } from "@pkpkdupr/shared/session";
import { WIN_STREAK_MIN } from "@pkpkdupr/shared/streak";
import type { MatchInfo } from "@/types/match";

export interface SessionWinStreak {
  player: MatchSessionMember;
  /** 지난 세션부터 이어지는 지금 연승(랭킹 연승과 같은 누적 연승) */
  winStreak: number;
  /** 그 세션 완료 경기 수와 승 수(게스트가 낀 경기 포함). 아직 경기를 뛰지 않았으면 0 */
  matchCount: number;
  wins: number;
}

const isCompletedMatch = (
  match: MatchInfo,
): match is MatchInfo & { completedAt: string } =>
  match.status === "completed" && !!match.completedAt;

/**
 * 세션 참여자 중 누적 연승이 WIN_STREAK_MIN 이상인 정회원. 그 세션 경기를 아직 뛰지 않은 참여자도 넣는다
 * (연승은 지난 세션부터 이어진다).
 * 연승은 서버가 랭킹 연승 규칙으로 센 값(오늘 세션 응답 winStreaks)을 그대로 쓰고, 세션 경기 수·승 수만 경기 목록으로 센다.
 * 연승이 긴 순, 같으면 아이디 순이다
 */
export const getSessionWinStreaks = (
  participants: readonly MatchSessionMember[],
  matches: readonly MatchInfo[],
  winStreaks: ReadonlyMap<string, number>,
): SessionWinStreak[] => {
  const records = new Map<string, SessionWinStreak>();
  for (const player of participants) {
    if (player.isGuest) continue;
    const winStreak = winStreaks.get(player.id) ?? 0;
    if (winStreak < WIN_STREAK_MIN) continue;
    records.set(player.id, { player, winStreak, matchCount: 0, wins: 0 });
  }
  for (const match of matches.filter(isCompletedMatch)) {
    const winningTeamIndex = getWinningTeamIndex(match);
    match.teams.forEach((team, teamIndex) => {
      for (const player of team.players) {
        const record = records.get(player.id);
        if (!record) continue;
        record.matchCount += 1;
        if (teamIndex === winningTeamIndex) record.wins += 1;
      }
    });
  }

  return [...records.values()].sort(
    (left, right) =>
      right.winStreak - left.winStreak ||
      left.player.username.localeCompare(right.player.username),
  );
};
