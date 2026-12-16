import type {
  ManagedMatchSession,
  MatchSessionParticipant,
  MatchType,
  RecordMatchTeamRequest,
} from "./match.js";
import type { PublicPlayerDupr } from "./player.js";
import type {
  TournamentPlacement,
  TournamentPlacementMethod,
  TournamentRatingRiseEntry,
} from "./tournament.js";

/** 정기 세션 요일(KST, 0=일요일). 월·목 */
export const REGULAR_SESSION_WEEKDAYS: readonly number[] = [1, 4];
/** 정기 세션 시작 시각(KST 시) */
export const REGULAR_SESSION_START_HOUR = 18;
/** 정기 세션 종료 시각(KST 시). 화면·캘린더의 끝 시각이다 */
export const REGULAR_SESSION_END_HOUR = 21;
/** 정기 세션에서 이 시각(KST 시)부터 시작·기록한 경기는 평점 반영 고정이다 */
export const REGULAR_SESSION_RATED_FROM_HOUR = 20;
/** 세션 종료 몇 분 전부터 회원이 세션을 완료할 수 있는지 */
export const SESSION_COMPLETE_LEAD_MINUTES = 10;
/** 세션이 종료 몇 시간 뒤 자동 완료되는지. 그 전까지 LIVE와 세션 완료 바가 남는다 */
export const SESSION_AUTO_COMPLETE_DELAY_HOURS = 1;
/**
 * 정기 세션이 자동 완료되는 시각(KST 시). 종료 1시간 뒤다.
 * 정기 시간대 경기 묶기(isRegularSessionTime)와 오늘 정기 세션 만들기(canOpenRegularSession)도 이 시각 전까지다
 */
export const REGULAR_SESSION_AUTO_COMPLETE_HOUR =
  REGULAR_SESSION_END_HOUR + SESSION_AUTO_COMPLETE_DELAY_HOURS;
export const REGULAR_SESSION_LOCATION = "야탑초등학교";
/** 경기 기록·세션 만들기의 장소 기본값 */
export const DEFAULT_MATCH_LOCATION = REGULAR_SESSION_LOCATION;
/** 회원이 만드는 세션의 이름·장소 최대 글자 수(`Array.from(value).length` 기준) */
export const MATCH_SESSION_NAME_MAX_LENGTH = 30;
export const MATCH_SESSION_LOCATION_MAX_LENGTH = 30;

/** 회원 세션 정원(참여자 수, 게스트 포함)의 하한. 복식 한 판을 할 수 있는 인원이다 */
export const MATCH_SESSION_CAPACITY_MIN = 4;
/** 회원 세션 정원의 상한 */
export const MATCH_SESSION_CAPACITY_MAX = 20;
/** 정원이 찬 세션에 참여자·게스트를 더하려 할 때의 409 문구 */
export const SESSION_FULL_MESSAGE = "정원이 찼어요.";

/** 정원 값이 MATCH_SESSION_CAPACITY_MIN~MAX 정수면 true(null은 제한 없음이라 따로 본다) */
export const isValidSessionCapacity = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= MATCH_SESSION_CAPACITY_MIN &&
  value <= MATCH_SESSION_CAPACITY_MAX;

/** 참여 인원 표기. 정원이 있으면 "5/8", 없으면 "5"(뒤에 "명"·"명 참여"를 붙여 쓴다) */
export const formatParticipantCount = (
  count: number,
  capacity: number | null,
): string => (capacity != null ? `${count}/${capacity}` : `${count}`);

/** 정원이 있고 참여자 수가 정원 이상이면 true. 정원보다 많은 참여자(정원 예외 경로·정원을 줄인 경우)도 찬 것이다 */
export const isSessionFull = (session: {
  capacity: number | null;
  participants: readonly unknown[];
}): boolean =>
  session.capacity != null && session.participants.length >= session.capacity;
/** 점수 없는 진행 중 경기가 무효로 삭제되기까지의 시간(시작 시각 기준) */
export const IN_PROGRESS_MATCH_TIMEOUT_MS = 2 * 60 * 60 * 1000;
/** 시작 2시간이 지나 무효가 된 진행 중 경기에 점수를 넣으려 할 때 api·web이 보이는 문구 */
export const EXPIRED_IN_PROGRESS_MATCH_MESSAGE =
  "시작한 지 2시간이 지나 사라진 경기예요";

