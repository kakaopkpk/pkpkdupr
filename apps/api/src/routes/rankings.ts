import express from "express";
import {
  getSessionEndsAt,
  kstDateKeyToDate,
} from "@pkpkdupr/shared/session";
import { isEntityId } from "@pkpkdupr/shared/entityId";
import { type AchievementHoldersResponse } from "@pkpkdupr/shared/achievements";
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
  SESSION_HISTORY_DEFAULT_LIMIT,
  SESSION_HISTORY_MAX_LIMIT,
  buildAchievementRankingResponse,
  buildRankingResponse,
  buildRecordsInRange,
  buildRecordsPage,
  buildSessionHistory,
  buildSessionReport,
  countAchievementHolders,
  findEndedSessions,
  parseRecordsCursor,
  type RecordsPageEntry,
} from "../services/RankingService";
import {
  buildNewsFeedPage,
  parseNewsFeedCursor,
} from "../services/NewsFeedService";
import {
  attachTournamentPlacements,
  compareSessionDetailsByDay,
  loadActivePlayersById,
  matchRepository,
  toMatchSessionDetail,
} from "../appContext";
import { getAuthPayload } from "../http/auth";
import {
  loadRankingSource,
  RankingRequestError,
  sendRankingFailure,
} from "../http/rankingRequests";

export const rankingsRouter: express.Router = express.Router();

/** 0 이상 정수 쿼리 값. 숫자만으로 된 문자열이 아니거나 안전한 정수 범위를 넘으면 NaN */
const parseUnsignedIntegerQuery = (value: unknown): number => {
  const parsed =
    typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value)
      : NaN;
  return Number.isSafeInteger(parsed) ? parsed : NaN;
};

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

rankingsRouter.get("/api/rankings", async (req, res) => {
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

rankingsRouter.get("/api/session-reports", async (req, res) => {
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

rankingsRouter.get("/api/records", async (req, res) => {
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

rankingsRouter.get("/api/news-feed", async (req, res) => {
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

rankingsRouter.get("/api/schedule", async (req, res) => {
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
      now,
      { rankingContext: context },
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

rankingsRouter.get("/api/session-reports/:sessionId", async (req, res) => {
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

rankingsRouter.get("/api/achievements/holders", async (req, res) => {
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
