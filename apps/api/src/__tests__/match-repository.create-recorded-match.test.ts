import { MatchRepository, type CreateMatchInput } from "@pkpkdupr/db";
import { generateEntityId } from "@pkpkdupr/shared/entityId";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const now = new Date("2026-12-03T19:00:00+09:00");
const nowSeconds = Math.floor(now.getTime() / 1000);

const player = (id: string) => ({ id, duprRating: null }) as never;

const buildInput = (
  overrides: Partial<CreateMatchInput> = {},
): CreateMatchInput => ({
  id: generateEntityId("match"),
  type: "mixed-doubles",
  source: "player_created",
  creatorPlayerId: "Pcreator",
  status: "completed",
  teams: [
    { id: "a", name: "A", players: [player("Pcreator"), player("Ppartner")] },
    { id: "b", name: "B", players: [player("Popp1"), player("Popp2")] },
  ],
  scores: [{ scoreA: 11, scoreB: 7 }],
  location: "야탑초등학교",
  matchStartsAt: now,
  completedAt: now,
  ...overrides,
});

/** 기존 경기 Mexisting: 팀 순서가 뒤집혀 저장된 같은 경기(팀 0 = 상대, 점수도 뒤집힘) */
const existingParticipantRows = [
  { match_id: "Mexisting", team_index: 0, player_id: "Popp2" },
  { match_id: "Mexisting", team_index: 0, player_id: "Popp1" },
  { match_id: "Mexisting", team_index: 1, player_id: "Ppartner" },
  { match_id: "Mexisting", team_index: 1, player_id: "Pcreator" },
];

const createRepository = (existingScore: { score_a: number; score_b: number }) => {
  const transaction = {
    execute: vi.fn(async ({ sql }: { sql: string; args: unknown[] }) => {
      if (sql.includes("FROM matches m")) {
        return { rows: existingParticipantRows, rowsAffected: 0 };
      }
      if (sql.includes("FROM match_scores")) {
        return {
          rows: [{ match_id: "Mexisting", ...existingScore }],
          rowsAffected: 0,
        };
      }
      return { rows: [], rowsAffected: 1 };
    }),
    commit: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    db: {},
  };
  const client = {
    execute: vi.fn(),
    transaction: vi.fn(async () => transaction),
  };
  const repository = new MatchRepository({}, client);
  const findById = vi
    .spyOn(MatchRepository.prototype, "findById")
    .mockImplementation(async (id: string) => ({ id }) as never);
  return { repository, transaction, findById };
};

const executedSql = (transaction: {
  execute: { mock: { calls: Array<[{ sql: string; args: unknown[] }]> } };
}) => transaction.execute.mock.calls.map(([statement]) => statement);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("db MatchRepository.createRecordedMatch", () => {
  it("요청자 잠금을 잡고, 60초 안 같은 팀·같은 점수(팀 순서 무관) 경기가 있으면 INSERT 없이 그 경기를 돌려준다", async () => {
    const { repository, transaction, findById } = createRepository({
      score_a: 7,
      score_b: 11,
    });

    const result = await repository.createRecordedMatch(buildInput(), 60);

    expect(result).toEqual({ match: { id: "Mexisting" }, duplicate: true });
    const statements = executedSql(transaction);
    expect(statements[0]).toEqual({
      sql: expect.stringContaining("pg_advisory_xact_lock(hashtext($1))"),
      args: ["pkpkdupr:record-match:Pcreator"],
    });
    expect(statements[1]!.sql).toContain("m.source = 'player_created'");
    expect(statements[1]!.args).toEqual(["Pcreator", nowSeconds - 60]);
    expect(statements.some(({ sql }) => sql.includes("INSERT"))).toBe(false);
    expect(transaction.commit).toHaveBeenCalledTimes(1);
    expect(transaction.close).not.toHaveBeenCalled();
    expect(findById).toHaveBeenCalledWith("Mexisting");
  });

  it("점수가 다르면 같은 트랜잭션에서 새로 저장한다", async () => {
    const { repository, transaction, findById } = createRepository({
      score_a: 11,
      score_b: 7,
    });
    const input = buildInput();

    const result = await repository.createRecordedMatch(input, 60);

    expect(result).toEqual({ match: { id: input.id }, duplicate: false });
    const statements = executedSql(transaction);
    // 잠금 → 후보 조회 → 점수 조회 뒤에 경기 INSERT
    expect(statements[0]!.sql).toContain("pg_advisory_xact_lock");
    expect(
      statements.findIndex(({ sql }) => sql.includes("INSERT INTO matches")),
    ).toBeGreaterThan(2);
    expect(transaction.commit).toHaveBeenCalledTimes(1);
    expect(findById).toHaveBeenCalledWith(input.id);
  });

  it("팀 구성이 다르면 같은 점수여도 새로 저장한다", async () => {
    const { repository, transaction } = createRepository({
      score_a: 7,
      score_b: 11,
    });
    const input = buildInput({
      teams: [
        { id: "a", name: "A", players: [player("Pcreator"), player("Popp1")] },
        { id: "b", name: "B", players: [player("Ppartner"), player("Popp2")] },
      ],
    });

    const result = await repository.createRecordedMatch(input, 60);

    expect(result.duplicate).toBe(false);
    expect(
      executedSql(transaction).some(({ sql }) =>
        sql.includes("INSERT INTO matches"),
      ),
    ).toBe(true);
  });

  it("create는 중복 확인·잠금 없이 저장한다", async () => {
    const { repository, transaction } = createRepository({
      score_a: 7,
      score_b: 11,
    });
    const input = buildInput();

    const created = await repository.create(input);

    expect(created).toEqual({ id: input.id });
    const statements = executedSql(transaction);
    expect(statements[0]!.sql).toContain("INSERT INTO matches");
    expect(statements.some(({ sql }) => sql.includes("pg_advisory"))).toBe(
      false,
    );
  });
});