/** 세션 종류: 정기(regular)·회원(custom)·대회(tournament) */
export type MatchSessionKind = "regular" | "custom" | "tournament";

export const MATCH_SESSION_KINDS: readonly MatchSessionKind[] = [
  "regular",
  "custom",
  "tournament",
];

export const isMatchSessionKind = (value: unknown): value is MatchSessionKind =>
  typeof value === "string" &&
  (MATCH_SESSION_KINDS as readonly string[]).includes(value);

// KST는 일광절약이 없는 고정 UTC+9다. Intl 시간대 데이터 없이 계산해 런타임마다 같게 동작한다.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** KST 벽시계 값을 UTC 필드로 읽을 수 있게 옮긴 Date */
const toKstShifted = (date: Date): Date =>
  new Date(date.getTime() + KST_OFFSET_MS);

/** KST 기준 시(0~23) */
export const getKstHour = (date: Date): number =>
  toKstShifted(date).getUTCHours();

/** KST 기준 날짜 키 YYYY-MM-DD */
export const toKstDateKey = (date: Date): string =>
  toKstShifted(date).toISOString().slice(0, 10);

/** KST 날짜 키의 hour시(KST) 시각. hour 생략 시 0시 */
export const kstDateKeyToDate = (dateKey: string, hour = 0): Date => {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hour) - KST_OFFSET_MS);
};

/** 경기 시작 시각이 월·목 18:00 이상 22:00(자동 완료) 미만(KST)이면 true */
export const isRegularSessionTime = (date: Date): boolean => {
  const kst = toKstShifted(date);
  const hour = kst.getUTCHours();
  return (
    REGULAR_SESSION_WEEKDAYS.includes(kst.getUTCDay()) &&
    hour >= REGULAR_SESSION_START_HOUR &&
    hour < REGULAR_SESSION_AUTO_COMPLETE_HOUR
  );
};

/** 오늘(KST)이 정기 세션 요일이고 22:00 KST 전이면 true. 정기 세션을 새로 만들 수 있는 시간 */
export const canOpenRegularSession = (now: Date): boolean => {
  const kst = toKstShifted(now);
  return (
    REGULAR_SESSION_WEEKDAYS.includes(kst.getUTCDay()) &&
    kst.getUTCHours() < REGULAR_SESSION_AUTO_COMPLETE_HOUR
  );
};

/** KST 날짜 키(YYYY-MM-DD)의 요일. 0=일요일 */
export const getKstWeekday = (dateKey: string): number =>
  toKstShifted(kstDateKeyToDate(dateKey)).getUTCDay();

/** KST 요일 한 글자. 0=일요일 */
export const WEEKDAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

/** 정기 세션 이름. 날짜 키의 KST 요일로 "월요 정기운동" | "목요 정기운동" */
export const getRegularSessionName = (dateKey: string): string =>
  `${WEEKDAY_LABELS[getKstWeekday(dateKey)]}요 정기운동`;

/** 정기 세션을 미리 만드는 기간(일). 오늘(KST)을 포함해 이 일수 안의 정기 회차를 만든다 */
export const REGULAR_SESSION_LOOKAHEAD_DAYS = 28;

/**
 * 정기 회차를 만들지 않는 날짜의 사유. holiday=공휴일,
 * canceled=정기 쉬는 날(관리자가 지정했거나 자동 정기 세션을 지운 날, 화면 이름 "정기 쉬는 날")
 */
export type RegularSessionSkipReason = "holiday" | "canceled";

/**
 * 오늘(KST)부터 days일 안의 정기 회차 날짜 키(오름차순).
 * 오늘은 정기 요일 22:00 KST 전일 때만 넣는다
 */
export const getRegularSessionDateKeys = (now: Date, days: number): string[] => {
  const todayKey = toKstDateKey(now);
  const dateKeys: string[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const dateKey = addKstDays(todayKey, offset);
    if (!REGULAR_SESSION_WEEKDAYS.includes(getKstWeekday(dateKey))) continue;
    if (offset === 0 && !canOpenRegularSession(now)) continue;
    dateKeys.push(dateKey);
  }
  return dateKeys;
};

/** 다음 정기 회차의 KST 날짜 키. 오늘이 정기 요일이고 22:00 KST 전이면 오늘 */
export const getNextRegularSessionDateKey = (now: Date): string => {
  // 오늘을 빼도 7일 뒤 같은 요일까지 보면 다음 회차가 반드시 들어온다
  const [next] = getRegularSessionDateKeys(now, 8);
  if (!next) {
    throw new Error("정기 세션 요일이 없습니다.");
  }
  return next;
};

