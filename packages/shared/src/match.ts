import type { EarnedAchievement } from "./achievements.js";
import type { Player, PlayerRatingChangeLog } from "./player.js";
import {
  getKstHour,
  REGULAR_SESSION_RATED_FROM_HOUR,
  type MatchSessionKind,
} from "./session.js";
import type { SpecialMatch, SpecialMatchCelebration } from "./specialMatch.js";
import type { TournamentPlacementMethod } from "./tournament.js";

export const matchTypeValues = [
  "singles",
  "unrestricted-singles",
  "mixed-doubles",
  "men-doubles",
  "women-doubles",
  "unrestricted-doubles",
] as const;

export type MatchType = (typeof matchTypeValues)[number];

export const singlesMatchTypeValues = [
  "singles",
  "unrestricted-singles",
] as const satisfies MatchType[];

export const doublesMatchTypeValues = [
  "mixed-doubles",
  "men-doubles",
  "women-doubles",
  "unrestricted-doubles",
] as const satisfies MatchType[];

export const matchTopLevelTypeValues = ["singles", "doubles"] as const;

export type MatchTopLevelType = (typeof matchTopLevelTypeValues)[number];

export const matchTypeLabels: Record<MatchType, string> = {
  singles: "Singles",
  "unrestricted-singles": "Unrestricted Singles",
  "mixed-doubles": "Mixed Doubles",
  "men-doubles": "Men Doubles",
  "women-doubles": "Women Doubles",
  "unrestricted-doubles": "Unrestricted",
};

export const matchTopLevelTypeLabels: Record<MatchTopLevelType, string> = {
  singles: "Singles",
  doubles: "Doubles",
};

export const isSinglesMatchType = (
  matchType: MatchType,
): matchType is (typeof singlesMatchTypeValues)[number] =>
  singlesMatchTypeValues.includes(
    matchType as (typeof singlesMatchTypeValues)[number],
  );

export const isDoublesMatchType = (
  matchType: MatchType,
): matchType is (typeof doublesMatchTypeValues)[number] =>
  doublesMatchTypeValues.includes(
    matchType as (typeof doublesMatchTypeValues)[number],
  );

export const getMatchTopLevelType = (
  matchType: MatchType,
): MatchTopLevelType => (isSinglesMatchType(matchType) ? "singles" : "doubles");

export const matchSourceValues = [
  "player_created",
  "admin_created",
  "admin_created_result",
] as const;

export type MatchSource = (typeof matchSourceValues)[number];

export const matchSourceLabels: Record<MatchSource, string> = {
  player_created: "일반 생성",
  admin_created: "관리자 예정 경기",
  admin_created_result: "관리자 입력",
};

/** 경기 하나에 기록하는 점수 개수. 경기는 단판만 지원한다 */
export const MATCH_SCORE_COUNT = 1;

/**
 * 경기 상태. scheduled는 대회 대진 예정 경기(점수 없음, 시작 전), created는 점수 없는 진행 중 경기다
 */
export type MatchStatus = "scheduled" | "created" | "completed" | "cancelled";

/** 회원이 기록을 고칠 수 있는 기간(경기 시작 시각 기준) */
export const MATCH_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 경기 시작 후 24시간 이내(시작 전 포함)면 true */
export const isWithinMatchEditWindow = (
  matchStartsAt: Date,
  now: Date = new Date(),
): boolean => now.getTime() - matchStartsAt.getTime() <= MATCH_EDIT_WINDOW_MS;

/** 점수가 아직 없는 진행 중 경기(status "created")면 true */
export const isMatchInProgress = (match: Pick<Match, "status">): boolean =>
  match.status === "created";

export interface Team {
  id: string;
  name: string;
  players: Player[];
}

/** 한 세트/게임의 상세 스코어 기록 */
export interface MatchScore {
  scoreA: number;
  scoreB: number;
}

export interface Session {
  id: string;
  name?: string;
  date: Date;
  location: string;
  /** 경기 응답에는 항상 있다. 세션을 새로 만드는 입력에서는 생략할 수 있다 */
  kind?: MatchSessionKind;
  /** 시작·종료 시각("HH:MM", KST). 시각 없는 세션은 생략하거나 null */
  startTime?: string | null;
  endTime?: string | null;
}

