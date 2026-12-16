import type express from "express";
import type { ManagedMatchSession } from "@pkpkdupr/shared/match";
import {
  isPastSessionStart,
  isValidKstDateKey,
  isValidSessionCapacity,
  isValidSessionTimeRange,
  kstDateKeyToDate,
  MATCH_SESSION_CAPACITY_MAX,
  MATCH_SESSION_CAPACITY_MIN,
  MATCH_SESSION_LOCATION_MAX_LENGTH,
  MATCH_SESSION_NAME_MAX_LENGTH,
  toKstDateKey,
  type CreateMatchSessionRequest,
  type MatchSessionKind,
} from "@pkpkdupr/shared/session";
import type { UpdateSessionInput } from "@pkpkdupr/db";
import { MatchRepositoryError } from "../repositories/MatchRepository";
import { loadMatchSessionDetail } from "../appContext";
import { normalizeOptionalName } from "./matchTeams";

/** 공개 세션 API 요청 오류. status로 400·403·404·409를 구분해 응답한다 */
export class MatchSessionRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MatchSessionRequestError";
  }
}

export const sendMatchSessionFailure = (res: express.Response, error: unknown) => {
  const status =
    error instanceof MatchSessionRequestError ||
    error instanceof MatchRepositoryError
      ? error.status
      : 500;
  res.status(status).json({ error: (error as Error).message });
};

/** 세션 이름·장소를 다듬어 돌려준다. 비었거나 maxLength자를 넘으면 400 */
export const requireMatchSessionText = (
  value: unknown,
  label: "이름" | "장소",
  maxLength: number,
): string => {
  const isName = label === "이름";
  const text = normalizeOptionalName(value);
  if (!text) {
    throw new MatchSessionRequestError(
      `세션 ${label}${isName ? "이" : "가"} 필요합니다.`,
      400,
    );
  }
  if (Array.from(text).length > maxLength) {
    throw new MatchSessionRequestError(
      `세션 ${label}${isName ? "은" : "는"} ${maxLength}자 이하여야 합니다.`,
      400,
    );
  }
  return text;
};

/**
 * 정원 값을 검사한다. 생략이면 undefined, null이면 제한 없음(null),
 * MATCH_SESSION_CAPACITY_MIN~MAX 정수가 아니면 400
 */
export const parseSessionCapacity = (
  value: unknown,
): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isValidSessionCapacity(value)) {
    throw new MatchSessionRequestError(
      `정원은 ${MATCH_SESSION_CAPACITY_MIN}~${MATCH_SESSION_CAPACITY_MAX}명 사이 정수여야 합니다.`,
      400,
    );
  }
  return value;
};

/**
 * 세션 수정 요청(관리자·회원)의 이름·장소·정원을 검사한다. 생략한 필드는 undefined로 그대로 둔다.
 * 날짜·시각은 resolveSessionScheduleUpdate가 맡는다
 */
export const parseSessionUpdateFields = (body: {
  name?: unknown;
  location?: unknown;
  capacity?: unknown;
}) => ({
  name:
    body.name === undefined
      ? undefined
      : requireMatchSessionText(body.name, "이름", MATCH_SESSION_NAME_MAX_LENGTH),
  location:
    body.location === undefined
      ? undefined
      : requireMatchSessionText(
          body.location,
          "장소",
          MATCH_SESSION_LOCATION_MAX_LENGTH,
        ),
  capacity: parseSessionCapacity(body.capacity),
});

/** 정원은 회원 세션만 가진다. 다른 종류에 숫자 정원을 보내면 400 */
export const assertCapacityForKind = (
  capacity: number | null | undefined,
  kind: MatchSessionKind,
) => {
  if (capacity != null && kind !== "custom") {
    throw new MatchSessionRequestError(
      "정원은 회원 세션만 정할 수 있어요.",
      400,
    );
  }
};

export const requireMatchSessionDetail = async (sessionId: string, now: Date) => {
  const detail = await loadMatchSessionDetail(sessionId, now);
  if (!detail) {
    throw new MatchSessionRequestError("세션을 찾을 수 없습니다.", 404);
  }
  return detail;
};

/**
 * 세션 만들기 요청(이름·장소·날짜·시각)을 검사해 다듬는다. 날짜를 생략하면 오늘이고, 오늘보다 이르면 400.
 * ignoreTime이면 시각을 읽지 않는다(정기 세션은 시각이 정해져 있다)
 */
export const parseCreateMatchSessionRequest = (
  body: Partial<CreateMatchSessionRequest> | undefined,
  now: Date,
  options: { ignoreTime?: boolean } = {},
) => {
  const name = requireMatchSessionText(
    body?.name,
    "이름",
    MATCH_SESSION_NAME_MAX_LENGTH,
  );
  const location = requireMatchSessionText(
    body?.location,
    "장소",
    MATCH_SESSION_LOCATION_MAX_LENGTH,
  );

  const todayKey = toKstDateKey(now);
  const dateKey =
    body?.dateKey == null
      ? todayKey
      : typeof body.dateKey === "string"
        ? body.dateKey.trim()
        : "";
  if (!isValidKstDateKey(dateKey)) {
    throw new MatchSessionRequestError(
      "세션 날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.",
      400,
    );
  }
  // YYYY-MM-DD 날짜 키는 문자열 비교가 날짜 순서와 같다
  if (dateKey < todayKey) {
    throw new MatchSessionRequestError(
      "오늘이나 이후 날짜로만 세션을 만들 수 있습니다.",
      400,
    );
  }
  const capacity = parseSessionCapacity(body?.capacity) ?? null;
  if (options.ignoreTime) {
    return { name, location, dateKey, startTime: null, endTime: null, capacity };
  }

  // 시각을 보내지 않는 이전 클라이언트도 받도록 둘 다 생략하면 시각 없는 세션으로 만든다.
  // 종료가 시작보다 이르면 다음 날 종료이고, 세션 날짜는 시작 시각의 날짜다
  const { startTime = null, endTime = null } = body ?? {};
  if (
    (startTime != null || endTime != null) &&
    !isValidSessionTimeRange(startTime, endTime)
  ) {
    throw new MatchSessionRequestError(
      "세션 시작·종료 시각은 HH:MM 형식으로 함께 보내고, 서로 달라야 합니다.",
      400,
    );
  }
  if (startTime != null && isPastSessionStart(dateKey, startTime, now)) {
    throw new MatchSessionRequestError(
      "이미 지난 시각으로는 세션을 만들 수 없습니다.",
      400,
    );
  }
  return { name, location, dateKey, startTime, endTime, capacity };
};

