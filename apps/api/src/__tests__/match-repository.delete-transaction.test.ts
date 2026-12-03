import {
  MatchNotFoundError,
  MatchRepository,
  MatchStaleUpdateError,
} from "@pkpkdupr/db";
import { describe, expect, it, vi } from "vitest";

const UPDATED_AT_SECONDS = 1_784_000_000;

const storedMatch = {
  id: "Mdelete1",
  type: "mixed-doubles",
  source: "player_created",
  creatorPlayerId: "player-1",
  name: null,
  sessionId: null,
  sessionName: null,
  status: "completed",
  resultSubmittedByPlayerId: null,
  resultSubmittedAt: null,
  location: "야탑초등학교",
  courtName: null,
  matchStartsAt: UPDATED_AT_SECONDS - 3600,
  createdAt: UPDATED_AT_SECONDS - 3600,
  completedAt: UPDATED_AT_SECONDS - 1800,
  updatedAt: UPDATED_AT_SECONDS,
};

// drizzle의 select().from().where().orderBy()/limit() 체인을 흉내 내는 조회 실행기. 호출 수를 센다.
const createSelectExecutor = (rows: unknown[]) => {
  const select = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const method of ["from", "where", "orderBy", "limit"]) {
      chain[method] = () => chain;
    }
    chain.then = (resolve: (value: unknown[]) => unknown) => resolve(rows);
    return chain;
  });
  return { select };
};

const createRepository = (options: {
  lockedRows?: Record<string, unknown>[];
  deletedRows?: Record<string, unknown>[];
  matchRows?: unknown[];
}) => {
  const lockedRows = options.lockedRows ?? [
    { status: "completed", updated_at: UPDATED_AT_SECONDS },
  ];
  const deletedRows = options.deletedRows ?? [{ status: "completed" }];
  const execute = vi.fn(async ({ sql }: { sql: string }) => {
    if (sql.includes("FOR UPDATE")) {
      return { rows: lockedRows, rowsAffected: 0 };
    }
    if (sql.includes("DELETE FROM matches")) {
      return { rows: deletedRows, rowsAffected: deletedRows.length };
    }
    return { rows: [], rowsAffected: 1 };
  });
  const transactionDb = createSelectExecutor(options.matchRows ?? [storedMatch]);
  const transaction = {
    execute,
    commit: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    db: transactionDb,
  };
  const poolDb = createSelectExecutor([storedMatch]);
  const client = { execute: vi.fn(), transaction: vi.fn(async () => transaction) };
  const repository = new MatchRepository(poolDb, client);
  return { repository, transaction, transactionDb, poolDb, client, execute };
};

type Statement = { sql: string; args: unknown[] };

// INSERT 문의 컬럼 목록에서 위치를 찾아 해당 컬럼에 바인딩된 값을 꺼낸다.
const argForColumn = (statement: Statement, column: string) => {
  const columnList = statement.sql.match(/\(([^)]*)\)\s*VALUES/)?.[1];
  const columns = columnList?.split(",").map((name) => name.trim()) ?? [];
  const index = columns.indexOf(column);
  if (index < 0) {
    throw new Error(`${column} 컬럼을 INSERT 문에서 찾지 못했습니다.`);
  }
  return statement.args[index];
};

const input = {
  logId: "log-1",
  deletedByPlayerId: "player-1",
  deletedByAdmin: false,
  deletedAt: new Date("2026-11-13T00:00:00.000Z"),
};

