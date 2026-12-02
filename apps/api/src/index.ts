import cors from "cors";
import express from "express";
import { randomUUID } from "crypto";
import {
  getSessionEndsAt,
  kstDateKeyToDate,
} from "@pkpkdupr/shared/session";
import { isEntityId } from "@pkpkdupr/shared/entityId";
import {
  ACHIEVEMENTS,
  RULES_GUIDE_ACHIEVEMENT_ID,
  findUnseenAchievements,
  sumEarnedAchievementPoints,
  type AchievementHoldersResponse,
  type SeenAchievementRef,
  type UnseenAchievementsResponse,
} from "@pkpkdupr/shared/achievements";
import {
  PLAYER_AFFILIATION_MAX_COUNT,
  PLAYER_AFFILIATION_NAME_MAX_LENGTH,
  PLAYER_STATUS_MESSAGE_MAX_LENGTH,
} from "@pkpkdupr/shared/player";
import type {
  MemberListPlayer,
  Player,
  PlayerAffiliation,
} from "@pkpkdupr/shared/player";
import type {
  AchievementRankingResponse,
  MatchSessionHistoryResponse,
  RankingCategory,
  RankingResponse,
  RecordItem,
  RecordsResponse,
} from "@pkpkdupr/shared/ranking";
import type { NewsFeedResponse } from "@pkpkdupr/shared/newsFeed";
import {
  getScheduleMonthDateKeyRange,
  parseScheduleMonth,
  type ScheduleMonthResponse,
  type ScheduleSession,
} from "@pkpkdupr/shared/schedule";
import {
  type MeResponse,
} from "@pkpkdupr/shared/auth";
import { assertRequiredEnv } from "./config/env";
import {
  isDevMockDataEnabled,
} from "@pkpkdupr/db";
import { db, initDatabase } from "./db";
import {
  type AuthenticatedSession,
} from "./services/AuthService";
import {
  attachMatchRatingChanges,
  groupRatingChangeLogsByMatchId,
  PROFILE_RATING_TREND_WINDOW_DAYS,
  selectRatingTrendWindow,
} from "./services/PlayerRatingChartProjectionService";
import {
  buildPeakRating,
  buildPlayerProfileSummary,
} from "./services/PlayerProfileSummaryService";
import {
  SESSION_HISTORY_DEFAULT_LIMIT,
  SESSION_HISTORY_MAX_LIMIT,
  buildAchievementRankingResponse,
  buildRankingResponse,
  buildRecordsInRange,
  buildRecordsPage,
  buildSessionHistory,
  buildSessionReport,
  canEarnAchievements,
  countAchievementHolders,
  findEndedSessions,
  findPlayerEarnedAchievements,
  parseRecordsCursor,
  type RecordsPageEntry,
  toContextAchievementMatches,
} from "./services/RankingService";
import {
  buildNewsFeedPage,
  parseNewsFeedCursor,
} from "./services/NewsFeedService";
import {
  AvatarValidationError,
  buildAvatarObjectPath,
  buildAvatarPublicUrl,
  deleteAvatarObject,
  deleteAvatarObjectQuietly,
  getOwnedAvatarObjectPath,
  parseAvatarDataUrl,
  uploadAvatarObject,
} from "./services/AvatarStorage";
import { sensitiveResponseHeaders } from "./middleware/sensitiveResponseHeaders";
import { createDataChangeSignalMiddleware } from "./middleware/dataChangeSignal";
import { dataChangeSignal } from "./services/DataChangeSignal";
import { getRuntimeWaitUntil, isEdgeRuntime } from "./runtime";
import {
  attachTournamentPlacements,
  authService,
  compareSessionDetailsByDay,
  loadActivePlayersById,
  matchRepository,
  playerRatingChartProjectionService,
  toMatchSessionDetail,
} from "./appContext";
import {
  getAuthPayload,
  getAuthSession,
  sendAccountRequestFailure,
} from "./http/auth";
import {
  hasOwnProperty,
} from "./http/matchTeams";
import {
  loadRankingSource,
  RankingRequestError,
  sendRankingFailure,
} from "./http/rankingRequests";
import {
  loadCompletedMatches,
} from "./http/ratingRecalculation";
import { matchesRouter } from "./routes/matches";
import { matchSessionsRouter } from "./routes/matchSessions";
import { sessionPraiseRouter } from "./routes/sessionPraise";
import { adminMatchSessionsRouter } from "./routes/admin/matchSessions";
import { adminMatchesRouter } from "./routes/admin/matches";
import { adminPlayersRouter } from "./routes/admin/players";
import { cronRouter } from "./routes/cron";

