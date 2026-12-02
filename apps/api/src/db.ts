import {
  getDb,
  getDbClient,
  getDevMockUsernames,
  isDevMockDataEnabled,
  MatchDeletionLogRepository,
  MatchEditLogRepository,
  MatchRepository,
  OfficialDuprAdjustmentLogRepository,
  PlayerAdminRepository,
  PlayerCreationLogRepository,
  PlayerRatingChangeLogRepository,
  PlayerRatingChartProjectionRepository,
  PlayerRepository,
  PlayerSeenAchievementRepository,
  SessionPraiseRepository,
  PlayerStatusChangeLogRepository,
  PushSubscriptionRepository,
  SessionReminderLogRepository,
  RatingWriteLock,
  RecommendedMatchStartLock,
  TestDataRepository,
} from "@pkpkdupr/db";
import { isEdgeRuntime } from "./runtime";

// 연결 주소는 @pkpkdupr/db가 DATABASE_URL → SUPABASE_DB_URL 순으로 고른다.
if (
  isEdgeRuntime() &&
  !process.env.DATABASE_URL?.trim() &&
  process.env.SUPABASE_DB_URL
) {
  console.warn(
    "[DB] DATABASE_URL이 없어 SUPABASE_DB_URL로 연결합니다. 운영에서는 풀러(transaction mode) 주소를 DATABASE_URL로 설정하세요.",
  );
}

/**
 * api가 사용하는 저장소 인스턴스의 단일 생성 지점.
 * DB 연결 방식은 이 파일에서만 결정하고, 서비스·저장소 어댑터는 `db`만 참조한다.
 */
const drizzleDb = getDb();
const client = getDbClient();

const players = new PlayerRepository(drizzleDb, client);
const playerCreationLogs = new PlayerCreationLogRepository(drizzleDb);
const playerStatusChangeLogs = new PlayerStatusChangeLogRepository(drizzleDb);

export const db: {
  players: PlayerRepository;
  playerAdmins: PlayerAdminRepository;
  playerCreationLogs: PlayerCreationLogRepository;
  playerStatusChangeLogs: PlayerStatusChangeLogRepository;
  playerRatingChangeLogs: PlayerRatingChangeLogRepository;
  playerRatingChartProjections: PlayerRatingChartProjectionRepository;
  playerSeenAchievements: PlayerSeenAchievementRepository;
  sessionPraises: SessionPraiseRepository;
  pushSubscriptions: PushSubscriptionRepository;
  sessionReminderLogs: SessionReminderLogRepository;
  officialDuprAdjustmentLogs: OfficialDuprAdjustmentLogRepository;
  matches: MatchRepository;
  matchDeletionLogs: MatchDeletionLogRepository;
  matchEditLogs: MatchEditLogRepository;
  ratingWriteLock: RatingWriteLock;
  recommendedMatchStartLock: RecommendedMatchStartLock;
  testData: TestDataRepository;
} = {
  players,
  playerAdmins: new PlayerAdminRepository(drizzleDb),
  playerCreationLogs,
  playerStatusChangeLogs,
  playerRatingChangeLogs: new PlayerRatingChangeLogRepository(drizzleDb),
  playerRatingChartProjections: new PlayerRatingChartProjectionRepository(
    client,
  ),
  playerSeenAchievements: new PlayerSeenAchievementRepository(client),
  sessionPraises: new SessionPraiseRepository(client),
  pushSubscriptions: new PushSubscriptionRepository(client),
  sessionReminderLogs: new SessionReminderLogRepository(client),
  officialDuprAdjustmentLogs: new OfficialDuprAdjustmentLogRepository(
    drizzleDb,
  ),
  matches: new MatchRepository(drizzleDb, client),
  matchDeletionLogs: new MatchDeletionLogRepository(drizzleDb),
  matchEditLogs: new MatchEditLogRepository(drizzleDb),
  ratingWriteLock: new RatingWriteLock(client),
  recommendedMatchStartLock: new RecommendedMatchStartLock(client),
  testData: new TestDataRepository(
    drizzleDb,
    client,
    players,
    playerCreationLogs,
    playerStatusChangeLogs,
  ),
};

/**
 * (dev mock 활성 시) 시딩. 앱 시작 시 한 번 호출한다.
 * 스키마는 Supabase CLI가 supabase/migrations/를 적용해 준비하므로 여기서 만들지 않는다.
 */
export async function initDatabase(): Promise<void> {
  if (isDevMockDataEnabled()) {
    await db.testData.seedDevMockData();
    console.log(
      "[DB] Dev mock data seeded",
      getDevMockUsernames()
        .map(({ username, status }) => `${username}(${status})`)
        .join(", "),
    );
  }
}
