import cors from "cors";
import express from "express";
import { randomUUID } from "crypto";
import { assertRequiredEnv } from "./config/env";
import {
  isDevMockDataEnabled,
} from "@pkpkdupr/db";
import { initDatabase } from "./db";
import { sensitiveResponseHeaders } from "./middleware/sensitiveResponseHeaders";
import { createDataChangeSignalMiddleware } from "./middleware/dataChangeSignal";
import { dataChangeSignal } from "./services/DataChangeSignal";
import { isEdgeRuntime } from "./runtime";
import {
  authService,
} from "./appContext";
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
import { meRouter } from "./routes/me";
import { playersRouter } from "./routes/players";
import { rankingsRouter } from "./routes/rankings";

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
app.use(meRouter);
app.use(playersRouter);
app.use(rankingsRouter);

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