const app: express.Express = express();
const PORT = process.env.PORT || 4000;
// 운영 origin은 CORS_ALLOWED_ORIGINS(쉼표 구분)로 주입하고, localhost 개발 origin은 항상 허용한다.
const DEV_ALLOWED_ORIGINS = [
  "http://localhost:8080",
  "http://127.0.0.1:8080",
  "http://localhost:3100",
  "http://127.0.0.1:3100",
];
const allowedOrigins = new Set([
  ...DEV_ALLOWED_ORIGINS,
  ...(process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
]);

app.use(
  cors({
    origin(origin, callback) {
      // 허용되지 않은 origin이면 CORS 헤더 없이 응답해 브라우저가 요청을 차단하게 한다.
      callback(null, !origin || allowedOrigins.has(origin));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type"],
  }),
);
app.use(express.json({ limit: "2mb" }));
app.use(sensitiveResponseHeaders);
// 쓰기 요청이 2xx로 끝나면 Realtime으로 바뀐 데이터 종류 신호를 보낸다(웹이 받아 다시 조회)
app.use(createDataChangeSignalMiddleware(dataChangeSignal));

app.use(matchesRouter);
app.use(matchSessionsRouter);
app.use(sessionPraiseRouter);
app.use(adminMatchSessionsRouter);
app.use(adminMatchesRouter);
app.use(adminPlayersRouter);
app.use(cronRouter);

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    message: "pkpkdupr API is running!",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/ping", (_req, res) => {
  res.json({ message: "pong" });
});

const toMeResponse = (session: AuthenticatedSession): MeResponse => ({
  ...session.player,
  isAdmin: session.payload.isAdmin,
  isFirstLogin: session.isFirstLogin,
});

app.get("/api/me", async (req, res) => {
  const session = await getAuthSession(req, res);
  if (!session) {
    return;
  }
  // 앱 진입 기록은 응답을 기다리게 하지 않는다. 실패는 recordAppEntry가 로그로 남긴다.
  const recording = authService.recordAppEntry(session.payload.playerId);
  getRuntimeWaitUntil()?.(recording);
  res.json(toMeResponse(session));
});

app.post("/api/me/password-changed", async (req, res) => {
  const session = await getAuthSession(req, res);
  if (!session) {
    return;
  }

  try {
    res.json(toMeResponse(await authService.markPasswordChanged(session)));
  } catch (error) {
    sendAccountRequestFailure(res, error);
  }
});

