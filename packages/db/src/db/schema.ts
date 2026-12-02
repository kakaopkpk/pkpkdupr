import {
  boolean,
  customType,
  doublePrecision,
  integer,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  matchSourceValues,
  matchTypeValues,
} from "@pkpkdupr/shared/match";
import { PLAYER_STATUS_MESSAGE_MAX_LENGTH } from "@pkpkdupr/shared/player";
import type { SpecialMatch } from "@pkpkdupr/shared/specialMatch";

/**
 * 테이블 정의는 쿼리 빌더용이다. 실제 스키마는 supabase/migrations/*.sql이
 * 기준이며, 인덱스·제약 이름도 마이그레이션과 맞춘다.
 *
 * 타임스탬프는 Unix 초 BIGINT로 저장하고 저장소에는 Date로 노출한다.
 */
const unixTimestamp = customType<{ data: Date; driverData: number | string }>({
  dataType: () => "BIGINT",
  toDriver: (value) => Math.floor(value.getTime() / 1000),
  fromDriver: (value) => new Date(Number(value) * 1000),
});

const id = (name: string) => varchar(name, { length: 255 });

/**
 * username은 lower(username) 유니크 인덱스(players_username_lower_unique)로 대소문자 구분 없이 unique다.
 * drizzle 0.30 pg-core는 표현식 인덱스를 정의하지 못해 그 인덱스는 마이그레이션에만 있다.
 */
export const players = pgTable("players", {
  id: id("id").primaryKey(),
  username: varchar("username", { length: 191 }).notNull(),
  duprRating: text("dupr_rating"),
  /** 게스트만 null이다. 정회원 성별 필수는 api가 검사한다 */
  gender: varchar("gender", { length: 8 }),
  status: varchar("status", { length: 32 }).notNull(),
  /** 회원이 세션에서 추가한 게스트. Auth 계정 없이 active로 만든다 */
  isGuest: boolean("is_guest").notNull().default(false),
  /** 게스트를 추가한 회원과 세션. 정회원은 null이다 */
  guestAddedByPlayerId: id("guest_added_by_player_id"),
  guestAddedSessionId: id("guest_added_session_id"),
  avatarUrl: text("avatar_url"),
  affiliationsJson: text("affiliations_json"),
  statusMessage: varchar("status_message", {
    length: PLAYER_STATUS_MESSAGE_MAX_LENGTH,
  }),
  statusMessageBackgroundColor: varchar("status_message_background_color", {
    length: 32,
  }),
  /** Supabase Auth 사용자(auth.users.id). 관리자가 아직 계정을 발급하지 않은 회원은 null이다. */
  authUserId: uuid("auth_user_id").unique("players_auth_user_id_unique"),
  /** 관리자가 발급·초기화한 비밀번호를 아직 바꾸지 않은 상태. */
  isFirstLogin: boolean("is_first_login").notNull().default(false),
  /** 게스트가 정회원으로 승급된 시각. 승급 기록을 남기기 전 회원·일반 가입 회원·게스트는 null이다 */
  promotedAt: unixTimestamp("promoted_at"),
  /** 마지막으로 앱에 들어온 시각(GET /api/me). 들어온 적 없으면 null이다 */
  lastActiveAt: unixTimestamp("last_active_at"),
  /** 피클볼 기본 규칙 안내를 처음 끝까지 읽은 시각(업적 모범생). 읽지 않았으면 null이다 */
  rulesGuideCompletedAt: unixTimestamp("rules_guide_completed_at"),
  createdAt: unixTimestamp("created_at").notNull(),
  updatedAt: unixTimestamp("updated_at").notNull(),
});

/** 관리자 권한이 있는 회원. 관리자도 일반 회원으로 경기에 참여한다. */
export const playerAdmins = pgTable("player_admins", {
  playerId: id("player_id").primaryKey(),
  createdAt: unixTimestamp("created_at").notNull(),
});

export const playerCreationLogs = pgTable("player_creation_logs", {
  id: id("id").primaryKey(),
  playerId: id("player_id").notNull(),
  createdByPlayerId: id("created_by_player_id"),
  createdByUsername: varchar("created_by_username", { length: 191 }).notNull(),
  creationSource: varchar("creation_source", { length: 64 }).notNull(),
  createdAt: unixTimestamp("created_at").notNull(),
}, (table) => ({
  playerIdIndex: index("player_creation_logs_player_id_idx").on(table.playerId),
}));

