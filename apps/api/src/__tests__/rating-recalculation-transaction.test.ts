import {
  officialDuprAdjustmentLogs,
  playerRatingChangeLogs,
  RatingWriteTransaction,
} from "@pkpkdupr/db";
import type { Match } from "@pkpkdupr/shared/match";
import type { Player } from "@pkpkdupr/shared/player";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { AuthService } from "../services/AuthService";

/** postgres.js 3.4.9는 파라미터가 이 수 이상인 문장을 MAX_PARAMETERS_EXCEEDED로 거부한다 */
const POSTGRES_MAX_PARAMETERS = 65_534;
const MATCH_COMPLETED_COLUMN_COUNT = 8;
const NOW = new Date("2026-12-03T12:00:00.000Z");
const MINUTE_MS = 60 * 1000;

const players = ["anchor", "partner", "opponent-a", "opponent-b", "admin"].map(
  (id): Player & { authUserId: string | null } => ({
    id,
    username: id,
    gender: "M",
    status: "active",
    isGuest: false,
    duprRating: null,
    authUserId: null,
    createdAt: NOW,
    updatedAt: NOW,
  }),
);
const playerById = new Map(players.map((player) => [player.id, player]));

/** 평점 반영 복식 경기. 경기마다 참가자 4명의 경기별 로그가 생긴다 */
const buildDoublesMatches = (count: number): Match[] =>
  Array.from({ length: count }, (_, index) => {
    const completedAt = new Date(
      NOW.getTime() - (count - index) * 10 * MINUTE_MS,
    );
    const teamAWins = index % 3 !== 0;
    return {
      ratingExcluded: false,
      id: `Mrecalc${index}`,
      type: "men-doubles",
      source: "player_created",
      creatorPlayerId: "anchor",
      status: "completed",
      teams: [
        {
          id: "team-a",
          name: "Team A",
          players: [playerById.get("anchor")!, playerById.get("partner")!],
        },
        {
          id: "team-b",
          name: "Team B",
          players: [
            playerById.get("opponent-a")!,
            playerById.get("opponent-b")!,
          ],
        },
      ],
      scores: [teamAWins ? { scoreA: 11, scoreB: 7 } : { scoreA: 8, scoreB: 11 }],
      resultSubmittedByPlayerId: "anchor",
      resultSubmittedAt: completedAt,
      location: "Court",
      matchStartsAt: completedAt,
      completedAt,
      createdAt: completedAt,
      updatedAt: completedAt,
    };
  });

type Statement = { sql: string; args: unknown[] };
type RawStatement = string | { sql: string; args?: unknown[] };

const isMatchCompletedInsert = (statement: Statement) =>
  statement.sql.startsWith("INSERT INTO player_rating_change_logs");

/**
 * 재계산 쓰기 트랜잭션을 흉내 낸다.
 * - execute: postgres.js처럼 파라미터 한도 이상인 문장을 거부하는 raw SQL 실행기
 * - db: drizzle insert/select 체인. select는 limit이 있으면 그 테이블에 마지막으로 넣은 행만 돌려준다
 *   (저장소 create가 넣은 직후 같은 행을 다시 읽는 순서를 따른다)
 */
const createFakeTransaction = (
  options: {
    failStatement?: (statement: Statement, index: number) => boolean;
  } = {},
) => {
  const events: string[] = [];
  const statements: Statement[] = [];
  const rowsByTable = new Map<unknown, Record<string, unknown>[]>();
  const execute = vi.fn(async (raw: RawStatement) => {
    const statement =
      typeof raw === "string"
        ? { sql: raw, args: [] }
        : { sql: raw.sql.trim(), args: raw.args ?? [] };
    if (statement.args.length >= POSTGRES_MAX_PARAMETERS) {
      throw new Error("MAX_PARAMETERS_EXCEEDED");
    }
    if (options.failStatement?.(statement, statements.length)) {
      throw new Error("쓰기 실패");
    }
    statements.push(statement);
    return { rows: [], rowsAffected: 0 };
  });
  const transactionDb = {
    insert: (table: unknown) => ({
      values: async (row: Record<string, unknown>) => {
        rowsByTable.set(table, [...(rowsByTable.get(table) ?? []), row]);
      },
    }),
    select: () => {
      let table: unknown;
      let latestOnly = false;
      const chain = {
        from: (from: unknown) => {
          table = from;
          return chain;
        },
        where: () => chain,
        orderBy: () => chain,
        limit: () => {
          latestOnly = true;
          return chain;
        },
        then: (
          resolve: (rows: Record<string, unknown>[]) => unknown,
          reject: (error: unknown) => unknown,
        ) => {
          const rows = rowsByTable.get(table) ?? [];
          return Promise.resolve(latestOnly ? rows.slice(-1) : [...rows]).then(
            resolve,
            reject,
          );
        },
      };
      return chain;
    },
  };
  const transaction = {
    db: transactionDb,
    execute,
    commit: vi.fn(async () => {
      events.push("commit");
    }),
    close: vi.fn(() => {
      events.push("rollback");
    }),
  };
  return { transaction, statements, rowsByTable, events };
};