app.get("/api/players", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const [players, lastPlayedAtByPlayerId] = await Promise.all([
      authService.getPublicPlayers(),
      matchRepository.getLastPlayedAtByPlayerId(),
    ]);
    const memberList: MemberListPlayer[] = players.map((player) => ({
      ...player,
      lastPlayedAt: lastPlayedAtByPlayerId[player.id] ?? null,
    }));
    res.json(memberList);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get("/api/players/:playerId/profile-summary", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const playerId = req.params.playerId;
    const viewerPlayerId = decoded.playerId;
    // 회원 목록(active만)에 없는 비활성 회원도 이름·상태를 보이도록 요약에 함께 싣는다.
    // 없는 회원이면 평점 차트 projection을 만들기 전에 끝낸다
    const player = await authService.getPlayerById(playerId);
    if (!player) {
      return res.status(404).json({ error: "사용자를 찾을 수 없습니다." });
    }
    const now = new Date();
    const [result, ratingChangeLogs, viewerRatingChangeLogs, projection, rankingSource] =
      await Promise.all([
        matchRepository.findByPlayerId(playerId, 0, 10_000),
        matchRepository.getPlayerRatingChangeLogs(playerId),
        // 상대 전적의 "상대가 바꾼 내 평점"용. 본인 프로필이면 필요 없다
        viewerPlayerId === playerId
          ? Promise.resolve([])
          : matchRepository.getPlayerRatingChangeLogs(viewerPlayerId),
        playerRatingChartProjectionService.getOrRebuild(playerId),
        // 무패 세션·세션 지배자(세션 만료)·연승 저지·환영 인사·개근상 업적은 전체 원천이 필요해 함께 읽는다.
        // 실패해도 요약은 돌려주고 업적은 이 회원 경기로만 계산한다.
        loadRankingSource().catch((err) => {
          console.error("[PROFILE] 업적 원천 조회 실패", playerId, err);
          return null;
        }),
      ]);
    const matches = attachMatchRatingChanges(result.matches, ratingChangeLogs);
    const endedSessions = rankingSource
      ? findEndedSessions(rankingSource.context, rankingSource.sessions, now)
      : undefined;
    res.json({
      player,
      peakRating: buildPeakRating(ratingChangeLogs, player.duprRating),
      ...buildPlayerProfileSummary(
        matches,
        playerId,
        selectRatingTrendWindow(
          projection.history,
          PROFILE_RATING_TREND_WINDOW_DAYS,
        ),
        viewerPlayerId,
        now,
        endedSessions,
        groupRatingChangeLogsByMatchId(viewerRatingChangeLogs),
        rankingSource
          ? toContextAchievementMatches(rankingSource.context)
          : undefined,
      ),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

/** 0 이상 정수 쿼리 값. 숫자만으로 된 문자열이 아니거나 안전한 정수 범위를 넘으면 NaN */
const parseUnsignedIntegerQuery = (value: unknown): number => {
  const parsed =
    typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value)
      : NaN;
  return Number.isSafeInteger(parsed) ? parsed : NaN;
};

const normalizeProfileAffiliations = (value: unknown): PlayerAffiliation[] => {
  if (!Array.isArray(value)) {
    throw new Error("소속은 목록 형식이어야 합니다.");
  }
  if (value.length > PLAYER_AFFILIATION_MAX_COUNT) {
    throw new Error(`소속은 최대 ${PLAYER_AFFILIATION_MAX_COUNT}개까지 등록할 수 있습니다.`);
  }

  const names = new Set<string>();
  const affiliations = value.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("소속 정보가 올바르지 않습니다.");
    }
    const { name, isPrimary } = item as Record<string, unknown>;
    const normalizedName = typeof name === "string" ? name.trim() : "";
    if (!normalizedName) {
      throw new Error("소속명을 입력해 주세요.");
    }
    if (Array.from(normalizedName).length > PLAYER_AFFILIATION_NAME_MAX_LENGTH) {
      throw new Error(
        `소속명은 ${PLAYER_AFFILIATION_NAME_MAX_LENGTH}자 이하여야 합니다.`,
      );
    }
    const duplicateKey = normalizedName.replace(/\s+/g, " ").toLocaleLowerCase();
    if (names.has(duplicateKey)) {
      throw new Error("같은 소속을 중복 등록할 수 없습니다.");
    }
    names.add(duplicateKey);
    if (typeof isPrimary !== "boolean") {
      throw new Error("대표 소속 정보를 확인해 주세요.");
    }
    return { name: normalizedName, isPrimary };
  });

  const primaryCount = affiliations.filter((item) => item.isPrimary).length;
  if (affiliations.length > 0 && primaryCount !== 1) {
    throw new Error("대표 소속을 하나 지정해 주세요.");
  }
  return affiliations;
};

