import type express from "express";
import {
  isPastSessionStart,
  isValidKstDateKey,
  isValidSessionTimeRange,
  MATCH_SESSION_LOCATION_MAX_LENGTH,
  MATCH_SESSION_NAME_MAX_LENGTH,
  toKstDateKey,
  type CreateMatchSessionRequest,
} from "@pkpkdupr/shared/session";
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
  if (options.ignoreTime) {
    return { name, location, dateKey, startTime: null, endTime: null };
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
  return { name, location, dateKey, startTime, endTime };
};