export const playerStatusChangeLogs = pgTable("player_status_change_logs", {
  id: id("id").primaryKey(),
  playerId: id("player_id").notNull(),
  previousStatus: varchar("previous_status", { length: 32 }).notNull(),
  nextStatus: varchar("next_status", { length: 32 }).notNull(),
  changedByPlayerId: id("changed_by_player_id").notNull(),
  changedByUsername: varchar("changed_by_username", { length: 191 }).notNull(),
  changedAt: unixTimestamp("changed_at").notNull(),
}, (table) => ({
  playerIdIndex: index("player_status_change_logs_player_id_idx").on(
    table.playerId,
  ),
}));

export const playerRatingChangeLogs = pgTable("player_rating_change_logs", {
  id: id("id").primaryKey(),
  playerId: id("player_id").notNull(),
  source: varchar("source", { length: 64 }).notNull(),
  sourceLogId: id("source_log_id").notNull(),
  previousRatingJson: text("previous_rating_json").notNull(),
  nextRatingJson: text("next_rating_json").notNull(),
  deltaJson: text("delta_json").notNull(),
  createdAt: unixTimestamp("created_at").notNull(),
}, (table) => ({
  playerIdIndex: index("player_rating_change_logs_player_id_idx").on(
    table.playerId,
  ),
  sourceLogIdIndex: index("player_rating_change_logs_source_log_id_idx").on(
    table.source,
    table.sourceLogId,
  ),
}));

/**
 * 프로필 차트 전용 materialized view입니다. 원본 평점 로그는
 * playerRatingChangeLogs에 유지하고, 이 테이블은 최대 90일의 압축된 지점만
 * 보관합니다.
 */
export const playerRatingChartProjections = pgTable(
  "player_rating_chart_projections",
  {
    playerId: id("player_id").primaryKey(),
    generatedAt: unixTimestamp("generated_at").notNull(),
  },
);

export const playerRatingChartPoints = pgTable(
  "player_rating_chart_points",
  {
    id: id("id").primaryKey(),
    playerId: id("player_id").notNull(),
    category: varchar("category", { length: 16 }).notNull(),
    rating: doublePrecision("rating").notNull(),
    source: varchar("source", { length: 16 }).notNull(),
    pointAt: unixTimestamp("point_at").notNull(),
    generatedAt: unixTimestamp("generated_at").notNull(),
  },
  (table) => ({
    playerCategoryPointIndex: index(
      "player_rating_chart_points_player_category_point_at_idx",
    ).on(table.playerId, table.category, table.pointAt),
  }),
);

export const matches = pgTable("matches", {
  id: id("id").primaryKey(),
  type: varchar("type", { length: 32, enum: matchTypeValues }).notNull(),
  source: varchar("source", { length: 32, enum: matchSourceValues })
    .notNull()
    .default("player_created"),
  creatorPlayerId: id("creator_player_id").notNull(),
  name: varchar("name", { length: 255 }),
  sessionId: id("session_id"),
  sessionName: varchar("session_name", { length: 255 }),
  sessionDate: unixTimestamp("session_date"),
  status: varchar("status", { length: 32 }).notNull(),
  location: varchar("location", { length: 255 }).notNull(),
  courtName: varchar("court_name", { length: 255 }),
  matchStartsAt: unixTimestamp("match_starts_at").notNull(),
  completedAt: unixTimestamp("completed_at"),
  resultSubmittedByPlayerId: id("result_submitted_by_player_id"),
  resultSubmittedAt: unixTimestamp("result_submitted_at"),
  /** completed가 될 때 게스트가 낀 경기. 평점·평점 이력에서 빠진다(연승·업적·통계에는 센다) */
  ratingExcluded: boolean("rating_excluded").notNull().default(false),
  /** 대회 대진 라운드(1부터). 대진 경기만 값이 있고, status가 scheduled면 반드시 있다 */
  round: integer("round"),
  /** 경기 시작 때 판정한 특수 매치. 추천 카드·한 판 더로 시작한 경기만 값이 있고 그 밖은 null이다 */
  specialMatch: jsonb("special_match").$type<SpecialMatch>(),
  createdAt: unixTimestamp("created_at").notNull(),
  updatedAt: unixTimestamp("updated_at").notNull(),
}, (table) => ({
  sessionIdIndex: index("matches_session_id_idx").on(table.sessionId),
}));