/** POST /api/cron/regular-sessions 응답 */
export interface RegularSessionsCronResponse {
  /** 대상 기간의 KST 날짜 키. from 포함, to 미포함 */
  fromDateKey: string;
  toDateKey: string;
  /** 새로 만든 정기 회차 날짜 */
  created: string[];
  /** 공휴일·정기 쉬는 날이라 만들지 않은 정기 회차 날짜 */
  skipped: Array<{ dateKey: string; reason: RegularSessionSkipReason }>;
  /** 공휴일로 확인돼 지운 빈 정기 세션 날짜 */
  deleted: string[];
}

/** "HH:MM"(00:00~23:59) 형식이면 true. 같은 형식끼리는 문자열 비교가 시각 순서와 같다 */
export const isValidSessionTime = (value: unknown): value is string =>
  typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** "18:00" → 1080(0시부터 분) */
export const sessionTimeToMinutes = (time: string): number => {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
};

/** 1080 → "18:00" */
export const minutesToSessionTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** 정기 세션 시각("HH:MM", KST). 18:00~21:00 */
export const REGULAR_SESSION_START_TIME = minutesToSessionTime(
  REGULAR_SESSION_START_HOUR * 60,
);
export const REGULAR_SESSION_END_TIME = minutesToSessionTime(
  REGULAR_SESSION_END_HOUR * 60,
);

/** 세션 시각 범위. 종료가 시작보다 이르거나 같으면 다음 날 그 시각에 끝난다 */
export interface SessionTimeRange {
  startTime: string | null;
  endTime: string | null;
}

/** 세션이 끝나는 시각을 정하는 값. 시각 범위와 회원이 세션을 완료한 시각 */
export interface SessionEndSource extends SessionTimeRange {
  /** 회원이 세션을 완료한 시각. 완료 전이면 null(또는 생략) */
  completedAt?: Date | string | null;
}

const toCompletedAt = (source?: Pick<SessionEndSource, "completedAt"> | null) =>
  source?.completedAt ? new Date(source.completedAt) : null;

/** 회원이 그보다 먼저 세션을 완료했으면 완료 시각, 아니면 그 시각 */
const capAtCompletedAt = (
  endsAt: Date,
  source?: Pick<SessionEndSource, "completedAt"> | null,
): Date => {
  const completedAt = toCompletedAt(source);
  return completedAt && completedAt < endsAt ? completedAt : endsAt;
};

/** 둘 다 "HH:MM"이고 시각이 서로 다르면 true. 종료가 시작보다 이르면 다음 날 종료다 */
export const isValidSessionTimeRange = (
  startTime: unknown,
  endTime: unknown,
): boolean =>
  isValidSessionTime(startTime) &&
  isValidSessionTime(endTime) &&
  endTime !== startTime;

/** 종료 시각이 자정을 넘겨 다음 날이면 true */
export const isOvernightSessionTimeRange = ({
  startTime,
  endTime,
}: SessionTimeRange): boolean =>
  !!startTime && !!endTime && endTime <= startTime;

/** 종료 시각. 자정을 넘기면 "다음 날 01:30" */
export const formatSessionEndTime = (
  range: SessionTimeRange & { endTime: string },
): string =>
  isOvernightSessionTimeRange(range)
    ? `다음 날 ${range.endTime}`
    : range.endTime;

/** "18:00~21:00" | "23:30~다음 날 01:30". 시각 없는 세션이면 null */
export const formatSessionTimeRange = (
  range: SessionTimeRange,
): string | null => {
  const { startTime, endTime } = range;
  if (!startTime || !endTime) return null;
  return `${startTime}~${formatSessionEndTime({ startTime, endTime })}`;
};

/** KST 날짜 키의 "HH:MM"(KST) 시각 */
export const kstDateKeyTimeToDate = (dateKey: string, time: string): Date =>
  new Date(
    kstDateKeyToDate(dateKey).getTime() + sessionTimeToMinutes(time) * 60_000,
  );

/** KST 날짜 키에서 days일 뒤(음수면 앞)의 날짜 키 */
export const addKstDays = (dateKey: string, days: number): string =>
  toKstDateKey(new Date(kstDateKeyToDate(dateKey).getTime() + days * DAY_MS));