const normalizeStatusMessage = (value: unknown): string | null => {
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new Error("상태메시지는 문자열이어야 합니다.");
  }
  const message = value.trim();
  if (Array.from(message).length > PLAYER_STATUS_MESSAGE_MAX_LENGTH) {
    throw new Error(
      `상태메시지는 ${PLAYER_STATUS_MESSAGE_MAX_LENGTH}자 이하여야 합니다.`,
    );
  }
  return message || null;
};

const normalizeStatusMessageBackgroundColor = (value: unknown): string | null => {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error("상태메시지 배경색 형식이 올바르지 않습니다.");
  }
  return value.toUpperCase();
};

app.patch("/api/me/profile", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const input = req.body as Record<string, unknown>;
    const update: {
      affiliations?: PlayerAffiliation[];
      statusMessage?: string | null;
      statusMessageBackgroundColor?: string | null;
    } = {};
    // 아바타는 서버가 Storage에 올린 URL만 저장하므로 /api/me/avatar로만 바꿀 수 있다.
    if (hasOwnProperty(input, "avatarUrl")) {
      return res.status(400).json({
        error: "프로필 이미지는 /api/me/avatar로만 변경할 수 있습니다.",
      });
    }
    if (hasOwnProperty(input, "affiliations")) {
      update.affiliations = normalizeProfileAffiliations(input.affiliations);
    }
    if (hasOwnProperty(input, "statusMessage")) {
      update.statusMessage = normalizeStatusMessage(input.statusMessage);
      if (!update.statusMessage && !hasOwnProperty(input, "statusMessageBackgroundColor")) {
        update.statusMessageBackgroundColor = null;
      }
    }
    if (hasOwnProperty(input, "statusMessageBackgroundColor")) {
      update.statusMessageBackgroundColor = normalizeStatusMessageBackgroundColor(
        input.statusMessageBackgroundColor,
      );
    }

    const player = await authService.updatePlayerProfile(decoded.playerId, update);
    res.json(player);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/me/avatar", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const previousPlayer = await authService.getPlayerById(decoded.playerId);
    if (!previousPlayer) {
      return res.status(404).json({ error: "사용자를 찾을 수 없습니다." });
    }

    const { imageDataUrl } = req.body as { imageDataUrl?: unknown };
    const avatar = parseAvatarDataUrl(imageDataUrl);
    const objectPath = buildAvatarObjectPath(decoded.playerId, avatar.ext);
    const avatarUrl = buildAvatarPublicUrl(objectPath);

    await uploadAvatarObject(objectPath, avatar);

    let player: Player;
    try {
      player = await authService.updatePlayerProfile(decoded.playerId, {
        avatarUrl,
      });
    } catch (err) {
      await deleteAvatarObjectQuietly(objectPath);
      throw err;
    }

    await deleteAvatarObjectQuietly(
      getOwnedAvatarObjectPath(decoded.playerId, previousPlayer.avatarUrl),
    );

    res.json(player);
  } catch (err) {
    if (err instanceof AvatarValidationError) {
      return res.status(400).json({ error: err.message });
    }
    // Storage 응답 본문·서버 설정·DB 오류는 내부 정보이므로 로그로만 남긴다.
    console.error("[Avatar] 업로드 실패", err);
    res.status(500).json({ error: "프로필 이미지를 저장하지 못했습니다." });
  }
});

app.delete("/api/me/avatar", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const previousPlayer = await authService.getPlayerById(decoded.playerId);
    if (!previousPlayer) {
      return res.status(404).json({ error: "사용자를 찾을 수 없습니다." });
    }

    const previousObjectPath = getOwnedAvatarObjectPath(
      decoded.playerId,
      previousPlayer.avatarUrl,
    );
    // 객체를 먼저 지워 실패 시 avatar_url이 남아 다시 시도할 수 있게 한다.
    if (previousObjectPath) {
      await deleteAvatarObject(previousObjectPath);
    }

    const player = await authService.updatePlayerProfile(decoded.playerId, {
      avatarUrl: null,
    });

    res.json(player);
  } catch (err) {
    console.error("[Avatar] 삭제 실패", err);
    res.status(500).json({ error: "프로필 이미지를 삭제하지 못했습니다." });
  }
});