export const matchSessions = pgTable(
  "match_sessions",
  {
    id: id("id").primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    date: unixTimestamp("date").notNull(),
    location: varchar("location", { length: 255 }).notNull(),
    createdAt: unixTimestamp("created_at").notNull(),
    updatedAt: unixTimestamp("updated_at").notNull(),
    /** 세션 종류(MatchSessionKind): regular·custom·tournament. regular만 regularDateKey를 가진다 */
    kind: varchar("kind", { length: 16 }).notNull().default("custom"),
    /** 정기 세션의 KST 날짜 키(YYYY-MM-DD). 날짜당 하나만 있다. 정기 세션이 아니면 null이다. */
    regularDateKey: varchar("regular_date_key", { length: 10 }),
    /** 서버가 자동으로 만든 정기 세션이면 true. 관리자가 직접 만든 정기 세션과 다른 종류는 false다 */
    autoCreated: boolean("auto_created").notNull().default(false),
    /** 회원 세션의 시작·종료 시각("HH:MM", KST). 시각 없이 만든 세션과 정기 세션은 null이다(정기 세션 시각은 저장소가 채운다). */
    startTime: varchar("start_time", { length: 5 }),
    endTime: varchar("end_time", { length: 5 }),
    /** 회원이 세션을 완료한 시각. 완료 전이면 null이다(자동 완료는 저장하지 않는다). */
    completedAt: unixTimestamp("completed_at"),
    /** 마지막으로 추천 매칭을 시작한 시각(그때 만든 경기의 matchStartsAt)과 회원. 시작한 적 없으면 null이다 */
    lastRecommendedAt: unixTimestamp("last_recommended_at"),
    lastRecommendedByPlayerId: id("last_recommended_by_player_id"),
  },
  (table) => ({
    nameDateUnique: uniqueIndex("match_sessions_name_date_unique").on(
      table.name,
      table.date,
    ),
    regularDateKeyUnique: uniqueIndex(
      "match_sessions_regular_date_key_unique",
    ).on(table.regularDateKey),
  }),
);

export const matchSessionParticipants = pgTable(
  "match_session_participants",
  {
    id: id("id").primaryKey(),
    sessionId: id("session_id").notNull(),
    playerId: id("player_id").notNull(),
    createdAt: unixTimestamp("created_at").notNull(),
  },
  (table) => ({
    sessionPlayerUnique: uniqueIndex(
      "match_session_participants_session_player_unique",
    ).on(table.sessionId, table.playerId),
  }),
);

export const matchScores = pgTable("match_scores", {
  id: id("id").primaryKey(),
  matchId: id("match_id").notNull(),
  scoreA: integer("score_a").notNull(),
  scoreB: integer("score_b").notNull(),
}, (table) => ({
  matchIdIndex: index("match_scores_match_id_idx").on(table.matchId),
}));

export const matchParticipants = pgTable("match_participants", {
  id: id("id").primaryKey(),
  matchId: id("match_id").notNull(),
  teamIndex: integer("team_index").notNull(),
  playerId: id("player_id").notNull(),
  duprRatingJson: text("dupr_rating_json"),
}, (table) => ({
  matchIdIndex: index("match_participants_match_id_idx").on(table.matchId),
  playerIdIndex: index("match_participants_player_id_idx").on(table.playerId),
  playerMatchIndex: index("match_participants_player_match_idx").on(
    table.playerId,
    table.matchId,
  ),
}));

export const officialDuprAdjustmentLogs = pgTable(
  "official_dupr_adjustment_logs",
  {
    id: id("id").primaryKey(),
    playerId: id("player_id").notNull(),
    changedByPlayerId: id("changed_by_player_id").notNull(),
    changedByUsername: varchar("changed_by_username", { length: 191 }).notNull(),
    ratingsJson: text("ratings_json").notNull(),
    confidenceJson: text("confidence_json").notNull(),
    previousRatingJson: text("previous_rating_json").notNull(),
    nextRatingJson: text("next_rating_json").notNull(),
    preUpdateAccuracyJson: text("pre_update_accuracy_json").notNull(),
    reason: text("reason"),
    createdAt: unixTimestamp("created_at").notNull(),
  },
  (table) => ({
    playerIdIndex: index("official_dupr_adjustment_logs_player_id_idx").on(
      table.playerId,
    ),
  }),
);

/**
 * 대회 최종 순위. 한 순위에 참가 단위의 선수 여러 명이 들어가고 position은 관리자가 고른 순서(0이 대표)다.
 * 한 세션에서 한 회원은 한 줄만 있고, 세션·회원이 지워지면 FK cascade로 함께 지워진다.
 */
export const matchSessionPlacements = pgTable(
  "match_session_placements",
  {
    sessionId: id("session_id").notNull(),
    playerId: id("player_id").notNull(),
    place: integer("place").notNull(),
    position: integer("position").notNull(),
  },
  (table) => ({
    pk: primaryKey({
      name: "match_session_placements_pkey",
      columns: [table.sessionId, table.playerId],
    }),
    playerIdIndex: index("match_session_placements_player_id_idx").on(
      table.playerId,
    ),
  }),
);

