import type { Match } from "@pkpkdupr/shared/match";
import type { MatchSessionKind } from "@pkpkdupr/shared/session";
import {
  serializeStoredPlayerDupr,
  type Player,
  type PlayerRatingChangeLog,
  type StoredPlayerDupr,
} from "@pkpkdupr/shared/player";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { AuthService } from "../services/AuthService";
import {
  ScorePerformanceRatingService,
  type ScorePerformanceRatingCalculation,
} from "../services/ScorePerformanceRatingService";

const WARMUP_AT = new Date("2026-12-14T10:00:00.000Z");
const TOURNAMENT_AT = new Date("2026-12-17T10:30:00.000Z");

type TestPlayer = Player & { authUserId: string | null };
type StoredPlayerRow = NonNullable<Awaited<ReturnType<typeof db.players.findById>>>;
type StoredPlayerRows = Awaited<ReturnType<typeof db.players.findAll>>;
/** 평점 계산 비공개 메서드를 테스트에서 부르기 위한 형태 */
type RecalculatingService = {
  calculateDuprRecalculation: (matches: Match[]) => Promise<RecalculationResult>;
};

const createPlayer = (id: string): TestPlayer => ({
  id,
  username: id,
  gender: "M",
  status: "active",
  isGuest: false,
  duprRating: null,
  authUserId: null,
  createdAt: WARMUP_AT,
  updatedAt: WARMUP_AT,
});

const playerIds = ["low", "p2", "p3", "p4", "p5"];

const createDoublesMatch = (
  id: string,
  completedAt: Date,
  teams: [[string, string], [string, string]],
  scores: { scoreA: number; scoreB: number },
  sessionKind: MatchSessionKind,
): Match => ({
  ratingExcluded: false,
  id,
  type: "men-doubles",
  source: "player_created",
  creatorPlayerId: teams[0][0],
  session: {
    id: `session-${id}`,
    date: completedAt,
    location: "Court",
    kind: sessionKind,
  },
  status: "completed",
  teams: [
    { id: "team-a", name: "A", players: teams[0].map(createPlayer) },
    { id: "team-b", name: "B", players: teams[1].map(createPlayer) },
  ],
  scores: [scores],
  resultSubmittedByPlayerId: teams[0][0],
  resultSubmittedAt: completedAt,
  location: "Court",
  matchStartsAt: completedAt,
  completedAt,
  createdAt: completedAt,
  updatedAt: completedAt,
});

/** low는 몸풀기 경기를 하지 않아 대회 경기 때 신뢰도가 가장 낮다 */
const warmupMatch = createDoublesMatch(
  "Mwarmup",
  WARMUP_AT,
  [
    ["p2", "p3"],
    ["p4", "p5"],
  ],
  { scoreA: 11, scoreB: 6 },
  "custom",
);

const createMainMatch = (sessionKind: MatchSessionKind) =>
  createDoublesMatch(
    "Mmain",
    TOURNAMENT_AT,
    [
      ["low", "p2"],
      ["p3", "p4"],
    ],
    { scoreA: 11, scoreB: 7 },
    sessionKind,
  );

type RecalculationResult = {
  stateByPlayerId: Map<string, StoredPlayerDupr>;
};

/** 모든 회원을 기본 상태에서 시작해 경기를 다시 계산한다(관리자 전체 재계산과 같은 계산) */
const recalculate = async (matches: Match[]) => {
  vi.spyOn(db.players, "findAll").mockResolvedValue(
    playerIds.map(createPlayer) as unknown as StoredPlayerRows,
  );
  const service = new AuthService() as unknown as RecalculatingService;
  return await service.calculateDuprRecalculation(matches);
};