/**
 * 세션 수정 요청의 날짜·시각을 검사해 저장할 값으로 바꾼다(관리자 수정·회원 세션 수정이 같이 쓴다). 생략한 필드는 그대로 둔다.
 * - 날짜는 오늘 이후만(400), 시각은 둘 다 보내거나 둘 다 생략하고 둘 다 null이면 시각 없는 세션
 * - 날짜·시각은 오늘·미래의 정기가 아닌 세션(바꾼 뒤 종류 nextKind 기준)만 고친다(409)
 * - 경기가 있는 세션은 날짜를 바꿀 수 없다(409, 경기 시각과 세션 날짜가 어긋나므로)
 * - 날짜나 시작 시각이 바뀔 때만 시작 시각이 지금보다 이른지 본다(400). 이미 시작한 오늘 세션의 다른 항목만 고치는 경우를 막지 않는다
 * - 날짜·시각이 실제로 바뀌면 완료할 수 있는 시간도 바뀌므로 완료 시각을 지운다
 */
export const resolveSessionScheduleUpdate = (
  session: Pick<
    ManagedMatchSession,
    "date" | "startTime" | "endTime" | "matchCount"
  >,
  body: { dateKey?: unknown; startTime?: unknown; endTime?: unknown },
  nextKind: MatchSessionKind,
  now: Date,
): Pick<UpdateSessionInput, "date" | "startTime" | "endTime" | "completedAt"> => {
  const todayKey = toKstDateKey(now);
  let dateKey: string | undefined;
  if (body.dateKey !== undefined) {
    dateKey = typeof body.dateKey === "string" ? body.dateKey.trim() : "";
    if (!isValidKstDateKey(dateKey)) {
      throw new MatchSessionRequestError(
        "세션 날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.",
        400,
      );
    }
    // YYYY-MM-DD 날짜 키는 문자열 비교가 날짜 순서와 같다
    if (dateKey < todayKey) {
      throw new MatchSessionRequestError(
        "오늘이나 이후 날짜로만 바꿀 수 있습니다.",
        400,
      );
    }
  }

  const timeProvided =
    body.startTime !== undefined || body.endTime !== undefined;
  const clearsTime = body.startTime === null && body.endTime === null;
  if (
    timeProvided &&
    !clearsTime &&
    !isValidSessionTimeRange(body.startTime, body.endTime)
  ) {
    throw new MatchSessionRequestError(
      "세션 시작·종료 시각은 HH:MM 형식으로 함께 보내고, 서로 달라야 합니다.",
      400,
    );
  }

  const currentDateKey = toKstDateKey(session.date);
  if (dateKey !== undefined || timeProvided) {
    if (nextKind === "regular") {
      throw new MatchSessionRequestError(
        "정기 세션 날짜와 시간은 바꿀 수 없어요.",
        409,
      );
    }
    if (currentDateKey < todayKey) {
      throw new MatchSessionRequestError(
        "지난 세션은 날짜와 시간을 바꿀 수 없어요.",
        409,
      );
    }
  }
  const dateChanged = dateKey !== undefined && dateKey !== currentDateKey;
  if (dateChanged && session.matchCount > 0) {
    throw new MatchSessionRequestError(
      "경기가 있는 세션은 날짜를 바꿀 수 없어요.",
      409,
    );
  }

  // 검사를 통과했으면 시각은 둘 다 "HH:MM"이거나 둘 다 null이다
  const startTime = timeProvided
    ? ((body.startTime as string | null | undefined) ?? null)
    : session.startTime;
  const endTime = timeProvided
    ? ((body.endTime as string | null | undefined) ?? null)
    : session.endTime;
  const nextDateKey = dateKey ?? currentDateKey;
  if (
    (dateChanged || startTime !== session.startTime) &&
    startTime != null &&
    isPastSessionStart(nextDateKey, startTime, now)
  ) {
    throw new MatchSessionRequestError(
      "이미 지난 시각으로는 세션을 바꿀 수 없습니다.",
      400,
    );
  }

  const scheduleChanged =
    dateChanged ||
    startTime !== session.startTime ||
    endTime !== session.endTime;
  return {
    // 정기가 아닌 세션 시각(date)은 생성 때처럼 고른 날 00:00 KST다
    date: dateChanged ? kstDateKeyToDate(nextDateKey) : undefined,
    ...(timeProvided ? { startTime, endTime } : {}),
    ...(scheduleChanged ? { completedAt: null } : {}),
  };
};
