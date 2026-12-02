import { MatchRepository, matches } from "@pkpkdupr/db";
import type { Match } from "@pkpkdupr/shared/match";
import { describe, expect, it, vi } from "vitest";

const SESSION_ID = "Ssess001";

type StoredRow = { id: string; sessionId: string | null };

type Hydrate = (rows: StoredRow[], executor?: unknown) => Promise<Match[]>;

// select().from(table)로 어느 테이블을 읽었는지, where·orderBy가 걸렸는지 기록하는 가짜 executor.
// matches 조회는 rows를 돌려주고 그 밖의 테이블은 빈 목록이다.
const createRecordingExecutor = (rows: StoredRow[]) => {
  const reads: { table: unknown; where: boolean; orderBy: boolean }[] = [];
  const select = vi.fn(() => {
    const read = { table: undefined as unknown, where: false, orderBy: false };
    reads.push(read);
    const chain: Record<string, unknown> = {};
    chain.from = (table: unknown) => {
      read.table = table;
      return chain;
    };
    chain.where = () => {
      read.where = true;
      return chain;
    };
    chain.orderBy = () => {
      read.orderBy = true;
      return chain;
    };
    chain.limit = () => chain;
    chain.then = (resolve: (value: unknown[]) => unknown) =>
      resolve(read.table === matches ? rows : []);
    return chain;
  });
  return { db: { select }, select, reads };
};

const createRepository = (rows: StoredRow[]) => {
  const { db, select, reads } = createRecordingExecutor(rows);
  const repository = new MatchRepository(db, {
    execute: vi.fn(),
    transaction: vi.fn(),
  });
  const internals = repository as unknown as {
    loadAllMatches: () => Promise<Match[]>;
    hydrateMatches: Hydrate;
  };
  const loadAllMatches = vi.spyOn(internals, "loadAllMatches");
  const hydrateMatches = vi
    .spyOn(internals, "hydrateMatches")
    .mockImplementation(async (storedRows) =>
      storedRows.map((row) => ({ id: row.id }) as Match),
    );
  return { repository, select, reads, loadAllMatches, hydrateMatches };
};

describe("MatchRepository.findBySession", () => {
  // 정렬 키 자체는 DB가 적용하므로 여기서는 orderBy가 걸렸는지와 조회 순서를 유지하는지만 본다.
  it("동호회 전체 경기를 읽지 않고 matches를 세션 조건·정렬로 조회해 그 행만 조회 순서대로 조립한다", async () => {
    const rows: StoredRow[] = [
      { id: "Mscheduled", sessionId: SESSION_ID },
      { id: "Mcompleted2", sessionId: SESSION_ID },
      { id: "Mcompleted1", sessionId: SESSION_ID },
    ];
    const { repository, reads, loadAllMatches, hydrateMatches } =
      createRepository(rows);

    const result = await repository.findBySession(SESSION_ID);

    expect(loadAllMatches).not.toHaveBeenCalled();
    const matchReads = reads.filter((read) => read.table === matches);
    expect(matchReads).toHaveLength(1);
    expect(matchReads[0]).toMatchObject({ where: true, orderBy: true });
    expect(hydrateMatches).toHaveBeenCalledTimes(1);
    expect(hydrateMatches.mock.calls[0][0]).toEqual(rows);
    expect(result.map((match) => match.id)).toEqual([
      "Mscheduled",
      "Mcompleted2",
      "Mcompleted1",
    ]);
  });

  it("세션에 경기가 없으면 빈 배열이다", async () => {
    const { repository, hydrateMatches } = createRepository([]);

    await expect(repository.findBySession(SESSION_ID)).resolves.toEqual([]);
    expect(hydrateMatches).toHaveBeenCalledWith([]);
  });

  it("세션 id 형식이 맞지 않으면 쿼리 없이 빈 배열이다", async () => {
    const { repository, select, loadAllMatches, hydrateMatches } =
      createRepository([{ id: "Mmatch001", sessionId: SESSION_ID }]);

    await expect(repository.findBySession("invalid")).resolves.toEqual([]);
    expect(select).not.toHaveBeenCalled();
    expect(loadAllMatches).not.toHaveBeenCalled();
    expect(hydrateMatches).not.toHaveBeenCalled();
  });
});