const parseRankingCategory = (value: unknown): RankingCategory => {
  if (value === undefined) {
    return "doubles";
  }
  if (value === "doubles" || value === "singles" || value === "achievements") {
    return value;
  }
  throw new RankingRequestError(
    "category는 doubles, singles, achievements 중 하나여야 합니다.",
    400,
  );
};

/** limit 쿼리: 생략이면 기본값, 양의 정수가 아니면 400, 최대값으로 자른다 */
const parseSessionHistoryLimit = (value: unknown): number => {
  if (value === undefined) {
    return SESSION_HISTORY_DEFAULT_LIMIT;
  }
  const limit = parseUnsignedIntegerQuery(value);
  if (Number.isNaN(limit) || limit < 1) {
    throw new RankingRequestError("limit은 1 이상의 정수여야 합니다.", 400);
  }
  return Math.min(limit, SESSION_HISTORY_MAX_LIMIT);
};

app.get("/api/rankings", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const category = parseRankingCategory(req.query.category);
    const now = new Date();
    const { context, sessions } = await loadRankingSource();
    const response: RankingResponse | AchievementRankingResponse =
      category === "achievements"
        ? buildAchievementRankingResponse(
            context,
            findEndedSessions(context, sessions, now),
          )
        : buildRankingResponse({ context, category, sessions, now });
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

app.get("/api/session-reports", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const limit = parseSessionHistoryLimit(req.query.limit);
    const playerId = req.query.playerId;
    if (playerId !== undefined && typeof playerId !== "string") {
      throw new RankingRequestError("playerId는 문자열이어야 합니다.", 400);
    }
    const { context, sessions } = await loadRankingSource();
    const response: MatchSessionHistoryResponse = {
      sessions: buildSessionHistory({
        context,
        sessions,
        limit,
        playerId: playerId?.trim() || undefined,
      }),
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

/** 기록 줄의 경기 id를 공개 Match로 바꾼다. 줄에 든 경기만 조회하고, 그새 사라진 경기는 뺀다 */
const hydrateRecordEntries = async (
  entries: RecordsPageEntry[],
): Promise<RecordItem[]> => {
  const matchesById = new Map(
    (
      await matchRepository.findByIds(
        entries.flatMap((entry) =>
          entry.kind === "match" ? [entry.matchId] : [],
        ),
      )
    ).map((match) => [match.id, match]),
  );
  return entries.flatMap((entry): RecordItem[] => {
    if (entry.kind === "session") return [entry];
    const match = matchesById.get(entry.matchId);
    return match ? [{ kind: "match", match }] : [];
  });
};

app.get("/api/records", async (req, res) => {
  try {
    const auth = await getAuthPayload(req, res);
    if (!auth) {
      return;
    }

    const limit = parseSessionHistoryLimit(req.query.limit);
    const playerId = req.query.playerId;
    if (playerId !== undefined && typeof playerId !== "string") {
      throw new RankingRequestError("playerId는 문자열이어야 합니다.", 400);
    }
    const rawCursor = req.query.cursor;
    const cursor =
      typeof rawCursor === "string" ? parseRecordsCursor(rawCursor) : null;
    if (rawCursor !== undefined && !cursor) {
      throw new RankingRequestError("cursor 형식이 올바르지 않습니다.", 400);
    }

    const { context, sessions } = await loadRankingSource();
    const page = buildRecordsPage({
      context,
      sessions,
      limit,
      cursor,
      playerId: playerId?.trim() || undefined,
      requesterId: auth.playerId,
    });
    const response: RecordsResponse = {
      items: await hydrateRecordEntries(page.entries),
      nextCursor: page.nextCursor,
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

app.get("/api/news-feed", async (req, res) => {
  try {
    const auth = await getAuthPayload(req, res);
    if (!auth) {
      return;
    }

    const rawCursor = req.query.cursor;
    const cursor =
      typeof rawCursor === "string" ? parseNewsFeedCursor(rawCursor) : null;
    if (rawCursor !== undefined && cursor == null) {
      throw new RankingRequestError("cursor 형식이 올바르지 않습니다.", 400);
    }

    const { context, sessions, players } = await loadRankingSource();
    const response: NewsFeedResponse = buildNewsFeedPage({
      context,
      sessions,
      players,
      endedSessions: findEndedSessions(context, sessions, new Date()),
      requesterId: auth.playerId,
      cursor,
    });
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

app.get("/api/schedule", async (req, res) => {
  try {
    const auth = await getAuthPayload(req, res);
    if (!auth) {
      return;
    }

    const month = req.query.month;
    if (typeof month !== "string" || !parseScheduleMonth(month)) {
      throw new RankingRequestError("month는 YYYY-MM 형식이어야 합니다.", 400);
    }
    const { fromDateKey, toDateKey } = getScheduleMonthDateKeyRange(month);

    const now = new Date();
    await matchRepository.cleanupExpired(now);
    const [monthSessions, activePlayersById, { context, sessions }] =
      await Promise.all([
        matchRepository.findSessionsInDateKeyRange(fromDateKey, toDateKey),
        loadActivePlayersById(),
        loadRankingSource(),
      ]);

    const entries = buildRecordsInRange({
      context,
      sessions,
      from: kstDateKeyToDate(fromDateKey),
      to: kstDateKeyToDate(toDateKey),
      requesterId: auth.playerId,
    });
    // 끝난 세션은 완료 경기가 있는(기록 줄이 있는) 세션만 남긴다.
    // 정리가 best-effort라 남은 빈 세션, 취소·진행 중 경기만 있던 세션은 일정에 보일 내용이 없다
    const recordedSessionIds = new Set(
      entries.flatMap((entry) =>
        entry.kind === "session" ? [entry.session.id] : [],
      ),
    );
    const scheduleSessions = await attachTournamentPlacements(
      monthSessions
        .map((session): ScheduleSession => {
          const isEnded =
            getSessionEndsAt(session.kind, session.date, session) <= now;
          return {
            ...toMatchSessionDetail(session, activePlayersById, now),
            isEnded,
          };
        })
        .filter(
          (session) => !session.isEnded || recordedSessionIds.has(session.id),
        ),
    );
    // 저장소가 시각 오름차순으로 주므로 날짜 키·정기 여부로만 다시 정렬한다(정렬은 안정적이다)
    scheduleSessions.sort(compareSessionDetailsByDay);

    const response: ScheduleMonthResponse = {
      sessions: scheduleSessions,
      records: await hydrateRecordEntries(entries),
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

app.get("/api/session-reports/:sessionId", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const sessionId = req.params.sessionId;
    if (!isEntityId(sessionId, "session")) {
      throw new RankingRequestError("유효한 세션 ID가 필요합니다.", 400);
    }
    const { context, sessions } = await loadRankingSource();
    const session = sessions.find((candidate) => candidate.id === sessionId);
    const report = session
      ? buildSessionReport({
          context,
          session,
          endedSessions: findEndedSessions(context, sessions, new Date()),
        })
      : null;
    if (!report) {
      throw new RankingRequestError("세션 리포트를 찾을 수 없습니다.", 404);
    }
    res.json(report);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

app.get("/api/achievements/holders", async (req, res) => {
  try {
    if (!(await getAuthPayload(req, res))) {
      return;
    }

    const { context, sessions } = await loadRankingSource();
    const response: AchievementHoldersResponse = {
      counts: countAchievementHolders(
        context,
        findEndedSessions(context, sessions, new Date()),
      ),
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

// player_seen_achievements.earned_match_id 길이
const MAX_ID_LENGTH = 255;
const ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS.map((definition) => definition.id));

/** POST /api/me/achievements/seen 본문. 형식이 틀리거나 모르는 업적이면 null */
const parseSeenAchievements = (body: unknown): SeenAchievementRef[] | null => {
  const items = (body as { achievements?: unknown } | null)?.achievements;
  if (!Array.isArray(items) || items.length > ACHIEVEMENTS.length) return null;
  const parsed: SeenAchievementRef[] = [];
  for (const item of items) {
    const { achievementId, earnedMatchId } = (item ?? {}) as Record<
      string,
      unknown
    >;
    if (
      typeof achievementId !== "string" ||
      !ACHIEVEMENT_IDS.has(achievementId)
    ) {
      return null;
    }
    // 받은 경기가 없는 모범생만 null이고, 나머지는 경기 id다
    if (achievementId === RULES_GUIDE_ACHIEVEMENT_ID) {
      if (earnedMatchId !== null) return null;
      parsed.push({ achievementId, earnedMatchId: null });
      continue;
    }
    if (
      typeof earnedMatchId !== "string" ||
      earnedMatchId.length === 0 ||
      earnedMatchId.length > MAX_ID_LENGTH
    ) {
      return null;
    }
    parsed.push({ achievementId, earnedMatchId });
  }
  return parsed;
};

app.get("/api/me/achievements/unseen", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const [{ context, sessions }, seen] = await Promise.all([
      loadRankingSource(),
      db.playerSeenAchievements.findByPlayerId(decoded.playerId),
    ]);
    // 게스트 본인은 업적을 받지 않는다
    const earned = canEarnAchievements(context, decoded.playerId)
      ? findPlayerEarnedAchievements(
          toContextAchievementMatches(context),
          findEndedSessions(context, sessions, new Date()),
          decoded.playerId,
        )
      : [];
    const response: UnseenAchievementsResponse = {
      achievements: findUnseenAchievements(earned, seen),
      points: sumEarnedAchievementPoints(earned),
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

/** 규칙 안내를 끝까지 읽음(모범생). 처음 시각만 남기므로 여러 번 불러도 같다 */
app.post("/api/me/rules-guide/complete", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    await db.players.markRulesGuideCompleted(decoded.playerId, new Date());
    res.status(204).end();
  } catch (err) {
    console.error("[RULES_GUIDE] 완독 저장 실패", err);
    res.status(500).json({ error: "규칙 안내 완독을 저장하지 못했습니다." });
  }
});

app.post("/api/me/achievements/seen", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const items = parseSeenAchievements(req.body);
    if (!items) {
      res.status(400).json({ error: "확인할 업적 형식이 올바르지 않습니다." });
      return;
    }
    await db.playerSeenAchievements.markSeen(
      decoded.playerId,
      items,
      new Date(),
    );
    res.status(204).end();
  } catch (err) {
    // DB 오류 문구에는 제약·컬럼 이름이 들어가므로 서버에만 남긴다
    console.error("[ACHIEVEMENT] 업적 확인 저장 실패", err);
    res.status(500).json({ error: "업적 확인을 저장하지 못했습니다." });
  }
});

export { app };

/** dev mock 경기는 평점 변경 로그 없이 들어오므로 시딩 직후 관리자 재계산과 같은 경로로 로그를 채운다 */
const recalculateDevMockRatings = async () => {
  await authService.recalculateDuprRatings(
    loadCompletedMatches,
    {
      source: "manual_recalculation",
      sourceLogId: `dev-mock-recalculation-${Date.now()}-${randomUUID()}`,
      perMatchLogs: true,
    },
  );
};

export const startServer = async () => {
  assertRequiredEnv();
  await initDatabase();
  await authService.seedDevAuthAccounts();
  if (isDevMockDataEnabled()) {
    await recalculateDevMockRatings();
  }
  return (app as any).listen(PORT, () => {
    console.log(`🚀 API Server running on http://localhost:${PORT}`);
  });
};

// Edge Runtime은 supabase/functions/api 진입점이 app을 서비스하므로 Node 부팅(시딩·listen)을 건너뛴다.
if (
  process.env.NODE_ENV !== "test" &&
  process.env.VITEST !== "true" &&
  !isEdgeRuntime()
) {
  startServer().catch((error) => {
    console.error("[API] Failed to start", error);
    process.exit(1);
  });
}