export interface ManagedMatchSession {
  id: string;
  name: string;
  date: Date;
  location: string;
  participantIds: string[];
  matchCount: number;
  /** 정기·회원·대회. 정기 세션만 날짜당 하나다 */
  kind: MatchSessionKind;
  /**
   * 서버가 자동으로 만든 정기 세션(매일 예약 작업·다가오는 세션 조회·경기 기록·정기 쉬는 날 해제)이면 true.
   * 관리자가 직접 만든 정기 세션과 다른 종류는 false다. 자동 정기 세션은 종류를 바꿀 수 없고, 지우면 그 날짜가 정기 쉬는 날이 된다
   */
  autoCreated: boolean;
  /** 시작·종료 시각("HH:MM", KST). 정기 세션은 18:00~21:00, 시각 없이 만든 세션은 null */
  startTime: string | null;
  endTime: string | null;
  /** 회원이 세션을 완료한 시각. 완료 전이면 null */
  completedAt: Date | null;
  /**
   * 이 세션에서 마지막으로 추천 매칭을 시작한 회원과 시각(그때 만든 경기의 matchStartsAt). 시작한 적 없으면 null.
   * 저장소는 항상 채우고, 없으면 기록이 없는 것으로 본다
   */
  lastRecommendedStart?: { playerId: string; startedAt: Date } | null;
  /** 대회 순위 방식. 대회가 아닌 세션도 값이 있다(기본 manual) */
  placementMethod: TournamentPlacementMethod;
  /** 관리자가 PUT placements로 순위를 저장했으면 true. PATCH로 placementMethod를 보내면 false가 된다 */
  placementsOverridden: boolean;
  /** 회원 세션의 정원(게스트 포함 참여자 수). null이면 제한 없음. 회원 세션이 아니면 null */
  capacity: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MatchSessionParticipant {
  id: string;
  username: string;
  avatarUrl?: string;
}

/** 새로 저장하는 점수 목록을 검증한다. 점수는 정확히 MATCH_SCORE_COUNT개여야 한다. */
export const validateMatchScores = (scores: MatchScore[]) => {
  if (scores.length !== MATCH_SCORE_COUNT) {
    throw new Error(`스코어는 ${MATCH_SCORE_COUNT}개만 입력할 수 있습니다.`);
  }
};

/** 한 경기를 이기는 최소 점수(11점제). 이긴 팀 점수가 이보다 낮게 끝나는 경기는 없다 */
export const MATCH_WIN_MIN_SCORE = 11;

/** 11점제 듀스 상한. 14:14에서 다음 점수를 낸 팀이 15점으로 이긴다 */
export const MATCH_DEUCE_CAP_SCORE = 15;

/**
 * 이긴 팀 점수가 MATCH_WIN_MIN_SCORE 미만이면 true.
 * 회원이 넣는 점수(기록·첫 점수·수정)는 서버가 400으로 거절하고, 관리자 정정·일괄 등록은 받는다.
 */
export const isMatchScoreBelowWinMinimum = (score: MatchScore): boolean =>
  Math.max(score.scoreA, score.scoreB) < MATCH_WIN_MIN_SCORE;

/**
 * 11점제 규칙(11점, 듀스는 2점 차, 15점 상한)으로 끝나는 점수면 true.
 * 11:0~11:9, 12:10, 13:11, 14:12, 15:13, 15:14만 해당한다(팀 순서 무관).
 * false인 점수(11:10, 13:10, 16:14, 15·21점제 대회 점수 등)도 저장은 되고, 웹이 저장 전에 한 번 확인한다.
 */
export const isStandardMatchScore = (score: MatchScore): boolean => {
  const winnerScore = Math.max(score.scoreA, score.scoreB);
  const loserScore = Math.min(score.scoreA, score.scoreB);
  if (
    !Number.isInteger(winnerScore) ||
    !Number.isInteger(loserScore) ||
    loserScore < 0
  ) {
    return false;
  }
  if (winnerScore < MATCH_WIN_MIN_SCORE || winnerScore > MATCH_DEUCE_CAP_SCORE) {
    return false;
  }
  if (winnerScore === MATCH_WIN_MIN_SCORE) {
    // 10:10부터는 듀스라 11:10으로 끝나지 않는다
    return loserScore <= MATCH_WIN_MIN_SCORE - 2;
  }
  return (
    winnerScore - loserScore === 2 ||
    // 14:14에서는 2점 차 없이 다음 점수로 끝난다
    (winnerScore === MATCH_DEUCE_CAP_SCORE && winnerScore - loserScore === 1)
  );
};

/**
 * 경기 기록 시각. 완료 경기는 점수를 입력한 completedAt, 그 밖은 matchStartsAt.
 * 경기 목록 정렬(최신 입력이 위)과 경기 줄 시각 표시 기준이다.
 */
export const getMatchRecordedAt = <T extends Date | string>(match: {
  matchStartsAt: T;
  completedAt: T | null;
}): T => match.completedAt ?? match.matchStartsAt;

/** 기록 시각(getMatchRecordedAt) 최신순, 같으면 id 내림차순. JSON 응답(문자열 시각)에도 쓴다 */
export const compareMatchesByRecordedAtDesc = (
  a: { id: string; matchStartsAt: Date | string; completedAt: Date | string | null },
  b: { id: string; matchStartsAt: Date | string; completedAt: Date | string | null },
): number =>
  new Date(getMatchRecordedAt(b)).getTime() -
    new Date(getMatchRecordedAt(a)).getTime() || b.id.localeCompare(a.id);

/**
 * 점수를 넣거나 고칠 수 있는 경기면 true. 회원 누구나 가능하며
 * 취소 아님 · 시작 후 24시간 이내(isWithinMatchEditWindow)일 때
 */
export const isMatchRecordEditable = (
  match: Pick<Match, "status" | "matchStartsAt">,
  now: Date = new Date(),
): boolean =>
  match.status !== "cancelled" &&
  isWithinMatchEditWindow(match.matchStartsAt, now);

/**
 * 회원이 지울 수 있는 경기면 true. 회원 누구나 가능하며
 * 수정 가능 조건(취소 아님 · 시작 후 24시간 이내)에 더해
 * 이미 시작했고(시작 시각 ≤ now) 완료되지 않은 관리자 예정 경기가 아닐 때
 */
export const isMatchRecordDeletable = (
  match: Pick<Match, "status" | "matchStartsAt" | "source">,
  now: Date = new Date(),
): boolean =>
  isMatchRecordEditable(match, now) &&
  match.matchStartsAt.getTime() <= now.getTime() &&
  (match.source !== "admin_created" || match.status === "completed");

/**
 * 이긴 팀 index. 이긴 게임 수로 정하고, 같으면 총점으로 정한다.
 * 점수가 없거나 총점까지 같으면 null이다.
 */
export const getWinningTeamIndex = (match: {
  scores?: readonly MatchScore[] | null;
}): 0 | 1 | null => {
  if (!match.scores?.length) return null;

  const setWins = match.scores.reduce<[number, number]>(
    ([teamA, teamB], score) => [
      teamA + Number(score.scoreA > score.scoreB),
      teamB + Number(score.scoreB > score.scoreA),
    ],
    [0, 0],
  );
  if (setWins[0] !== setWins[1]) return setWins[0] > setWins[1] ? 0 : 1;

  const points = match.scores.reduce<[number, number]>(
    ([teamA, teamB], score) => [teamA + score.scoreA, teamB + score.scoreB],
    [0, 0],
  );
  if (points[0] === points[1]) return null;
  return points[0] > points[1] ? 0 : 1;
};

export interface Match {
  id: string;
  type: MatchType;
  source: MatchSource;
  creatorPlayerId: string;
  name?: string;
  session?: Session;
  status: MatchStatus;
  teams: [Team, Team];
  scores?: MatchScore[];
  /** 마지막으로 기록·수정한 참가자와 시각 */
  resultSubmittedByPlayerId: string | null;
  resultSubmittedAt: Date | null;
  location: string;
  courtName?: string;
  matchStartsAt: Date;
  createdAt: Date;
  completedAt: Date | null;
  updatedAt: Date;
  /**
   * 평점 미반영 경기면 true. 기록·시작 때 resolveMatchRatingExcluded로 정한다(게스트가 끼면 미반영, 대회·정기 20시 이후면 반영,
   * 그 밖은 회원 선택 rated). 평점에 직접 묶인 것(평점·평점 이력, 비활동 감쇠 직전 경기, 순위 변동 기준 세션,
   * 평점 업적 복식 경기 수, 도전자)에서만 빠지고 연승·업적·통계·lastPlayedAt에는 센다.
   * completed 뒤에는 게스트가 나중에 정회원이 돼도, 회원 수정으로 참가자가 바뀌어도 유지되고, 수정으로 게스트가 새로 들어오면 true가 된다
   * (resolveRatingExcludedAfterEdit).
   */
  ratingExcluded: boolean;
  /** 대회 대진 라운드(1부터). 관리자가 대진으로 만든 경기만 숫자이고 그 밖은 null(오래된 픽스처는 생략될 수 있음) */
  round?: number | null;
  /**
   * 경기 시작 때 판정해 저장한 특수 매치(회원이 기록·시작한 경기만, 관리자 생성·일괄 등록·대진 경기는 null). 유형 없는 경기도 null
   * (오래된 픽스처는 생략될 수 있음)
   */
  specialMatch?: SpecialMatch | null;
}

/** 팀에 게스트가 한 명이라도 있으면 true. 평점 반영 판정(getMatchRatingLockReason)에 쓴다 */
export const hasGuestPlayer = (
  teams: readonly { players: readonly Pick<Player, "isGuest">[] }[],
): boolean =>
  teams.some((team) => team.players.some((player) => player.isGuest));

/** 회원 선택과 상관없이 평점 반영 여부가 정해지는 이유. guest=미반영 고정, tournament·regular_evening=반영 고정 */
export type MatchRatingLockReason = "guest" | "tournament" | "regular_evening";

export interface MatchRatingRuleInput {
  /** 팀에 게스트가 있는지(hasGuestPlayer) */
  hasGuest: boolean;
  /** 경기가 묶이는(묶인) 세션의 종류. 세션 없이 저장되면 null */
  sessionKind: MatchSessionKind | null;
  /** 시작 시각. 직접 기록은 기록 시각 */
  startsAt: Date;
}

/**
 * 평점 반영 고정 이유. 게스트 → 대회 세션 → 정기 세션이면서 20:00 KST 이후 시작 순서로 먼저 맞는 것이다.
 * 고정이 아니면 null(회원이 고른다)
 */
export const getMatchRatingLockReason = ({
  hasGuest,
  sessionKind,
  startsAt,
}: MatchRatingRuleInput): MatchRatingLockReason | null => {
  if (hasGuest) return "guest";
  if (sessionKind === "tournament") return "tournament";
  // 정기 세션 묶기는 22:00 전까지만 되므로 시작 시만 보면 된다
  if (
    sessionKind === "regular" &&
    getKstHour(startsAt) >= REGULAR_SESSION_RATED_FROM_HOUR
  ) {
    return "regular_evening";
  }
  return null;
};

/** 저장할 ratingExcluded. 고정 이유가 있으면 그 값(guest면 true, 그 밖은 false), 없으면 rated !== true */
export const resolveMatchRatingExcluded = (
  input: MatchRatingRuleInput & { rated?: boolean },
): boolean => {
  const lockReason = getMatchRatingLockReason(input);
  if (lockReason === "guest") return true;
  if (lockReason) return false;
  return input.rated !== true;
};

/**
 * 경기 기록 수정(PUT /api/matches/:matchId) 저장 뒤의 ratingExcluded. next의 세션 종류·시각은 저장 뒤 경기 값이다.
 * - 이미 completed: 기존 true를 유지하고, 수정 후 팀 구성에 게스트가 있으면 true다.
 * - 처음 completed가 됨(첫 점수): 시작 때 저장한 값을 회원 선택으로 보고 고정 규칙을 다시 적용한다.
 */
export const resolveRatingExcludedAfterEdit = (
  existing: Pick<Match, "status" | "ratingExcluded">,
  next: {
    teams: readonly { players: readonly Pick<Player, "isGuest">[] }[];
    sessionKind: MatchSessionKind | null;
    matchStartsAt: Date;
  },
): boolean => {
  const hasGuest = hasGuestPlayer(next.teams);
  if (existing.status === "completed") {
    return existing.ratingExcluded || hasGuest;
  }
  return resolveMatchRatingExcluded({
    hasGuest,
    sessionKind: next.sessionKind,
    startsAt: next.matchStartsAt,
    rated: !existing.ratingExcluded,
  });
};

/** 수정 기록에서 비교하는 경기 항목 */
export type MatchEditField =
  | "scores"
  | "players"
  | "type"
  | "session"
  | "matchStartsAt"
  | "location"
  | "name"
  | "ratingExcluded";

/**
 * 수정 전·후 경기에서 바뀐 항목. 서버는 빈 배열이면 수정 기록을 남기지 않고, 어드민은 "바뀐 것"으로 보인다.
 * JSON 스냅샷도 받도록 날짜는 문자열이어도 된다.
 */
export const getMatchEditFields = (before: Match, after: Match): MatchEditField[] => {
  // 팀 순서는 보고 팀 안 선수 순서는 보지 않는다
  const teamPlayerIds = (match: Match) =>
    match.teams
      .map((team) =>
        team.players
          .map((player) => player.id)
          .sort()
          .join(","),
      )
      .join("|");
  const scores = (match: Match) =>
    (match.scores ?? []).map((score) => `${score.scoreA}:${score.scoreB}`).join(",");
  const changed: Record<MatchEditField, boolean> = {
    scores: scores(before) !== scores(after),
    players: teamPlayerIds(before) !== teamPlayerIds(after),
    type: before.type !== after.type,
    session: (before.session?.id ?? null) !== (after.session?.id ?? null),
    matchStartsAt:
      new Date(before.matchStartsAt).getTime() !== new Date(after.matchStartsAt).getTime(),
    location: before.location !== after.location,
    name: (before.name || null) !== (after.name || null),
    // 오래된 스냅샷은 ratingExcluded가 없을 수 있다
    ratingExcluded: Boolean(before.ratingExcluded) !== Boolean(after.ratingExcluded),
  };
  return (Object.keys(changed) as MatchEditField[]).filter((field) => changed[field]);
};

/** 경기 기록(POST /api/matches)·수정(PUT /api/matches/:matchId) 요청의 한 팀 */
export interface RecordMatchTeamRequest {
  /** "Team A" | "Team B" 표시용. 생략 가능 */
  name?: string;
  playerIds: string[];
}

/** 경기 기록(POST /api/matches)·수정(PUT /api/matches/:matchId) 요청 바디 */
export interface RecordMatchRequest {
  /** 비우거나 생략하면 자동 이름(저장 안 함) */
  name?: string;
  /** 생략하면 서버가 팀 구성으로 추론 */
  type?: MatchType;
  teams: [RecordMatchTeamRequest, RecordMatchTeamRequest];
  location: string;
  /** 단판 점수 1개. 동점 불가 */
  scores: MatchScore[];
  /**
   * POST: 회원 세션(오늘) 안에서 기록할 때 지정(null은 생략과 같음). 정기 세션은 시작 시각 규칙으로 자동 지정되므로 무시된다.
   * PUT: 관리자 전용. 문자열이면 그 세션으로 옮기고 null이면 세션에서 뺀다. 생략하면 그대로. 회원이 보내면 403
   */
  sessionId?: string | null;
  /** PUT 관리자 전용. 경기 시각(ISO). 생략하면 그대로. 완료 경기면 completedAt도 같은 만큼 옮긴다. 회원이 보내면 403 */
  matchStartsAt?: string;
  /** PUT /api/matches/:matchId 전용. 마지막으로 본 updatedAt(ISO). 서버 값과 다르면 409 */
  expectedUpdatedAt?: string;
  /**
   * POST 전용. true면 평점 반영, 생략·false면 미반영(고정 규칙 getMatchRatingLockReason이 우선, 정기 세션 20시 판정은 기록 시각).
   * PUT은 무시한다(저장 뒤 회원은 반영 여부를 바꿀 수 없다)
   */
  rated?: boolean;
  /**
   * PUT 관리자 전용. 평점 미반영이면 true. 보내면 고정 규칙(대회·정기 20시 이후)보다 우선하고, 수정 뒤 팀에 게스트가 있는데 false면 400.
   * 생략하면 수정 규칙(resolveRatingExcludedAfterEdit)대로. 회원이 보내면 403
   */
  ratingExcluded?: boolean;
}

/** POST /api/admin/match-sessions/:sessionId/bracket-matches 요청. 대회 세션에 점수 없는 예정 경기(대진) 하나를 만든다 */
export interface AdminCreateBracketMatchRequest {
  /** 1 이상 정수 */
  round: number;
  /** 1:1이면 단식, 2:2면 복식(유형은 서버가 추론) */
  teams: [RecordMatchTeamRequest, RecordMatchTeamRequest];
}

/** 대진 라운드로 쓸 수 있는 값(1 이상 정수)이면 true */
export const isValidBracketRound = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

/** GET /api/admin/match-deletion-logs 항목 */
export interface AdminMatchDeletionLog {
  id: string;
  matchId: string;
  deletedAt: Date;
  deletedByPlayerId: string;
  /** 지운 회원의 지금 아이디. 회원이 없어졌으면 null */
  deletedByUsername: string | null;
  deletedByAdmin: boolean;
  /** 지운 시점의 경기 전체(스냅샷) */
  match: Match;
}

/** GET /api/admin/match-deletion-logs 응답. 지운 시각 내림차순 */
export interface AdminMatchDeletionLogsResponse {
  logs: AdminMatchDeletionLog[];
}

/** GET /api/admin/match-edit-logs 항목. 이미 완료된 경기를 PUT /api/matches/:matchId로 고친 기록이다 */
export interface AdminMatchEditLog {
  id: string;
  matchId: string;
  editedAt: Date;
  editedByPlayerId: string;
  /** 고친 회원의 지금 아이디. 회원이 없어졌으면 null */
  editedByUsername: string | null;
  editedByAdmin: boolean;
  /** 고치기 전 경기 전체(스냅샷) */
  before: Match;
  /** 고친 직후 경기 전체(스냅샷). 그 뒤 또 고쳤거나 지웠으면 지금 경기와 다를 수 있다 */
  after: Match;
}

/** GET /api/admin/match-edit-logs 응답. 고친 시각 내림차순 */
export interface AdminMatchEditLogsResponse {
  logs: AdminMatchEditLog[];
}

/** POST /api/admin/matches/batch의 경기 한 개 */
export interface AdminBatchMatchItemRequest {
  name?: string;
  type: MatchType;
  teams: [RecordMatchTeamRequest, RecordMatchTeamRequest];
  location: string;
  courtName?: string;
  /** 생략하면 지금 */
  matchStartsAt?: string;
  scores: MatchScore[];
}

/** POST /api/admin/matches/batch 요청 */
export interface AdminBatchMatchRequest {
  /** 기존 세션에 넣을 때. 선수들은 그 세션 참여자로 들어간다 */
  sessionId?: string;
  matches: AdminBatchMatchItemRequest[];
  /** 요청의 모든 경기를 평점 미반영으로 넣으면 true. 생략·false면 반영. 게스트가 낀 경기는 값과 상관없이 미반영 */
  ratingExcluded?: boolean;
}

/** POST /api/admin/matches/batch 응답(201) */
export interface AdminBatchMatchResponse {
  matches: Match[];
  createdCount: number;
  completedMatchCount: number;
  changedPlayerCount: number;
  ratingChangeLogs: PlayerRatingChangeLog[];
}

/** POST /api/matches/start 요청. 세션과 상관없이 점수 없는 진행 중 경기를 시작한다 */
export interface StartMatchRequest {
  teams: [RecordMatchTeamRequest, RecordMatchTeamRequest];
  /** 원래 경기의 세션(한 판 더) 또는 지금 세션. 오늘 세션일 때만 그 세션에 넣는다 */
  sessionId?: string;
  /** 생략하면 팀 구성으로 추론 */
  type?: MatchType;
  /** 생략하면 세션 장소, 세션도 없으면 기본 장소 */
  location?: string;
  /** true면 평점 반영, 생략·false면 미반영(고정 규칙 getMatchRatingLockReason이 우선). 한 판 더는 원래 경기의 반영 여부를 보낸다 */
  rated?: boolean;
}

/** GET /api/matches/in-progress 응답 */
export interface InProgressMatchesResponse {
  matches: Match[];
  /**
   * 진행 중 경기 참가자 중 지금 연승이 WIN_STREAK_MIN 이상인 정회원의 연승 수(선수 id → 연승).
   * 랭킹 `winStreak`과 같은 규칙이고, 없거나 랭킹 원천을 못 읽으면 빈 객체
   */
  winStreaks: Record<string, number>;
}

/** GET /api/matches/:matchId 응답 */
export type MatchDetailResponse = Match & {
  ratingChanges: PlayerRatingChangeLog[];
  /**
   * 이 경기로 참가자 전원이 받은 업적(지금 계산 기준, 세션 리포트 achievements와 같은 규칙).
   * 완료 경기가 아니거나 없으면 빈 배열
   */
  achievements: EarnedAchievement[];
};

/** 기록·수정 응답. 경기와 평점 변화는 GET /api/matches/:matchId 응답과 같다 */
export type RecordedMatchResponse = Match & {
  ratingChanges: PlayerRatingChangeLog[];
  /** 이 저장으로 참가자 전원이 새로 받은 업적. 없으면 빈 배열 */
  newAchievements: EarnedAchievement[];
  /** 새 업적을 받은 참가자별 지금 업적 점수 합(새 업적 포함). 새 업적이 없으면 빈 객체 */
  achievementPoints: Record<string, number>;
  /** 특수 매치 결과가 이 저장으로 처음 라이벌전 승리·연승 저지·최강자전 승리로 정해졌을 때의 큰 연출 데이터. 그 밖은 null */
  specialMatchCelebration: SpecialMatchCelebration | null;
};
