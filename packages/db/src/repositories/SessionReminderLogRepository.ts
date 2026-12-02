import type { SessionReminderKind } from "@pkpkdupr/shared/push";
import { placeholders, type DbClient } from "../db/client";

const COLUMNS_PER_ROW = 4;

/**
 * 정기 세션 알림 발송 기록. (세션, 회원, 종류)마다 한 행이다.
 * 전송 전에 먼저 넣어(선점) 같은 날 예약 작업이 두 번·동시에 돌아도 한 회원은 종류마다 한 번만 받는다
 */
export class SessionReminderLogRepository {
  constructor(private readonly client: DbClient) {}

  /** 회원들의 발송 기록을 넣고, 이번에 새로 넣은(선점한) 회원 id만 돌려준다 */
  async claim(
    sessionId: string,
    kind: SessionReminderKind,
    playerIds: readonly string[],
    sentAt: Date,
  ): Promise<string[]> {
    const uniquePlayerIds = [...new Set(playerIds)];
    if (uniquePlayerIds.length === 0) return [];

    const sentAtSeconds = Math.floor(sentAt.getTime() / 1000);
    const values = uniquePlayerIds
      .map(
        (_, index) =>
          `(${placeholders(COLUMNS_PER_ROW, index * COLUMNS_PER_ROW + 1)})`,
      )
      .join(", ");
    const result = await this.client.execute({
      sql: `INSERT INTO session_reminder_logs (session_id, player_id, kind, sent_at)
            VALUES ${values}
            ON CONFLICT (session_id, player_id, kind) DO NOTHING
            RETURNING player_id AS "playerId"`,
      args: uniquePlayerIds.flatMap((playerId) => [
        sessionId,
        playerId,
        kind,
        sentAtSeconds,
      ]),
    });
    return result.rows.map((row) => String(row.playerId));
  }
}