describe("MatchRepository.deleteRecordedMatch 커넥션 사용", () => {
  it("행 잠금을 쥔 동안 스냅샷을 트랜잭션 커넥션으로만 읽고 풀은 쓰지 않는다", async () => {
    const { repository, transaction, transactionDb, poolDb, client } =
      createRepository({});

    const result = await repository.deleteRecordedMatch("Mdelete1", input);

    expect(poolDb.select).not.toHaveBeenCalled();
    expect(client.execute).not.toHaveBeenCalled();
    expect(transactionDb.select).toHaveBeenCalled();
    expect(transaction.commit).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("completed");
    expect(result.match.id).toBe("Mdelete1");
  });

  it("반환 match와 감사 로그 matchSnapshot이 같은 내용이다", async () => {
    const { repository, execute } = createRepository({});

    const result = await repository.deleteRecordedMatch("Mdelete1", input);

    const logInsert = execute.mock.calls
      .map(([statement]) => statement as Statement)
      .find(({ sql }) => sql.includes("match_deletion_logs"));
    expect(logInsert).toBeDefined();
    expect(
      JSON.parse(String(argForColumn(logInsert!, "match_snapshot"))),
    ).toEqual(
      JSON.parse(JSON.stringify(result.match)),
    );
  });

  it("expectedUpdatedAt이 다르면 먼저 고쳤다는 오류로 롤백하고 삭제하지 않는다", async () => {
    const { repository, transaction, execute } = createRepository({});

    await expect(
      repository.deleteRecordedMatch("Mdelete1", {
        ...input,
        expectedUpdatedAt: new Date((UPDATED_AT_SECONDS - 5) * 1000),
      }),
    ).rejects.toBeInstanceOf(MatchStaleUpdateError);
    expect(transaction.commit).not.toHaveBeenCalled();
    expect(transaction.close).toHaveBeenCalledTimes(1);
    expect(
      execute.mock.calls.some(([{ sql }]) => sql.includes("DELETE FROM")),
    ).toBe(false);
  });

  it.each(["created", "completed"])(
    "expectedStatus가 scheduled인데 잠근 행이 %s면 롤백하고 삭제하지 않는다",
    async (status) => {
      const { repository, transaction, execute } = createRepository({
        lockedRows: [{ status, updated_at: UPDATED_AT_SECONDS }],
      });

      await expect(
        repository.deleteRecordedMatch("Mdelete1", {
          ...input,
          expectedStatus: "scheduled",
        }),
      ).rejects.toBeInstanceOf(MatchStaleUpdateError);
      expect(transaction.commit).not.toHaveBeenCalled();
      expect(transaction.close).toHaveBeenCalledTimes(1);
      expect(
        execute.mock.calls.some(([{ sql }]) => sql.includes("DELETE FROM")),
      ).toBe(false);
    },
  );

  it("expectedStatus가 잠근 행의 상태와 같으면 지운다", async () => {
    const { repository, transaction, execute } = createRepository({
      lockedRows: [{ status: "scheduled", updated_at: UPDATED_AT_SECONDS }],
      deletedRows: [{ status: "scheduled" }],
      matchRows: [{ ...storedMatch, status: "scheduled", completedAt: null }],
    });

    const result = await repository.deleteRecordedMatch("Mdelete1", {
      ...input,
      expectedStatus: "scheduled",
    });

    expect(result.status).toBe("scheduled");
    expect(transaction.commit).toHaveBeenCalledTimes(1);
    expect(
      execute.mock.calls.some(([{ sql }]) =>
        sql.includes("DELETE FROM matches"),
      ),
    ).toBe(true);
  });

  it("없는 경기는 MatchNotFoundError로 롤백한다", async () => {
    const { repository, transaction } = createRepository({ lockedRows: [] });

    await expect(
      repository.deleteRecordedMatch("Mdelete1", input),
    ).rejects.toBeInstanceOf(MatchNotFoundError);
    expect(transaction.commit).not.toHaveBeenCalled();
    expect(transaction.close).toHaveBeenCalledTimes(1);
  });

  it("스냅샷을 읽는 중 경기가 없으면 MatchNotFoundError로 롤백한다", async () => {
    const { repository, transaction } = createRepository({ matchRows: [] });

    await expect(
      repository.deleteRecordedMatch("Mdelete1", input),
    ).rejects.toBeInstanceOf(MatchNotFoundError);
    expect(transaction.close).toHaveBeenCalledTimes(1);
  });
});
