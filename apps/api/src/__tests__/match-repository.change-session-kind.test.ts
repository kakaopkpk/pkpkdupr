import { MatchRepository, RegularSessionConflictError } from "@pkpkdupr/db";
import { kstDateKeyToDate } from "@pkpkdupr/shared/session";
import { describe, expect, it, vi } from "vitest";

type Statement = { sql: string; args: unknown[] };

const toSeconds = (date: Date) => Math.floor(date.getTime() / 1000);

/** 잠근 세션 행과 공휴일·같은 날 정기 세션 유무를 정한 트랜잭션 목 */
const createRepository = (options: {
  session: Record<string, unknown> | null;
  holiday?: boolean;
  regularExists?: boolean;
}) => {
  const statements: Statement[] = [];
  const execute = vi.fn(async (statement: Statement) => {
    statements.push(statement);
    if (statement.sql.includes("FOR UPDATE")) {
      return { rows: options.session ? [options.session] : [] };
    }
    if (statement.sql.includes("FROM regular_session_skips")) {
      return { rows: options.holiday ? [{ "?column?": 1 }] : [] };
    }
    if (statement.sql.includes("WHERE regular_date_key = $1")) {
      return { rows: options.regularExists ? [{ "?column?": 1 }] : [] };
    }
    return { rows: [] };
  });
  const transaction = {
    execute,
    commit: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
  const client = { execute: vi.fn(), transaction: vi.fn(async () => transaction) };
  const repository = new MatchRepository({}, client);
  return { repository, transaction, statements };
};

const customRow = (dateKey: string) => ({
  kind: "custom",
  regular_date_key: null,
  date: String(toSeconds(kstDateKeyToDate(dateKey))),
});

const regularRow = (dateKey: string, autoCreated: boolean) => ({
  kind: "regular",
  regular_date_key: dateKey,
  auto_created: autoCreated,
  date: String(toSeconds(kstDateKeyToDate(dateKey, 18))),
});

describe("MatchRepository.changeSessionKind", () => {
  it("회원 세션을 대회로 바꾸면 종류만 고치고 나머지 필드도 같은 트랜잭션에서 고친다", async () => {
    const { repository, transaction, statements } = createRepository({
      session: customRow("2026-11-14"),
    });

    await expect(
      repository.changeSessionKind("Scustom1", "tournament", { name: "가을 대회" }),
    ).resolves.toBe(true);

    const kindUpdate = statements.find((s) => s.sql.includes("SET kind = $2"));
    expect(kindUpdate?.args.slice(0, 2)).toEqual(["Scustom1", "tournament"]);
    const fieldUpdate = statements.find((s) => s.sql.includes("name = $2"));
    expect(fieldUpdate?.args.slice(0, 2)).toEqual(["Scustom1", "가을 대회"]);
    expect(statements.some((s) => s.sql.includes("regular_session_skips"))).toBe(false);
    expect(transaction.commit).toHaveBeenCalled();
  });

  it("직접 만든 정기 세션을 다른 종류로 바꾸면 정기 시각을 남기고 정기 쉬는 날은 만들지 않는다", async () => {
    const { repository, statements } = createRepository({
      session: regularRow("2026-11-16", false),
    });

    await repository.changeSessionKind("Sregular", "tournament");

    const update = statements.find((s) => s.sql.includes("regular_date_key = NULL"));
    expect(update?.args.slice(0, 5)).toEqual([
      "Sregular",
      "tournament",
      toSeconds(kstDateKeyToDate("2026-11-16")),
      "18:00",
      "21:00",
    ]);
    expect(
      statements.some((s) => s.sql.includes("INSERT INTO regular_session_skips")),
    ).toBe(false);
  });

  it("자동 정기 세션은 다른 종류로 바꿀 수 없고 아무것도 커밋하지 않는다", async () => {
    const { repository, transaction, statements } = createRepository({
      session: regularRow("2026-11-16", true),
    });

    const result = repository.changeSessionKind("Sregular", "tournament");
    await expect(result).rejects.toBeInstanceOf(RegularSessionConflictError);
    await expect(result).rejects.toThrow("자동으로 만든 정기 세션은 종류를 바꿀 수 없어요.");
    expect(statements.some((s) => s.sql.includes("UPDATE match_sessions"))).toBe(false);
    expect(transaction.commit).not.toHaveBeenCalled();
  });

  it("자동 정기 세션도 종류를 그대로 두면 이름·장소는 고친다", async () => {
    const { repository, statements } = createRepository({
      session: regularRow("2026-11-16", true),
    });

    await expect(
      repository.changeSessionKind("Sregular", "regular", { name: "월요 정기" }),
    ).resolves.toBe(true);
    const fieldUpdate = statements.find((s) => s.sql.includes("name = $2"));
    expect(fieldUpdate?.args.slice(0, 2)).toEqual(["Sregular", "월요 정기"]);
  });

  it("정기로 바꾸면 그날 정기 세션이 되고 시각을 비운다", async () => {
    const { repository, statements } = createRepository({
      session: customRow("2026-11-19"),
    });

    await repository.changeSessionKind("Scustom1", "regular");

    const update = statements.find((s) => s.sql.includes("SET kind = 'regular'"));
    expect(update?.args.slice(0, 3)).toEqual([
      "Scustom1",
      "2026-11-19",
      toSeconds(kstDateKeyToDate("2026-11-19", 18)),
    ]);
    expect(update?.sql).toContain("start_time = NULL");
    expect(update?.sql).toContain("auto_created = false");
  });

  it.each([
    ["공휴일", { holiday: true }, "공휴일에는 정기 세션을 둘 수 없어요."],
    ["그날 정기 세션이 있는 날", { regularExists: true }, "그 날짜에는 이미 정기 세션이 있어요."],
  ])("%s에는 정기로 바꿀 수 없고 아무것도 커밋하지 않는다", async (_label, flags, message) => {
    const { repository, transaction, statements } = createRepository({
      session: customRow("2026-11-19"),
      ...flags,
    });

    const result = repository.changeSessionKind("Scustom1", "regular");
    await expect(result).rejects.toBeInstanceOf(RegularSessionConflictError);
    await expect(result).rejects.toThrow(message);
    expect(statements.some((s) => s.sql.includes("UPDATE match_sessions"))).toBe(false);
    expect(transaction.commit).not.toHaveBeenCalled();
    expect(transaction.close).toHaveBeenCalled();
  });

  it("없는 세션이면 false", async () => {
    const { repository } = createRepository({ session: null });

    await expect(repository.changeSessionKind("Snone001", "custom")).resolves.toBe(
      false,
    );
  });
});

describe("대회 순위 방식 저장", () => {
  it("종류 변경과 함께 순위 방식을 주면 같은 트랜잭션에서 방식을 쓰고 정정 표시를 지운다", async () => {
    const { repository, transaction, statements } = createRepository({
      session: customRow("2026-11-14"),
    });

    await repository.changeSessionKind("Scustom1", "tournament", {
      placementMethod: "rating_rise",
    });

    const fieldUpdate = statements.find((s) =>
      s.sql.includes("placement_method = $2"),
    );
    expect(fieldUpdate?.sql).toContain("placements_overridden = $3");
    expect(fieldUpdate?.args.slice(0, 3)).toEqual([
      "Scustom1",
      "rating_rise",
      false,
    ]);
    expect(transaction.commit).toHaveBeenCalled();
  });

  it("순위 방식 없이 종류를 바꾸면 방식과 정정 표시를 건드리지 않는다", async () => {
    const { repository, statements } = createRepository({
      session: { ...customRow("2026-11-14"), kind: "tournament" },
    });

    await repository.changeSessionKind("Scustom1", "custom");

    expect(
      statements.some(
        (s) =>
          s.sql.includes("placement_method") ||
          s.sql.includes("placements_overridden"),
      ),
    ).toBe(false);
  });

  it("순위를 바꾸면 같은 트랜잭션에서 정정 표시를 켠다(빈 배열도)", async () => {
    const { repository, transaction, statements } = createRepository({
      session: { id: "Stourney" },
    });

    await expect(
      repository.replaceSessionPlacements("Stourney", []),
    ).resolves.toBe(true);

    const overridden = statements.find((s) =>
      s.sql.includes("placements_overridden = true"),
    );
    expect(overridden?.args[0]).toBe("Stourney");
    expect(transaction.commit).toHaveBeenCalled();
  });

  it("세션 수정에 순위 방식을 주면 정정 표시를 지우고, 없으면 그대로 둔다", async () => {
    const set = vi.fn((_values: Record<string, unknown>) => ({
      where: vi.fn(async () => undefined),
    }));
    const db = { update: vi.fn(() => ({ set })) };
    const repository = new MatchRepository(db, {});
    vi.spyOn(repository, "findSessionById").mockResolvedValue(undefined);

    await repository.updateSession("Stourney", { placementMethod: "manual" });
    expect(set).toHaveBeenLastCalledWith(
      expect.objectContaining({
        placementMethod: "manual",
        placementsOverridden: false,
      }),
    );

    await repository.updateSession("Stourney", { name: "겨울 대회" });
    expect(set.mock.lastCall?.[0]).not.toHaveProperty("placementsOverridden");
  });
});