/** 오늘(KST) 세션이면 지금보다 이른 시작 시각은 지난 시각이다 */
export const isPastSessionStart = (
  dateKey: string,
  startTime: string,
  now: Date,
): boolean =>
  dateKey === toKstDateKey(now) &&
  kstDateKeyTimeToDate(dateKey, startTime).getTime() < now.getTime();

/** YYYY-MM-DD 형식이고 실제 있는 날짜면 true */
export const isValidKstDateKey = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  toKstDateKey(kstDateKeyToDate(value)) === value;

/**
 * 세션 시작·종료 시각. 정기 18:00~21:00, 회원·대회는 저장한 시각(종료가 자정을 넘기면 다음 날 그 시각).
 * 시각 없는 회원·대회 세션은 null
 */
const getScheduledSessionTimes = (
  kind: MatchSessionKind,
  sessionDate: Date,
  timeRange?: SessionTimeRange | null,
): { startAt: Date; endAt: Date } | null => {
  const dateKey = toKstDateKey(sessionDate);
  if (kind === "regular") {
    return {
      startAt: kstDateKeyToDate(dateKey, REGULAR_SESSION_START_HOUR),
      endAt: kstDateKeyToDate(dateKey, REGULAR_SESSION_END_HOUR),
    };
  }
  if (!timeRange?.startTime || !timeRange.endTime) return null;
  return {
    startAt: kstDateKeyTimeToDate(dateKey, timeRange.startTime),
    endAt: kstDateKeyTimeToDate(
      isOvernightSessionTimeRange(timeRange) ? addKstDays(dateKey, 1) : dateKey,
      timeRange.endTime,
    ),
  };
};

/** 종료 시각 뒤 자동 완료 시각(종료 1시간 뒤) */
const toAutoCompleteAt = (endAt: Date): Date =>
  new Date(endAt.getTime() + SESSION_AUTO_COMPLETE_DELAY_HOURS * HOUR_MS);

/**
 * 세션이 만료되는 시각. 정기=그날 22:00 KST(자동 완료), 그 외(회원·대회)=다음 날 00:00 KST.
 * 종료 시각이 있는 회원·대회 세션의 자동 완료(종료 1시간 뒤)가 그보다 늦으면(자정 넘김 등) 자동 완료까지 남긴다.
 * 그 전에 회원이 세션을 완료했으면 완료 시각이다.
 * 경기가 하나도 없는 세션은 이 시각이 지나면 정리되고, 세션 지배자·무패 세션도 이 시각이 지난 세션에서만 정한다
 */
export const getEmptySessionExpiresAt = (
  kind: MatchSessionKind,
  sessionDate: Date,
  timeRange?: SessionEndSource | null,
): Date => {
  const dayStart = kstDateKeyToDate(toKstDateKey(sessionDate));
  if (kind === "regular") {
    return capAtCompletedAt(
      new Date(dayStart.getTime() + REGULAR_SESSION_AUTO_COMPLETE_HOUR * HOUR_MS),
      timeRange,
    );
  }
  const nextDayStart = dayStart.getTime() + DAY_MS;
  const times = getScheduledSessionTimes(kind, sessionDate, timeRange);
  return capAtCompletedAt(
    new Date(
      times
        ? Math.max(nextDayStart, toAutoCompleteAt(times.endAt).getTime())
        : nextDayStart,
    ),
    timeRange,
  );
};

/**
 * 세션이 시작하는 시각. 정기 18:00, 회원·대회는 저장한 시작 시각이다.
 * 시각 없는 회원·대회 세션은 세션 시각(date)이다. 회원·대회 세션의 date는 시작 시각과 상관없이 그날 0시다
 */
export const getSessionStartsAt = (
  kind: MatchSessionKind,
  sessionDate: Date,
  timeRange?: SessionTimeRange | null,
): Date =>
  getScheduledSessionTimes(kind, sessionDate, timeRange)?.startAt ??
  sessionDate;

/**
 * 세션이 끝나는 시각. 종료 시각이 있으면(정기 세션 포함) 자동 완료 시각(종료 1시간 뒤)이고,
 * 시각 없는 회원·대회 세션은 빈 세션 만료 시각(getEmptySessionExpiresAt, 다음 날 0시)이다.
 * 회원이 그 전에 세션을 완료했으면 완료 시각이다.
 * 진행 중(LIVE)·다가오는 세션·일정의 끝남 표시·칭찬 열림이 이 기준을 쓰고,
 * 경기 기록·참여자 변경(isSessionOnToday)과 빈 세션 정리는 만료 시각까지 된다
 */
