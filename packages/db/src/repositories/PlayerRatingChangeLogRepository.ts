import type { PlayerRatingChangeLog } from "@pkpkdupr/shared/player";
import { and, desc, eq, like } from "drizzle-orm";
import { playerRatingChangeLogs } from "../db/schema";
import {
  firstRow,
  placeholders,
  type RawStatementExecutor,
} from "../db/client";

export type CreatePlayerRatingChangeLogInput = PlayerRatingChangeLog;

const MATCH_COMPLETED_INSERT_COLUMNS = [
  "id",
  "player_id",
  "source",
  "source_log_id",
  "previous_rating_json",
  "next_rating_json",
  "delta_json",
  "created_at",
] as const;

/**
 * 경기별 로그 insert 한 문장의 행 수. postgres.js는 파라미터 65,534개 이상인 문장을 거부하므로
 * (행마다 8개) 나눠 보낸다. 참가자 스냅샷 채우기(fillMissingParticipantDuprSnapshots)와 같은 값이다.
 */
const MATCH_COMPLETED_INSERT_BATCH_SIZE = 500;

const parseJson = <T>(value: string): T => JSON.parse(value) as T;

const hydrateLog = (record: any): PlayerRatingChangeLog => ({
  id: record.id,
  playerId: record.playerId,
  source: record.source,
  sourceLogId: record.sourceLogId,
  previousRating: parseJson(record.previousRatingJson),
  nextRating: parseJson(record.nextRatingJson),
  delta: parseJson(record.deltaJson),
  createdAt: new Date(record.createdAt),
});

export class PlayerRatingChangeLogRepository {
  /** transaction은 db와 같은 트랜잭션 커넥션이다. 경기별 로그 교체(replaceMatchCompleted)에만 쓴다 */
  constructor(
    private db: any,
    private transaction?: RawStatementExecutor,
  ) {}

  async create(
    data: CreatePlayerRatingChangeLogInput,
  ): Promise<PlayerRatingChangeLog> {
    await this.db.insert(playerRatingChangeLogs).values({
      id: data.id,
      playerId: data.playerId,
      source: data.source,
      sourceLogId: data.sourceLogId,
      previousRatingJson: JSON.stringify(data.previousRating),
      nextRatingJson: JSON.stringify(data.nextRating),
      deltaJson: JSON.stringify(data.delta),
      createdAt: new Date(data.createdAt),
    });
    const created = await this.db
      .select()
      .from(playerRatingChangeLogs)
      .where(eq(playerRatingChangeLogs.id, data.id))
      .limit(1)
      .then(firstRow);

    if (!created) {
      throw new Error("점수 변동 로그 저장에 실패했습니다.");
    }
    return hydrateLog(created);
  }

  /**
   * 경기 완료 로그는 현재 레이팅 알고리즘을 완료 경기 전체에 재생한 결과다.
   * 재계산마다 누적하면 서로 다른 알고리즘/시점의 로그가 섞여 UI가 잘못된
   * 변동값을 표시할 수 있으므로, 한 번에 교체한다.
   * 지우기와 여러 insert가 한 트랜잭션이어야 하므로 트랜잭션을 받은 저장소(`RatingWriteTransaction`)에서만 부른다.
   */
  async replaceMatchCompleted(
    logs: CreatePlayerRatingChangeLogInput[],
  ): Promise<PlayerRatingChangeLog[]> {
    const transaction = this.transaction;
    if (!transaction) {
      throw new Error("경기별 평점 로그 교체는 트랜잭션 안에서만 할 수 있습니다.");
    }

    await transaction.execute({
      sql: "DELETE FROM player_rating_change_logs WHERE source = $1",
      args: ["match_completed"],
    });

    const columnCount = MATCH_COMPLETED_INSERT_COLUMNS.length;
    for (
      let offset = 0;
      offset < logs.length;
      offset += MATCH_COMPLETED_INSERT_BATCH_SIZE
    ) {
      const chunk = logs.slice(
        offset,
        offset + MATCH_COMPLETED_INSERT_BATCH_SIZE,
      );
      const values = chunk
        .map(
          (_, index) =>
            `(${placeholders(columnCount, index * columnCount + 1)})`,
        )
        .join(", ");
      await transaction.execute({
        sql: `INSERT INTO player_rating_change_logs (${MATCH_COMPLETED_INSERT_COLUMNS.join(", ")}) VALUES ${values}`,
        args: chunk.flatMap((log) => [
          log.id,
          log.playerId,
          log.source,
          log.sourceLogId,
          JSON.stringify(log.previousRating),
          JSON.stringify(log.nextRating),
          JSON.stringify(log.delta),
          Math.floor(new Date(log.createdAt).getTime() / 1000),
        ]),
      });
    }

    return logs;
  }

  async findAll(): Promise<PlayerRatingChangeLog[]> {
    const rows = await this.db
      .select()
      .from(playerRatingChangeLogs)
      .orderBy(desc(playerRatingChangeLogs.createdAt));
    return rows.map(hydrateLog);
  }

  async findByMatchId(matchId: string): Promise<PlayerRatingChangeLog[]> {
    const rows = await this.db
      .select()
      .from(playerRatingChangeLogs)
      .where(
        and(
          eq(playerRatingChangeLogs.source, "match_completed"),
          like(
            playerRatingChangeLogs.sourceLogId,
            `match-completed-${matchId}-%`,
          ),
        ),
      )
      .orderBy(desc(playerRatingChangeLogs.createdAt));
    return rows.map(hydrateLog);
  }

  async findByPlayerId(playerId: string): Promise<PlayerRatingChangeLog[]> {
    const rows = await this.db
      .select()
      .from(playerRatingChangeLogs)
      .where(eq(playerRatingChangeLogs.playerId, playerId))
      .orderBy(desc(playerRatingChangeLogs.createdAt));
    return rows.map(hydrateLog);
  }
}
