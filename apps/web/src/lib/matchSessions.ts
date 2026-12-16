import type {
  StartRecommendedMatchesRequest,
  StartRecommendedMatchesResponse,
} from "@pkpkdupr/shared/matchmaking";
import type { PlayerInfo } from "@/hooks/usePlayers";
import type {
  AddMatchSessionGuestRequest,
  AddMatchSessionParticipantRequest,
  CreateMatchSessionRequest,
  UpdateMatchSessionRequest,
  LastRecommendedStart,
  MatchSessionDetail,
  TodayMatchSessionsResponse,
  UpcomingMatchSessionsResponse,
} from "@pkpkdupr/shared/session";
import { isRegularSessionTime } from "@pkpkdupr/shared/session";
import type {
  SpecialMatch,
  SpecialMatchPreviewResponse,
} from "@pkpkdupr/shared/specialMatch";
import { apiFetch } from "@/lib/api";
import { RequestError } from "@/lib/rankings";
import type { MatchInfo } from "@/types/match";

/** JSON 응답 형태(날짜는 문자열) */
export type MatchSessionDetailInfo = Omit<
  MatchSessionDetail,
  "date" | "completedAt" | "lastRecommendedStart"
> & {
  date: string;
  completedAt: string | null;
  lastRecommendedStart:
    | (Omit<LastRecommendedStart, "startedAt"> & { startedAt: string })
    | null;
};

export type TodayMatchSessionsInfo = Omit<
  TodayMatchSessionsResponse,
  "sessions"
> & {
  sessions: MatchSessionDetailInfo[];
};

export type UpcomingMatchSessionsInfo = Omit<
  UpcomingMatchSessionsResponse,
  "sessions"
> & {
  sessions: MatchSessionDetailInfo[];
};

const requestJson = async <T>(
  path: string,
  fallbackMessage: string,
  init?: RequestInit,
): Promise<T> => {
  const res = await apiFetch(path, init);
  if (!res.ok) {
    const errorData = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    // 상태 코드로 구분하는 호출부(세션 링크 자동 참여의 409·403)가 있어 RequestError로 던진다. 메시지는 그대로다
    throw new RequestError(errorData.error || fallbackMessage, res.status);
  }

  return (await res.json().catch(() => null)) as T;
};

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

const sessionPath = (sessionId: string) =>
  `/api/match-sessions/${encodeURIComponent(sessionId)}`;

export const fetchTodayMatchSessions = () =>
  requestJson<TodayMatchSessionsInfo>(
    "/api/match-sessions/today",
    "오늘 세션을 불러오지 못했어요.",
  );

/** 만료 전인 오늘·미래 세션. 조회할 때 서버가 다음 정기 회차를 미리 만든다 */
export const fetchUpcomingMatchSessions = () =>
  requestJson<UpcomingMatchSessionsInfo>(
    "/api/match-sessions/upcoming",
    "다가오는 세션을 불러오지 못했어요.",
  );

export const fetchMatchSession = (sessionId: string) =>
  requestJson<MatchSessionDetailInfo>(
    sessionPath(sessionId),
    "세션 정보를 불러오지 못했어요.",
  );

/** 오늘 정기 세션을 연다. 이미 있으면 서버가 기존 세션을 돌려준다 */
export const openTodayRegularSession = () =>
  requestJson<MatchSessionDetailInfo>(
    "/api/match-sessions/regular/today",
    "정기 세션을 열지 못했어요.",
    jsonInit("POST"),
  );

/** body.dateKey를 생략하면 오늘 세션을 만든다 */
export const createMatchSession = (body: CreateMatchSessionRequest) =>
  requestJson<MatchSessionDetailInfo>(
    "/api/match-sessions",
    "세션을 만들지 못했어요.",
    jsonInit("POST", body),
  );

/** 회원 세션을 고친다(PATCH /api/match-sessions/:sessionId). 생략한 필드는 그대로 둔다 */
export const updateMatchSession = (
  sessionId: string,
  body: UpdateMatchSessionRequest,
) =>
  requestJson<MatchSessionDetailInfo>(
    sessionPath(sessionId),
    "세션을 고치지 못했어요.",
    jsonInit("PATCH", body),
  );

export const addMatchSessionParticipant = async (
  sessionId: string,
  playerId: string,
) => {
  const body: AddMatchSessionParticipantRequest = { playerId };
  await requestJson<unknown>(
    `${sessionPath(sessionId)}/participants`,
    "참여자를 추가하지 못했어요.",
    jsonInit("POST", body),
  );
};

/** 세션을 완료한다(POST /api/match-sessions/:sessionId/complete). 응답은 완료 시각을 담은 세션 */
export const completeMatchSession = (sessionId: string) =>
  requestJson<MatchSessionDetailInfo>(
    `${sessionPath(sessionId)}/complete`,
    "세션을 완료하지 못했어요.",
    jsonInit("POST"),
  );