export const getSessionEndsAt = (
  kind: MatchSessionKind,
  sessionDate: Date,
  timeRange?: SessionEndSource | null,
): Date => {
  const times = getScheduledSessionTimes(kind, sessionDate, timeRange);
  return times
    ? capAtCompletedAt(toAutoCompleteAt(times.endAt), timeRange)
    : getEmptySessionExpiresAt(kind, sessionDate, timeRange);
};

/**
 * 지금 그 세션이 '오늘 세션'이면 true. 그날(KST) 세션이거나, 전날 시작해 자정을 넘긴 회원 세션이
 * 아직 끝나지 않았을 때다. 회원이 완료한 세션은 완료 시각부터 false다.
 * 세션 경기 기록·시작·추천과 오늘 세션 목록이 이 기준을 쓴다
 */
export const isSessionOnToday = (
  session: { kind: MatchSessionKind; date: Date } & SessionEndSource,
  now: Date,
): boolean => {
  const completedAt = toCompletedAt(session);
  if (completedAt && completedAt.getTime() <= now.getTime()) return false;
  const dateKey = toKstDateKey(session.date);
  const todayKey = toKstDateKey(now);
  // 지난 날 세션은 만료 시각이 다음 날로 넘어가는 자정 넘김 회원 세션만 아직 남아 있을 수 있다
  return (
    dateKey === todayKey ||
    (dateKey < todayKey &&
      now.getTime() <
        getEmptySessionExpiresAt(session.kind, session.date, session).getTime())
  );
};

/**
 * 빈 세션 만료 판정을 세션 시각 비교 하나로 바꾼 기준 시각.
 * 세션 시각이 이 값보다 이르면(미만) `getEmptySessionExpiresAt(kind, 세션 시각) <= now`와 같다.
 * 종료 시각이 있는 회원·대회 세션은 종료 시각에 따라 만료가 달라 이 기준을 쓰지 않는다(저장소가 따로 판정한다).
 * 만료 시각은 세션 날짜의 KST 0시에 고정 길이를 더한 값이므로, now에서 그 길이를 뺀 날의 다음 날 KST 0시가 경계가 된다.
 */
export const getEmptySessionExpiryCutoff = (
  kind: MatchSessionKind,
  now: Date,
): Date => {
  const lifetimeMs =
    kind === "regular" ? REGULAR_SESSION_AUTO_COMPLETE_HOUR * HOUR_MS : DAY_MS;
  const latestExpiredDayStart = kstDateKeyToDate(
    toKstDateKey(new Date(now.getTime() - lifetimeMs)),
  );
  return new Date(latestExpiredDayStart.getTime() + DAY_MS);
};

/** 정기 세션 종료 시각(그날 21:00 KST) */
export const getRegularSessionEndAt = (sessionDate: Date): Date =>
  kstDateKeyToDate(toKstDateKey(sessionDate), REGULAR_SESSION_END_HOUR);

/** 회원이 세션을 완료할 수 있는 시간. 종료 시각과 완료할 수 있게 되는 시각, 저절로 끝나는(자동 완료) 시각 */
export interface SessionCompleteWindow {
  /** 세션 종료 시각. 정기 21:00, 회원·대회는 종료 시각(자정을 넘기면 다음 날 그 시각) */
  endAt: Date;
  /** 종료 10분 전 */
  completableFrom: Date;
  /** 완료하지 않으면 세션이 끝나는 시각(종료 1시간 뒤). 정기 22:00 */
  autoCompleteAt: Date;
}

/**
 * 회원이 그 세션을 완료할 수 있는 시간. 완료 여부와 상관없이 정한다.
 * 종료 10분 전(시작 시각보다 이르면 시작 시각)부터 자동 완료(종료 1시간 뒤) 전까지다. 정기 세션은 20:50~22:00이다.
 * 시각 없는 회원·대회 세션은 종료 시각이 없어 null이다
 */
export const getSessionCompleteWindow = (
  kind: MatchSessionKind,
  sessionDate: Date,
  timeRange?: SessionTimeRange | null,
): SessionCompleteWindow | null => {
  // 완료 시각은 넘기지 않으므로 이미 완료한 세션도 원래 종료 시각으로 계산한다
  const times = getScheduledSessionTimes(kind, sessionDate, timeRange);
  if (!times) return null;
  const { startAt, endAt } = times;
  return {
    endAt,
    // 10분보다 짧은 세션도 시작 전에는 완료하지 않는다
    completableFrom: new Date(
      Math.max(
        endAt.getTime() - SESSION_COMPLETE_LEAD_MINUTES * MINUTE_MS,
        startAt.getTime(),
      ),
    ),
    autoCompleteAt: toAutoCompleteAt(endAt),
  };
};

