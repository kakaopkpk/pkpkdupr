import { createHash, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";

/** 헤더 값과 secret을 같은 길이의 해시로 바꿔 상수 시간에 비교한다(타이밍으로 secret을 추측하지 못하게) */
export const isCronSecretMatch = (provided: string, expected: string) =>
  timingSafeEqual(
    createHash("sha256").update(provided).digest(),
    createHash("sha256").update(expected).digest(),
  );

/**
 * 예약 작업(`/api/cron/*`) 인증. 헤더 x-cron-secret을 함수 secret CRON_SECRET과 비교한다.
 * CRON_SECRET 미설정이면 503, 헤더가 없거나 틀리면 401이다
 */
export const requireCronSecret = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    console.error("[CRON] CRON_SECRET이 설정되지 않았습니다.");
    res.status(503).json({ error: "예약 작업이 설정되지 않았습니다." });
    return;
  }
  const providedSecret = req.get("x-cron-secret");
  if (!providedSecret || !isCronSecretMatch(providedSecret, expectedSecret)) {
    res.status(401).json({ error: "인증이 필요합니다." });
    return;
  }
  next();
};
