import type { ManagedMatchSession } from "@pkpkdupr/shared/match";
import {
  addKstDays,
  getSessionEndsAt,
  isSessionOnToday,
  toKstDateKey,
  type LastRecommendedStart,
  type MatchSessionDetail,
  type MatchSessionMember,
} from "@pkpkdupr/shared/session";
import type { Player } from "@pkpkdupr/shared/player";
import { MatchRepository } from "./repositories/MatchRepository";
import { AuthService } from "./services/AuthService";
import { PlayerRatingChartProjectionService } from "./services/PlayerRatingChartProjectionService";
import { getRuntimeWaitUntil } from "./runtime";
import {
  createSessionCalendarSync,
  getEnvGoogleCalendarClient,
  type CalendarSessionSnapshot,
} from "./services/SessionCalendarSync";

export const authService = new AuthService();
export const matchRepository = new MatchRepository({
  onSessionsChanged: (sessionIds) => sessionCalendarSync.syncSessions(sessionIds),
});
export const playerRatingChartProjectionService =
  new PlayerRatingChartProjectionService(matchRepository, authService);
authService.setPlayerRatingChartProjectionRefresher(
  playerRatingChartProjectionService,
);

export const loadActivePlayersById = async () =>
  new Map<string, Player>(
    (await authService.getPublicPlayers()).map((player) => [player.id, player]),
  );

/** 추천 매칭을 시작한 회원이 active가 아니면 기록이 없는 것으로 본다 */
const toLastRecommendedStart = (
  session: ManagedMatchSession,
  activePlayersById: Map<string, Player>,
): LastRecommendedStart | null => {
  const record = session.lastRecommendedStart;
  const player = record ? activePlayersById.get(record.playerId) : undefined;
  return record && player
    ? {
        playerId: player.id,
        username: player.username,
        startedAt: record.startedAt,
      }
    : null;
};

/** 참여자는 active 회원만 남긴다(inactive로 바뀐 참여자 행은 응답에서 뺀다) */
export const toMatchSessionDetail = (
  session: ManagedMatchSession,
  activePlayersById: Map<string, Player>,
  now: Date,
): MatchSessionDetail => {
  const dateKey = toKstDateKey(session.date);
  const participants = session.participantIds.flatMap(
    (playerId): MatchSessionMember[] => {
      const player = activePlayersById.get(playerId);
      return player
        ? [
            {
              id: player.id,
              username: player.username,
              avatarUrl: player.avatarUrl,
              gender: player.gender,
              duprRating: player.duprRating,
              isGuest: player.isGuest,
            },
          ]
        : [];
    },
  );
  return {
    id: session.id,
    name: session.name,
    kind: session.kind,
    date: session.date,
    location: session.location,
    dateKey,
    startTime: session.startTime,
    endTime: session.endTime,
    completedAt: session.completedAt,
    lastRecommendedStart: toLastRecommendedStart(session, activePlayersById),
    isToday: isSessionOnToday(session, now),
    participants,
    matchCount: session.matchCount,
    ...(session.kind === "tournament"
      ? {
          placementMethod: session.placementMethod,
          placementsOverridden: session.placementsOverridden,
        }
      : {}),
  };
};

/** 날짜 키 오름차순, 같은 날은 정기 세션 먼저 */
export const compareSessionDetailsByDay = (
  a: Pick<MatchSessionDetail, "dateKey" | "kind">,
  b: Pick<MatchSessionDetail, "dateKey" | "kind">,
) =>
  a.dateKey.localeCompare(b.dateKey) ||
  Number(b.kind === "regular") - Number(a.kind === "regular");

/** 대회 세션 상세에 최종 순위를 붙인다(입력 전이면 빈 배열). 대회가 아닌 세션은 그대로 둔다 */
export const attachTournamentPlacements = async <T extends MatchSessionDetail>(
  details: T[],
): Promise<T[]> => {
  const tournamentIds = details
    .filter((detail) => detail.kind === "tournament")
    .map((detail) => detail.id);
  if (!tournamentIds.length) return details;
  const placementsBySession =
    await matchRepository.findTournamentPlacements(tournamentIds);
  return details.map((detail) =>
    detail.kind === "tournament"
      ? { ...detail, placements: placementsBySession.get(detail.id) ?? [] }
      : detail,
  );
};

/** 세션 상세를 만든다. 없으면 undefined. withPlacements가 false면 대회 순위를 읽지 않는다 */
export const loadMatchSessionDetail = async (
  sessionId: string,
  now: Date,
  { withPlacements = true }: { withPlacements?: boolean } = {},
): Promise<MatchSessionDetail | undefined> => {
  const [session, activePlayersById] = await Promise.all([
    matchRepository.findSessionById(sessionId),
    loadActivePlayersById(),
  ]);
  if (!session) return undefined;
  const detail = toMatchSessionDetail(session, activePlayersById, now);
  return withPlacements
    ? (await attachTournamentPlacements([detail]))[0]
    : detail;
};

/**
 * 다가오는 세션(끝나기 전 오늘·미래 세션, getSessionEndsAt 기준)을 시각 오름차순으로 돌려준다.
 * 전날 시작해 자정을 넘긴 회원 세션도 끝나기 전까지 들어가도록 전날부터 읽고 끝 시각으로 거른다.
 * 정리가 best-effort라 만료됐지만 아직 남은 빈 세션도 빼고, 경기가 있어 만료 후에도 남은 세션도 넣지 않는다.
 */
export const findUpcomingSessions = async (now: Date) =>
  (
    await matchRepository.findSessionsFromDateKey(
      addKstDays(toKstDateKey(now), -1),
    )
  ).filter(
    (session) => getSessionEndsAt(session.kind, session.date, session) > now,
  );

/**
 * 세션 일정을 동호회 구글 캘린더에 반영한다. 세션 쓰기는 matchRepository의 onSessionsChanged로 들어온다.
 * GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON·GOOGLE_CALENDAR_ID가 없으면 아무것도 하지 않는다.
 */
export const sessionCalendarSync = createSessionCalendarSync({
  getClient: getEnvGoogleCalendarClient,
  getWebAppUrl: () => process.env.WEB_APP_URL,
  waitUntil: getRuntimeWaitUntil(),
  loadSession: async (sessionId): Promise<CalendarSessionSnapshot | undefined> => {
    const detail = await loadMatchSessionDetail(sessionId, new Date(), {
      withPlacements: false,
    });
    return detail
      ? {
          id: detail.id,
          name: detail.name,
          kind: detail.kind,
          location: detail.location,
          dateKey: detail.dateKey,
          startTime: detail.startTime,
          endTime: detail.endTime,
          participants: detail.participants.map((member) => ({
            username: member.username,
            isGuest: member.isGuest,
          })),
        }
      : undefined;
  },
});