/**
 * 지금 회원이 그 세션을 완료할 수 있으면 true.
 * 아직 완료 전이고 완료할 수 있는 시간(getSessionCompleteWindow, 종료 10분 전 ≤ now < 자동 완료) 안일 때다
 */
export const isSessionCompletable = (
  session: { kind: MatchSessionKind; date: Date } & SessionEndSource,
  now: Date,
): boolean => {
  if (session.completedAt) return false;
  const window = getSessionCompleteWindow(session.kind, session.date, session);
  return (
    !!window &&
    window.completableFrom.getTime() <= now.getTime() &&
    now.getTime() < window.autoCompleteAt.getTime()
  );
};

/** 점수 없는 진행 중 경기가 시작 2시간을 넘겨 무효(삭제 대상)면 true */
export const isInProgressMatchExpired = (
  matchStartsAt: Date,
  now: Date = new Date(),
): boolean =>
  now.getTime() - matchStartsAt.getTime() >= IN_PROGRESS_MATCH_TIMEOUT_MS;

/** 세션 참여자. 추천 화면이 평점·성별을 쓰므로 함께 내려준다 */
export interface MatchSessionMember extends MatchSessionParticipant {
  /** 게스트만 null */
  gender: "M" | "F" | null;
  duprRating: PublicPlayerDupr | null;
  isGuest: boolean;
}

/** 세션에서 마지막으로 추천 매칭을 시작한 기록 */
export interface LastRecommendedStart {
  /** 추천 매칭을 시작한 회원. 세션 참여자가 아닐 수 있다 */
  playerId: string;
  username: string;
  /** 그때 만든 경기의 matchStartsAt과 같은 시각 */
  startedAt: Date;
}

/** 세션 단건 응답(GET /api/match-sessions/:sessionId 등) */
export interface MatchSessionDetail {
  id: string;
  name: string;
  kind: MatchSessionKind;
  /** 세션 시각. 정기 세션은 그날 18:00 KST, 회원 세션은 고른 날 00:00 KST */
  date: Date;
  location: string;
  /** date의 KST 날짜 키 */
  dateKey: string;
  /** 시작·종료 시각("HH:MM", KST). 정기 세션은 18:00~21:00, 시각 없이 만든 회원 세션은 null. 종료 ≤ 시작이면 다음 날 종료 */
  startTime: string | null;
  endTime: string | null;
  /** 회원이 세션을 완료한 시각(`POST /api/match-sessions/:sessionId/complete`). 완료 전이면 null */
  completedAt: Date | null;
  /** 마지막 추천 매칭 시작. 시작한 적 없거나 시작한 회원이 비활성·삭제면 null */
  lastRecommendedStart: LastRecommendedStart | null;
  /**
   * 오늘(KST) 세션이면 true(`isSessionOnToday`, 전날 시작해 자정을 넘긴 회원 세션은 끝나기 전까지 포함).
   * 세션 경기 기록/시작·추천은 오늘 세션에서만 되고, 참여자 추가·삭제는 오늘·미래 세션에서 된다
   */
  isToday: boolean;
  /** active 회원만 */
  participants: MatchSessionMember[];
  /** 회원 세션의 정원(게스트 포함 참여자 수). 정원이 없거나 회원 세션이 아니면 null */
  capacity: number | null;
  matchCount: number;
  /**
   * 대회 세션의 최종 순위(순위 오름차순). 대회가 아닌 세션은 생략.
   * - 관리자 입력 방식이거나 관리자가 정정했으면(placementsOverridden) 저장한 순위(입력 전이면 빈 배열).
   * - 평점 상승 방식이면 세션이 끝난 뒤(getSessionEndsAt ≤ now) ratingRiseRanking 1~3위(1명 단위), 끝나기 전이면 빈 배열
   */
  placements?: TournamentPlacement[];
  /** 대회 세션의 순위 방식. 대회가 아닌 세션은 생략 */
  placementMethod?: TournamentPlacementMethod;
  /** 대회 세션에서 관리자가 순위를 직접 저장했으면 true. 대회가 아닌 세션은 생략 */
  placementsOverridden?: boolean;
  /**
   * 평점 상승 순위(rank 오름차순). 대회 세션이고 placementMethod가 "rating_rise"일 때만 있고, 그 밖에는 생략한다.
   * 완료 경기가 없거나 대상이 없으면 빈 배열. 세션이 끝난 뒤에도 같은 기준으로 계속 계산한다
   */
  ratingRiseRanking?: TournamentRatingRiseEntry[];
}