/** 경기 삭제 감사 로그. matchSnapshot은 지운 시점의 경기 전체(shared Match를 JSON으로 직렬화한 값)다. */
export const matchDeletionLogs = pgTable(
  "match_deletion_logs",
  {
    id: id("id").primaryKey(),
    matchId: id("match_id").notNull(),
    deletedByPlayerId: id("deleted_by_player_id").notNull(),
    deletedByAdmin: boolean("deleted_by_admin").notNull().default(false),
    matchSnapshot: jsonb("match_snapshot").notNull(),
    deletedAt: unixTimestamp("deleted_at").notNull(),
  },
  (table) => ({
    matchIdIndex: index("match_deletion_logs_match_id_idx").on(table.matchId),
  }),
);

/** 완료 경기 수정 감사 로그. 두 스냅샷은 고치기 전·후의 경기 전체(shared Match를 JSON으로 직렬화한 값)다. */
export const matchEditLogs = pgTable(
  "match_edit_logs",
  {
    id: id("id").primaryKey(),
    matchId: id("match_id").notNull(),
    editedByPlayerId: id("edited_by_player_id").notNull(),
    editedByAdmin: boolean("edited_by_admin").notNull().default(false),
    beforeSnapshot: jsonb("before_snapshot").notNull(),
    afterSnapshot: jsonb("after_snapshot").notNull(),
    editedAt: unixTimestamp("edited_at").notNull(),
  },
  (table) => ({
    matchIdIndex: index("match_edit_logs_match_id_idx").on(table.matchId),
  }),
);

/** 회원이 확인한 업적. 업적별로 확인할 때의 획득 경기(earnedMatchId, 경기와 무관한 업적은 null)를 남긴다 */
export const playerSeenAchievements = pgTable(
  "player_seen_achievements",
  {
    playerId: id("player_id").notNull(),
    achievementId: varchar("achievement_id", { length: 64 }).notNull(),
    earnedMatchId: id("earned_match_id"),
    seenAt: unixTimestamp("seen_at").notNull(),
  },
  (table) => ({
    pk: primaryKey({
      name: "player_seen_achievements_pkey",
      columns: [table.playerId, table.achievementId],
    }),
  }),
);

/** 세션 칭찬. 회원이 세션마다 한 번, 후보 한 명에게 보낸다(바꾸거나 취소할 수 없다). 세션·회원이 지워지면 함께 지워진다 */
export const sessionPraises = pgTable(
  "session_praises",
  {
    sessionId: id("session_id").notNull(),
    voterPlayerId: id("voter_player_id").notNull(),
    targetPlayerId: id("target_player_id").notNull(),
    createdAt: unixTimestamp("created_at").notNull(),
  },
  (table) => ({
    pk: primaryKey({
      name: "session_praises_pkey",
      columns: [table.sessionId, table.voterPlayerId],
    }),
    targetPlayerIdIndex: index("session_praises_target_player_id_idx").on(
      table.targetPlayerId,
    ),
  }),
);

/**
 * 정기 회차를 만들지 않는 KST 날짜. holiday=공휴일(예약 작업이 구글 공휴일 캘린더로 채움),
 * canceled=정기 쉬는 날(관리자가 지정했거나 자동 정기 세션을 지운 날). 여기 있는 날짜의 정기 세션은 자동 경로로 새로 만들지 않는다.
 */
export const regularSessionSkips = pgTable("regular_session_skips", {
  dateKey: varchar("date_key", { length: 10 }).primaryKey(),
  reason: varchar("reason", { length: 16 }).notNull(),
  createdAt: unixTimestamp("created_at").notNull(),
});

/** 회원 기기의 Web Push 구독. endpoint가 기본키이고 회원은 기기마다 여러 건을 가진다. 회원이 지워지면 함께 지워진다 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    playerId: id("player_id").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: unixTimestamp("created_at").notNull(),
  },
  (table) => ({
    playerIdIndex: index("push_subscriptions_player_id_idx").on(table.playerId),
  }),
);

/** 정기 세션 알림 발송 기록. (세션, 회원, 종류 day_before|same_day)마다 한 번만 보낸다. 세션·회원이 지워지면 함께 지워진다 */
export const sessionReminderLogs = pgTable(
  "session_reminder_logs",
  {
    sessionId: id("session_id").notNull(),
    playerId: id("player_id").notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    sentAt: unixTimestamp("sent_at").notNull(),
  },
  (table) => ({
    pk: primaryKey({
      name: "session_reminder_logs_pkey",
      columns: [table.sessionId, table.playerId, table.kind],
    }),
    playerIdIndex: index("session_reminder_logs_player_id_idx").on(
      table.playerId,
    ),
  }),
);
