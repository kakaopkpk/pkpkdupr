import { MatchRepository } from "../repositories/MatchRepository";
import { OfficialDuprAdjustmentLogRepository } from "../repositories/OfficialDuprAdjustmentLogRepository";
import { PlayerRatingChangeLogRepository } from "../repositories/PlayerRatingChangeLogRepository";
import { PlayerRepository } from "../repositories/PlayerRepository";
import type { DbClient } from "./client";

/** 전체 재계산 한 번의 쓰기에 쓰는 저장소. 모두 같은 트랜잭션 커넥션에서 실행된다 */
export interface RatingWriteRepositories {
  players: Pick<PlayerRepository, "updateDuprState">;
  matches: Pick<MatchRepository, "fillMissingParticipantDuprSnapshots">;
  playerRatingChangeLogs: Pick<
    PlayerRatingChangeLogRepository,
    "create" | "replaceMatchCompleted"
  >;
  officialDuprAdjustmentLogs: Pick<OfficialDuprAdjustmentLogRepository, "create">;
}

/**
 * 전체 재계산(공식 DUPR 반영 포함)의 쓰기를 한 트랜잭션으로 커밋한다.
 * fn이 실패하면 롤백해 평점·참가자 스냅샷·로그 어느 것도 바뀌지 않는다.
 * 평점 쓰기 잠금(RatingWriteLock) 안에서 부르며, 잠금과는 다른 커넥션이다(잠금은 직렬화만 맡는다).
 * fn 안의 쓰기는 넘겨받은 저장소로만 한다. 풀 저장소로 쓰면 이 트랜잭션 밖에서 따로 커밋된다.
 */
export class RatingWriteTransaction {
  constructor(private readonly client: Pick<DbClient, "transaction">) {}

  async run<T>(
    fn: (repositories: RatingWriteRepositories) => Promise<T>,
  ): Promise<T> {
    const transaction = await this.client.transaction("write");
    let committed = false;
    try {
      const result = await fn({
        players: new PlayerRepository(transaction.db),
        matches: new MatchRepository(transaction.db, transaction),
        playerRatingChangeLogs: new PlayerRatingChangeLogRepository(
          transaction.db,
          transaction,
        ),
        officialDuprAdjustmentLogs: new OfficialDuprAdjustmentLogRepository(
          transaction.db,
        ),
      });
      await transaction.commit();
      committed = true;
      return result;
    } finally {
      if (!committed) {
        transaction.close();
      }
    }
  }
}
