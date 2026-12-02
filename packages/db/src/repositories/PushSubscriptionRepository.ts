import { placeholders, type DbClient } from "../db/client";

export interface StoredPushSubscription {
  endpoint: string;
  playerId: string;
  p256dh: string;
  auth: string;
}

/**
 * 회원 기기의 Web Push 구독. endpoint가 기본키라 한 기기 구독은 한 회원에게만 묶인다.
 * 회원은 기기마다 한 건씩 여러 건을 가진다
 */
export class PushSubscriptionRepository {
  constructor(private readonly client: DbClient) {}

  /**
   * endpoint 기준으로 저장한다. 같은 endpoint가 있으면 키를 덮어쓰고,
   * 다른 회원에게 묶여 있으면(같은 기기에서 다른 회원이 로그인) 이 회원에게로 옮긴다
   */
  async upsert(
    subscription: StoredPushSubscription,
    createdAt: Date,
  ): Promise<void> {
    await this.client.execute({
      sql: `INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, created_at)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (endpoint) DO UPDATE SET
              player_id = EXCLUDED.player_id,
              p256dh = EXCLUDED.p256dh,
              auth = EXCLUDED.auth`,
      args: [
        subscription.endpoint,
        subscription.playerId,
        subscription.p256dh,
        subscription.auth,
        Math.floor(createdAt.getTime() / 1000),
      ],
    });
  }

  /** 그 회원의 그 endpoint만 지운다. 없으면 아무것도 하지 않는다 */
  async deleteForPlayer(playerId: string, endpoint: string): Promise<void> {
    await this.client.execute({
      sql: `DELETE FROM push_subscriptions WHERE endpoint = $1 AND player_id = $2`,
      args: [endpoint, playerId],
    });
  }

  /** push 서비스가 만료·해제로 답한 구독을 지운다 */
  async deleteByEndpoint(endpoint: string): Promise<void> {
    await this.client.execute({
      sql: `DELETE FROM push_subscriptions WHERE endpoint = $1`,
      args: [endpoint],
    });
  }

  /** 회원들의 구독 전부 */
  async findByPlayerIds(
    playerIds: readonly string[],
  ): Promise<StoredPushSubscription[]> {
    if (playerIds.length === 0) return [];
    const result = await this.client.execute({
      sql: `SELECT endpoint,
                   player_id AS "playerId",
                   p256dh,
                   auth
            FROM push_subscriptions
            WHERE player_id IN (${placeholders(playerIds.length)})
            ORDER BY player_id, endpoint`,
      args: [...playerIds],
    });
    return result.rows.map((row) => ({
      endpoint: String(row.endpoint),
      playerId: String(row.playerId),
      p256dh: String(row.p256dh),
      auth: String(row.auth),
    }));
  }
}
