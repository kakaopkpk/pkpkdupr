import type express from "express";
import { MatchRepositoryError } from "../repositories/MatchRepository";
import { createRankingContext } from "../services/RankingService";
import { authService, matchRepository } from "../appContext";

/** 랭킹·세션 리포트 요청 오류. status로 400·404를 구분해 응답한다 */
export class RankingRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RankingRequestError";
  }
}

export const sendRankingFailure = (res: express.Response, error: unknown) => {
  const status =
    error instanceof RankingRequestError ||
    error instanceof MatchRepositoryError
      ? error.status
      : 500;
  res.status(status).json({ error: (error as Error).message });
};

/** 랭킹·세션 리포트 계산 원천. 회원 약 20명 규모라 로그·경기·세션을 모두 메모리로 읽는다 */
/** 랭킹 계산 원천만(세션 없이). 세션 시작마다 부르는 특수 매치 판정이 쓴다 */
export const loadRankingContext = async () => {
  const [players, logs, matches] = await Promise.all([
    authService.getAllPlayers(),
    matchRepository.getAllRatingChangeLogs(),
    matchRepository.findCompletedMatchOutcomes(),
  ]);
  return createRankingContext(players, logs, matches);
};

export const loadRankingSource = async () => {
  const [players, logs, matches, sessions] = await Promise.all([
    authService.getAllPlayers(),
    matchRepository.getAllRatingChangeLogs(),
    matchRepository.findCompletedMatchOutcomes(),
    matchRepository.findSessionsWithParticipantIds(),
  ]);
  return {
    context: createRankingContext(players, logs, matches),
    sessions,
    players,
  };
};