/** GET /api/match-sessions/today 응답 */
export interface TodayMatchSessionsResponse {
  /** 오늘 KST 날짜 키 */
  dateKey: string;
  /** canOpenRegularSession(now). 정기 세션이 아직 생성 전이어도 카드를 보여 줄 수 있다 */
  regularSessionOpen: boolean;
  /** 오늘 날짜의 생성된 세션과, 전날 시작해 아직 끝나지 않은 자정 넘김 회원 세션. 정기 세션이 있으면 맨 앞 */
  sessions: MatchSessionDetail[];
  /**
   * sessions 참여자 중 지금 연승이 WIN_STREAK_MIN 이상인 정회원의 선수 id → 연승(랭킹 winStreak과 같은 누적 연승).
   * 완료 경기가 없는 세션의 참여자도 지난 세션부터 이어진 연승으로 들어간다
   */
  winStreaks: Record<string, number>;
}

/** POST /api/match-sessions 요청 */
export interface CreateMatchSessionRequest {
  name: string;
  location: string;
  /** 세션 날짜(KST, YYYY-MM-DD). 생략하면 오늘. 오늘보다 이르면 400 */
  dateKey?: string;
  /**
   * 시작·종료 시각("HH:MM", KST). 둘 다 주거나 둘 다 생략한다. 둘이 같으면 400이고,
   * 종료가 시작보다 이르면 다음 날 종료다. 오늘 세션은 시작 시각이 지금보다 이르면 400
   */
  startTime?: string;
  endTime?: string;
  /** 정원(MATCH_SESSION_CAPACITY_MIN~MAX 정수). 생략·null이면 제한 없음, 그 밖의 값은 400 */
  capacity?: number | null;
}

/**
 * PATCH /api/match-sessions/:sessionId 요청(회원 세션 수정). 생략한 필드는 그대로 둔다. 응답은 MatchSessionDetail.
 * 활성 정회원 누구나, 끝나기 전·완료 전 회원 세션만 고친다(isMatchSessionEditable). 날짜·시각 규칙은 회원 세션 만들기와 같다
 */
export interface UpdateMatchSessionRequest {
  name?: string;
  location?: string;
  /** KST 날짜 키(YYYY-MM-DD). 바꿀 때만 오늘 이후여야 하고, 경기가 있는 세션은 바꿀 수 없다(409) */
  dateKey?: string;
  /** "HH:MM" KST. 둘 다 보내거나 둘 다 생략한다. 둘 다 null이면 시각 없는 세션 */
  startTime?: string | null;
  endTime?: string | null;
  /** 정원. null이면 제한 없음. 지금 참여자보다 작게 바꿔도 기존 참여자는 그대로 둔다 */
  capacity?: number | null;
}

/**
 * 회원이 세션을 고칠 수 있으면 true. 회원 세션이고, 완료 전이며, 끝나기 전(getSessionEndsAt)일 때다.
 * 서버 PATCH /api/match-sessions/:sessionId 검증과 웹 편집 버튼 노출이 같이 쓴다(게스트 여부는 호출부가 본다)
 */
export const isMatchSessionEditable = (
  session: { kind: MatchSessionKind; date: Date } & SessionEndSource,
  now: Date,
): boolean =>
  session.kind === "custom" &&
  !session.completedAt &&
  now.getTime() < getSessionEndsAt(session.kind, session.date, session).getTime();

/** GET /api/match-sessions/upcoming 응답 */
export interface UpcomingMatchSessionsResponse {
  /** 오늘 KST 날짜 키 */
  dateKey: string;
  /** 만료 전인 오늘·미래 세션. 날짜 키 오름차순, 같은 날은 정기 세션 먼저 */
  sessions: MatchSessionDetail[];
}

/** POST /api/match-sessions/:sessionId/participants 요청 */
export interface AddMatchSessionParticipantRequest {
  playerId: string;
}