/** JSON 응답 형태의 게스트(날짜는 문자열) */
export type GuestPlayerInfo = PlayerInfo;

/** 그 아이디로 게스트를 만들고 세션 참여자로 넣는다. 이미 있는 아이디(409)는 고정 문구로 알린다 */
export const addMatchSessionGuest = async (
  sessionId: string,
  username: string,
): Promise<GuestPlayerInfo> => {
  const body: AddMatchSessionGuestRequest = { username };
  const res = await apiFetch(
    `${sessionPath(sessionId)}/guests`,
    jsonInit("POST", body),
  );
  if (res.status === 409) {
    throw new Error("이미 있는 아이디예요.");
  }
  if (!res.ok) {
    const errorData = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(errorData.error || "게스트를 추가하지 못했어요.");
  }
  return (await res.json()) as GuestPlayerInfo;
};

export const removeMatchSessionParticipant = async (
  sessionId: string,
  playerId: string,
) => {
  await requestJson<unknown>(
    `${sessionPath(sessionId)}/participants/${encodeURIComponent(playerId)}`,
    "참여를 취소하지 못했어요.",
    jsonInit("DELETE"),
  );
};

/** JSON 응답 형태(경기 날짜는 문자열) */
export type StartRecommendedMatchesInfo = Omit<
  StartRecommendedMatchesResponse,
  "matches"
> & {
  matches: MatchInfo[];
};

/** 대기자 중 excludedPlayerIds를 뺀 사람으로 추천을 계산해 빈 코트만큼 진행 중 경기를 바로 시작한다 */
export const startRecommendedMatches = (
  sessionId: string,
  excludedPlayerIds: readonly string[],
  rated: boolean,
) => {
  const body: StartRecommendedMatchesRequest = {
    excludedPlayerIds: [...excludedPlayerIds],
    rated,
  };
  return requestJson<StartRecommendedMatchesInfo>(
    `${sessionPath(sessionId)}/recommended-matches`,
    "경기를 시작하지 못했어요.",
    jsonInit("POST", body),
  );
};

/** 세션의 경기 전부(진행 중 경기 포함) */
export const fetchSessionMatches = (sessionId: string) =>
  requestJson<MatchInfo[]>(
    `${sessionPath(sessionId)}/matches`,
    "세션 경기를 불러오지 못했어요.",
  );

const SESSION_KIND_SHORT_LABELS: Record<MatchSessionDetailInfo["kind"], string> = {
  regular: "정기",
  custom: "회원",
  tournament: "대회",
};

/** 세션 블루 카드 칩의 짧은 종류 이름 */
export const getSessionKindShortLabel = (kind: MatchSessionDetailInfo["kind"]) =>
  SESSION_KIND_SHORT_LABELS[kind];

/** 세션 종류 칩 문구 */
export const getSessionKindLabel = (kind: MatchSessionDetailInfo["kind"]) =>
  `${getSessionKindShortLabel(kind)} 세션`;

export const isSessionParticipant = (
  session: Pick<MatchSessionDetailInfo, "participants">,
  playerId: string | undefined,
) =>
  !!playerId &&
  session.participants.some((participant) => participant.id === playerId);

/**
 * 경기 기록 멤버 목록에서 먼저 보여 줄 오늘 세션 멤버 id(나 제외).
 * 내가 참여한 오늘 세션만 본다. 정기 세션은 월·목 18~22시(KST) 동안만, 회원 세션은 그날 하루 적용한다.
 */
export const getPrioritySessionMemberIds = (
  sessions: Pick<
    MatchSessionDetailInfo,
    "kind" | "isToday" | "participants"
  >[],
  playerId: string | undefined,
  now: Date = new Date(),
): Set<string> =>
  new Set(
    sessions
      .filter(
        (session) =>
          session.isToday &&
          isSessionParticipant(session, playerId) &&
          (session.kind !== "regular" || isRegularSessionTime(now)),
      )
      .flatMap((session) =>
        session.participants
          .map((participant) => participant.id)
          .filter((id) => id !== playerId),
      ),
  );

/** 기록 시트 팀 구성의 특수 매치 미리보기(GET /api/special-match-preview). 저장 없이 서버가 판정한다 */
export const fetchSpecialMatchPreview = async (
  teams: readonly [readonly string[], readonly string[]],
  sessionId: string | undefined,
  rated: boolean,
): Promise<SpecialMatch | null> => {
  const params = new URLSearchParams({
    teamA: teams[0].join(","),
    teamB: teams[1].join(","),
    rated: String(rated),
  });
  if (sessionId) params.set("sessionId", sessionId);
  const response = await requestJson<SpecialMatchPreviewResponse>(
    `/api/special-match-preview?${params}`,
    "특수 매치를 미리 보지 못했어요.",
  );
  return response.specialMatch;
};
