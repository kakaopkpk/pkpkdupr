import express from "express";
import type {
  RegularSessionsCronResponse,
} from "@pkpkdupr/shared/session";
import {
  getEnvGoogleCalendarClient,
} from "../services/SessionCalendarSync";
import {
  isCronSecretMatch,
  RegularSessionCronError,
  runRegularSessionCron,
} from "../services/RegularSessionCron";
import {
  findUpcomingSessions,
  matchRepository,
  sessionCalendarSync,
} from "../appContext";

export const cronRouter: express.Router = express.Router();

/**
 * Supabase Cron 작업 regular-sessions가 매일 KST 04:00에 부른다. 오늘부터 4주 안의 정기 회차를 공휴일·정기 쉬는 날을 빼고 미리 만들고,
 * 다가오는 세션의 구글 캘린더 일정을 현재 상태로 다시 쓴다(변경 때 반영이 빠진 일정을 하루 안에 맞춘다).
 * 헤더 x-cron-secret을 함수 secret CRON_SECRET과 비교한다.
 */
cronRouter.post("/api/cron/regular-sessions", async (req, res) => {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    console.error("[CRON] CRON_SECRET이 설정되지 않았습니다.");
    return res.status(503).json({ error: "예약 작업이 설정되지 않았습니다." });
  }
  const providedSecret = req.get("x-cron-secret");
  if (!providedSecret || !isCronSecretMatch(providedSecret, expectedSecret)) {
    return res.status(401).json({ error: "인증이 필요합니다." });
  }

  const now = new Date();
  let status = 200;
  let body: RegularSessionsCronResponse | { error: string };
  try {
    body = await runRegularSessionCron({
      now,
      calendarClient: getEnvGoogleCalendarClient(),
      repository: matchRepository,
    });
    console.log("[CRON] 정기 세션 예약 작업 완료", JSON.stringify(body));
  } catch (err) {
    console.error("[CRON] 정기 세션 예약 작업 실패", err);
    if (err instanceof RegularSessionCronError) {
      status = err.status;
      body = { error: err.message };
    } else {
      status = 500;
      body = { error: "정기 세션을 만들지 못했습니다." };
    }
  }

  // 정기 세션 생성 결과와 상관없이 하고, 실패해도 응답은 바꾸지 않는다.
  // Edge가 응답 뒤 작업을 끊지 않도록 응답 전에 마친다.
  try {
    const sessions = await findUpcomingSessions(now);
    await sessionCalendarSync.resyncSessions(sessions.map((session) => session.id));
  } catch (err) {
    console.error("[CRON] 세션 캘린더 일정 다시 쓰기 실패", err);
  }

  res.status(status).json(body);
});