/** 저장된 회원 상태(startStates)에서 경기 하나를 증분 반영하고 저장한 새 상태를 돌려준다 */
const applyIncrementally = async (
  match: Match,
  startStates: Map<string, StoredPlayerDupr>,
  previousCompletedAt: Date | null,
) => {
  const records = new Map(
    playerIds.map((id) => [
      id,
      {
        ...createPlayer(id),
        duprRating: serializeStoredPlayerDupr(startStates.get(id)!),
      },
    ]),
  );
  const persistedStates = new Map<string, StoredPlayerDupr>();
  vi.spyOn(db.ratingWriteLock, "run").mockImplementation((fn) => fn());
  vi.spyOn(db.matches, "findById").mockImplementation(async (matchId) =>
    matchId === match.id ? match : undefined,
  );
  vi.spyOn(db.playerRatingChangeLogs, "findByMatchId").mockResolvedValue([]);
  vi.spyOn(db.matches, "findPreviousCompletedAt").mockResolvedValue(
    previousCompletedAt,
  );
  vi.spyOn(db.players, "findById").mockImplementation(
    async (playerId) =>
      records.get(playerId) as unknown as StoredPlayerRow | undefined,
  );
  vi.spyOn(db.players, "updateDuprState").mockImplementation(
    async (playerId, duprState) => {
      persistedStates.set(playerId, duprState);
      const next = {
        ...records.get(playerId)!,
        duprRating: serializeStoredPlayerDupr(duprState),
      };
      records.set(playerId, next);
      return next as unknown as StoredPlayerRow;
    },
  );
  vi.spyOn(db.matches, "fillMissingParticipantDuprSnapshots").mockResolvedValue(
    { updatedParticipantCount: 4, updatedMatchCount: 1 },
  );
  vi.spyOn(db.playerRatingChangeLogs, "create").mockImplementation(
    async (log: PlayerRatingChangeLog) => log,
  );

  const service = new AuthService();
  service.setPlayerRatingChartProjectionRefresher({
    rebuildPlayers: vi.fn().mockResolvedValue(undefined),
  });
  await service.applyMatchResultToRatings(match);
  return persistedStates;
};

/** 경기 id별로 ScorePerformanceRatingService.calculate가 낸 결과(참가자 순)를 모은다 */
const spyCalculations = () =>
  vi.spyOn(ScorePerformanceRatingService.prototype, "calculate");

const calculationsOf = (
  spy: ReturnType<typeof spyCalculations>,
): ScorePerformanceRatingCalculation[] =>
  spy.mock.results.map(
    (result) => result.value as ScorePerformanceRatingCalculation,
  );

describe("대회 세션 경기 평점 K-factor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("대회 경기는 신뢰도 낮은 회원도 K 0.08로, 대회가 아닌 경기는 신뢰도 표대로 계산한다", async () => {
    const tournamentSpy = spyCalculations();
    const tournament = await recalculate([
      warmupMatch,
      createMainMatch("tournament"),
    ]);
    const [warmupCalcs, mainCalcs] = [
      calculationsOf(tournamentSpy).slice(0, 4),
      calculationsOf(tournamentSpy).slice(4),
    ];
    // 몸풀기(회원 세션)는 신뢰도 0 → K 0.32
    expect(warmupCalcs.map((calc) => calc.kFactor)).toEqual([
      0.32, 0.32, 0.32, 0.32,
    ]);
    // 대회 경기는 신뢰도와 상관없이 K 0.08. low는 신뢰도 0으로 들어온다
    expect(mainCalcs.map((calc) => calc.oldConfidence)).toEqual([0, 1, 1, 1]);
    expect(mainCalcs.map((calc) => calc.kFactor)).toEqual([
      0.08, 0.08, 0.08, 0.08,
    ]);
    // 신뢰도 증가량은 평소대로다
    expect(tournament.stateByPlayerId.get("low")!.metrics.doubles.confidence)
      .toBeGreaterThan(0);
    vi.restoreAllMocks();

    const customSpy = spyCalculations();
    const custom = await recalculate([warmupMatch, createMainMatch("custom")]);
    expect(
      calculationsOf(customSpy)
        .slice(4)
        .map((calc) => calc.kFactor),
    ).toEqual([0.32, 0.32, 0.32, 0.32]);

    const lowDelta = (result: RecalculationResult) =>
      result.stateByPlayerId.get("low")!.rating.doubles - 3;
    expect(lowDelta(tournament)).toBeGreaterThan(0);
    expect(lowDelta(custom)).toBeGreaterThan(lowDelta(tournament) * 3);
  });

  it("대회 경기는 증분 반영과 전체 재계산이 같은 평점·신뢰도를 낸다", async () => {
    const mainMatch = createMainMatch("tournament");
    const afterWarmup = (await recalculate([warmupMatch])).stateByPlayerId;
    const recalculated = (await recalculate([warmupMatch, mainMatch]))
      .stateByPlayerId;
    vi.restoreAllMocks();

    const calculationSpy = spyCalculations();
    // p2·p3·p4는 몸풀기 경기를 했고 low는 처음이다. 둘 다 유예기간(14일) 안이라 감쇠가 없다
    const incremental = await applyIncrementally(
      mainMatch,
      afterWarmup,
      WARMUP_AT,
    );

    expect(
      calculationsOf(calculationSpy).map((calc) => calc.kFactor),
    ).toEqual([0.08, 0.08, 0.08, 0.08]);
    for (const playerId of ["low", "p2", "p3", "p4"]) {
      expect(incremental.get(playerId)).toEqual(recalculated.get(playerId));
    }
  });
});