/** POST /api/match-sessions/:sessionId/guests 요청. 그 아이디로 게스트를 만들고 세션 참여자로 넣는다 */
export interface AddMatchSessionGuestRequest {
  username: string;
}

/** POST /api/match-sessions/:sessionId/matches 요청. 점수 없는 진행 중 경기를 시작한다 */
export interface StartSessionMatchRequest {
  teams: [RecordMatchTeamRequest, RecordMatchTeamRequest];
  /** 생략하면 팀 구성으로 추론 */
  type?: MatchType;
  /** 생략하면 세션 장소 */
  location?: string;
  /** 예: "코트 1" */
  courtName?: string;
  /** true면 평점 반영, 생략·false면 미반영(고정 규칙 getMatchRatingLockReason이 우선) */
  rated?: boolean;
}

/**
 * POST /api/admin/match-sessions 요청. 응답은 ManagedMatchSession.
 * 대회·회원 세션은 회원 세션 만들기와 같은 규칙이다. 정기 세션은 그 날짜의 직접 만든 정기 세션이 되고 시각을 무시한다
 * (이미 그날 정기 세션이 있거나 공휴일이면 409, 정기 쉬는 날에는 쉬는 날을 남긴 채 만든다)
 */
export interface AdminCreateMatchSessionRequest extends CreateMatchSessionRequest {
  kind: MatchSessionKind;
  /** 대회 세션만. 생략하면 manual. 대회가 아닌 종류에 보내면 400 */
  placementMethod?: TournamentPlacementMethod;
  /** 회원 세션만. 생략·null이면 제한 없음. 회원 세션이 아닌 종류에 정원을 보내면 400 */
  capacity?: number | null;
}

/**
 * PATCH /api/admin/match-sessions/:sessionId 요청. 생략한 필드는 그대로. 응답은 ManagedMatchSession.
 * 이름·장소·종류는 모든 세션에서 고친다. 날짜·시각은 오늘·미래의 정기가 아닌 세션만 고친다
 */
export interface AdminUpdateMatchSessionRequest {
  name?: string;
  location?: string;
  /**
   * 정기로 바꾸면 그 날짜의 직접 만든 정기 세션(18:00~21:00)이 된다(이미 있거나 공휴일이면 409).
   * 직접 만든 정기에서 바꾸면 18:00~21:00 시각을 가진 세션이 되고 정기 쉬는 날은 생기지 않는다.
   * 자동 정기 세션(autoCreated)은 종류를 바꿀 수 없다(409)
   */
  kind?: MatchSessionKind;
  /** KST 날짜 키(YYYY-MM-DD). 오늘 이후만 */
  dateKey?: string;
  /** "HH:MM" KST. 둘 다 보내거나 둘 다 생략한다. 둘 다 null이면 시각 없는 세션 */
  startTime?: string | null;
  endTime?: string | null;
  /** 바꾼 뒤 종류가 대회일 때만(아니면 400). 보내면 같은 값이어도 placementsOverridden이 false가 된다 */
  placementMethod?: TournamentPlacementMethod;
  /**
   * 정원. null이면 제한 없음. 바꾼 뒤 종류가 회원 세션일 때만 숫자를 받는다(아니면 400).
   * 회원 세션이 아닌 종류로 바꾸면 정원을 지운다
   */
  capacity?: number | null;
}

/** 정기 세션을 만들지 않는 날(공휴일·정기 쉬는 날) */
export interface AdminRegularSessionSkip {
  dateKey: string;
  reason: RegularSessionSkipReason;
}

/** GET /api/admin/regular-session-skips 응답. 날짜 내림차순 */
export interface AdminRegularSessionSkipsResponse {
  skips: AdminRegularSessionSkip[];
}

/**
 * POST /api/admin/regular-session-skips 요청. 그 날짜를 정기 쉬는 날로 지정한다. 응답은 201 AdminRegularSessionSkip(reason "canceled").
 * 그날 자동 정기 세션이 있으면 참여자와 함께 지운다(직접 만든 정기 세션은 그대로 둔다)
 */
export interface AdminAddRegularSessionSkipRequest {
  dateKey: string;
}

/**
 * DELETE /api/admin/regular-session-skips/:dateKey 응답. 정기 쉬는 날을 해제하고 그 자리에서 만든 자동 정기 세션
 * (그날 직접 만든 정기 세션이 이미 있으면 그 세션, 만들 수 없는 시각이면 null)
 */
export interface AdminRevertRegularSessionSkipResponse {
  session: ManagedMatchSession | null;
}