describe("평점 전체 재계산 쓰기 트랜잭션", () => {
  let fake: ReturnType<typeof createFakeTransaction>;
  let transactionUpdateDuprState: ReturnType<typeof vi.fn>;
  let poolWrites: Array<{ mock: { calls: unknown[] } }>;
  let rebuildPlayers: ReturnType<typeof vi.fn>;
  let service: AuthService;

  /** 실제 RatingWriteTransaction을 가짜 트랜잭션으로 돌린다. 회원 평점 쓰기만 감시용 저장소로 바꾼다 */
  const useFakeTransaction = (
    options: Parameters<typeof createFakeTransaction>[0] = {},
  ) => {
    fake = createFakeTransaction(options);
    const runner = new RatingWriteTransaction({
      transaction: vi.fn(async () => fake.transaction),
    } as never);
    vi.spyOn(db.ratingWriteTransaction, "run").mockImplementation((fn) =>
      runner.run((repositories) =>
        fn({
          ...repositories,
          players: { updateDuprState: transactionUpdateDuprState },
        }),
      ),
    );
  };

  beforeEach(() => {
    // 조정 로그 시각(지금)이 모든 경기보다 뒤여야 공식값이 그대로 남는다
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.spyOn(db.ratingWriteLock, "run").mockImplementation((fn) => fn());
    vi.spyOn(db.players, "findAll").mockResolvedValue(players as never);
    vi.spyOn(db.players, "findById").mockImplementation(
      async (playerId) => playerById.get(playerId) as never,
    );
    vi.spyOn(db.officialDuprAdjustmentLogs, "findAll").mockResolvedValue([]);
    transactionUpdateDuprState = vi.fn(async (playerId: string, duprState) => ({
      ...playerById.get(playerId),
      duprRating: duprState,
    }));
    poolWrites = [
      vi.spyOn(db.players, "updateDuprState"),
      vi.spyOn(db.matches, "fillMissingParticipantDuprSnapshots"),
      vi.spyOn(db.playerRatingChangeLogs, "create"),
      vi.spyOn(db.playerRatingChangeLogs, "replaceMatchCompleted"),
      vi.spyOn(db.officialDuprAdjustmentLogs, "create"),
    ];
    service = new AuthService();
    rebuildPlayers = vi.fn(async () => {
      fake.events.push("refresh");
    });
    service.setPlayerRatingChartProjectionRefresher({ rebuildPlayers });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const expectNoPoolWrites = () => {
    for (const spy of poolWrites) {
      expect(spy.mock.calls).toHaveLength(0);
    }
  };

  it("복식 2,048경기(경기별 로그 8,192행)를 파라미터 한도 안의 여러 문장으로 한 트랜잭션에 넣는다", async () => {
    useFakeTransaction();
    const matchCount = 2_048;
    // 나누지 않은 한 문장이면 postgres.js가 거부하는 크기다
    expect(matchCount * 4 * MATCH_COMPLETED_COLUMN_COUNT).toBeGreaterThanOrEqual(
      POSTGRES_MAX_PARAMETERS,
    );

    const summary = await service.recalculateDuprRatings(
      async () => buildDoublesMatches(matchCount),
      {
        source: "manual_recalculation",
        sourceLogId: "manual-recalculation-1",
        perMatchLogs: true,
      },
    );

    expect(summary.perMatchLogCount).toBe(8_192);
    const deleteIndex = fake.statements.findIndex((statement) =>
      statement.sql.startsWith("DELETE FROM player_rating_change_logs"),
    );
    const inserts = fake.statements.filter(isMatchCompletedInsert);
    expect(deleteIndex).toBeGreaterThanOrEqual(0);
    expect(fake.statements.indexOf(inserts[0])).toBeGreaterThan(deleteIndex);
    expect(inserts.length).toBeGreaterThan(1);
    for (const insert of inserts) {
      expect(insert.args.length).toBeLessThan(POSTGRES_MAX_PARAMETERS);
    }
    const insertedIds = inserts.flatMap((insert) =>
      insert.args.filter(
        (_, index) => index % MATCH_COMPLETED_COLUMN_COUNT === 0,
      ),
    );
    expect(insertedIds).toHaveLength(8_192);
    expect(insertedIds).toEqual(summary.perMatchLogs.map((log) => log.id));

    // 집계 로그·회원 평점도 같은 트랜잭션 저장소로 쓰고, 차트 갱신은 커밋 뒤에 한다
    expect(fake.rowsByTable.get(playerRatingChangeLogs)).toHaveLength(
      summary.ratingChangeLogs.length,
    );
    expect(summary.ratingChangeLogs.length).toBeGreaterThan(0);
    expect(transactionUpdateDuprState).toHaveBeenCalled();
    expect(fake.transaction.commit).toHaveBeenCalledTimes(1);
    expect(fake.transaction.close).not.toHaveBeenCalled();
    expect(fake.events).toEqual(["commit", "refresh"]);
    expectNoPoolWrites();
  });

  it("경기별 로그 교체 중 쓰기가 실패하면 커밋하지 않고 롤백한다", async () => {
    let insertCount = 0;
    useFakeTransaction({
      // 두 번째 경기별 로그 insert에서 실패시킨다(앞 문장은 이미 실행됨)
      failStatement: (statement) =>
        isMatchCompletedInsert(statement) && ++insertCount === 2,
    });

    await expect(
      service.recalculateDuprRatings(async () => buildDoublesMatches(200), {
        source: "manual_recalculation",
        sourceLogId: "manual-recalculation-2",
        perMatchLogs: true,
      }),
    ).rejects.toThrow("쓰기 실패");

    // 회원 평점·집계 로그·첫 insert는 트랜잭션 안에서 실행됐지만 커밋되지 않는다
    expect(transactionUpdateDuprState).toHaveBeenCalled();
    expect(fake.rowsByTable.get(playerRatingChangeLogs)?.length).toBeGreaterThan(
      0,
    );
    expect(fake.statements.filter(isMatchCompletedInsert)).toHaveLength(1);
    expect(fake.transaction.commit).not.toHaveBeenCalled();
    expect(fake.transaction.close).toHaveBeenCalledTimes(1);
    expect(rebuildPlayers).not.toHaveBeenCalled();
    expectNoPoolWrites();
  });

  it("경기별 로그에 없지만 평점이 바뀐 회원(마지막 평점 반영 경기가 지워진 회원)도 차트를 다시 만든다", async () => {
    useFakeTransaction();
    // 지워진 경기로 평점이 남아 있던 회원. 남은 경기가 없어 재계산하면 평점이 사라진다
    const leftover = {
      ...playerById.get("admin")!,
      duprRating: {
        rating: { doubles: 3.4 },
        reliability: { doubles: 10 },
        metric: "dupr",
      },
    };
    vi.mocked(db.players.findAll).mockResolvedValue(
      players.map((player) =>
        player.id === "admin" ? leftover : player,
      ) as never,
    );

    const summary = await service.recalculateDuprRatings(
      async () => buildDoublesMatches(3),
      {
        source: "manual_recalculation",
        sourceLogId: "manual-recalculation-3",
        perMatchLogs: true,
      },
    );

    expect(summary.perMatchLogs.some((log) => log.playerId === "admin")).toBe(
      false,
    );
    const rebuilt = rebuildPlayers.mock.calls[0]![0] as string[];
    expect(rebuilt).toEqual(
      expect.arrayContaining(["anchor", "partner", "opponent-a", "opponent-b", "admin"]),
    );
  });

  describe("공식 DUPR 반영", () => {
    const input = {
      playerId: "anchor",
      changedByPlayerId: "admin",
      ratings: { doubles: 4 },
      confidence: { doubles: 90 },
    };

    it("조정 로그부터 경기별 로그까지 한 트랜잭션으로 커밋하고, 커밋 전 조정 로그를 계산에 넣는다", async () => {
      useFakeTransaction();

      const result = await service.applyOfficialDuprAdjustment(
        input,
        async () => buildDoublesMatches(3),
      );

      const officialRows = fake.rowsByTable.get(officialDuprAdjustmentLogs);
      expect(officialRows).toHaveLength(1);
      expect(result.log.id).toBe(officialRows?.[0].id);
      expect(
        transactionUpdateDuprState.mock.calls.find(
          ([playerId]) => playerId === "anchor",
        )?.[1],
      ).toMatchObject({ rating: { doubles: 4 } });
      expect(
        result.ratingChangeLogs.every(
          (log) =>
            log.source === "official_adjustment_recalculation" &&
            log.sourceLogId === result.log.id,
        ),
      ).toBe(true);
      expect(fake.statements.filter(isMatchCompletedInsert)).toHaveLength(1);
      expect(fake.events).toEqual(["commit", "refresh"]);
      expectNoPoolWrites();
    });

    it("재계산 쓰기가 실패하면 조정 로그도 커밋하지 않는다", async () => {
      useFakeTransaction({ failStatement: isMatchCompletedInsert });

      await expect(
        service.applyOfficialDuprAdjustment(input, async () =>
          buildDoublesMatches(3),
        ),
      ).rejects.toThrow("쓰기 실패");

      expect(fake.rowsByTable.get(officialDuprAdjustmentLogs)).toHaveLength(1);
      // 실패한 시도의 official_adjustment_recalculation 집계 로그는 만들지 않는다
      expect(fake.rowsByTable.get(playerRatingChangeLogs)).toBeUndefined();
      expect(fake.transaction.commit).not.toHaveBeenCalled();
      expect(fake.transaction.close).toHaveBeenCalledTimes(1);
      expect(fake.events).toEqual(["rollback"]);
      expect(rebuildPlayers).not.toHaveBeenCalled();
      expectNoPoolWrites();
    });
  });
});
