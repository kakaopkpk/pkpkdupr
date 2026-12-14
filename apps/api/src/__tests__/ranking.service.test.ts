import type { PlayerRatingChangeLog } from "@pkpkdupr/shared/player";
import { describe, expect, it, vi } from "vitest";
import {
  buildAchievementRankingResponse,
  buildDoublesRatingAfterByMatchId,
  buildRankingResponse,
  buildSessionHistory,
  buildSessionReport,
  buildTournamentRatingRiseRanking,
  countAchievementHolders,
  createRankingContext,
  findAchievementsEarnedByMatches,
  findEndedSessions,
  getRatingAt,
  rankPlayersAt,
  resolveAutoTournamentPlacements,
  selectAchievementsEarnedByMatches,
  selectBaselineSession,
  toAchievementMatches,
  type RankingMatch,
  type RankingSession,
  type RankingSourcePlayer,
} from "../services/RankingService";

// 이 파일의 고정 데이터는 업적 기준 시각(2026-11-17 KST) 전 경기라, 업적은 기준 시각 없이 센다.
vi.mock("@pkpkdupr/shared/achievementCountStart", () => ({
  ACHIEVEMENT_COUNT_START: new Date(0),
  // 도전자·연승 저지 등 새 업적 지표는 이 파일에서 검증하지 않으므로 세지 않는다.
  SECOND_ACHIEVEMENT_SET_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
  CHALLENGER_ACHIEVEMENT_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
  // 대회 업적은 이 파일에서 순위 입력을 검증하므로 처음부터 센다.
  TOURNAMENT_ACHIEVEMENT_COUNT_START: new Date(0),
  // 리벤지 업적은 이 파일에서 옛 조건(바로 다음 경기 승리)으로 센다
  REVENGE_MATCH_ACHIEVEMENT_COUNT_START: new Date("2100-01-01T00:00:00.000Z"),
}));

const at = (iso: string) => new Date(iso);
const now = at("2026-11-12T12:00:00.000Z");

const makePlayer = (
  id: string,
  username: string,
  doubles: number | null,
  overrides: Partial<RankingSourcePlayer> = {},
): RankingSourcePlayer => ({
  isGuest: false,
  id,
  username,
  status: "active",
  duprRating: { singles: null, doubles },
  ...overrides,
});

const makeLog = (
  playerId: string,
  matchId: string,
  createdAt: Date,
  previousDoubles: number,
  nextDoubles: number,
): PlayerRatingChangeLog => ({
  id: `log-${playerId}-${matchId}`,
  playerId,
  source: "match_completed",
  sourceLogId: `match-completed-${matchId}-${createdAt.getTime()}`,
  previousRating: { singles: 3, doubles: previousDoubles },
  nextRating: { singles: 3, doubles: nextDoubles },
  delta: { singles: 0, doubles: nextDoubles - previousDoubles },
  createdAt,
});

const makeMatch = (
  id: string,
  completedAt: Date,
  teams: [string[], string[]],
  overrides: Partial<RankingMatch> = {},
): RankingMatch => ({
  id,
  type: "unrestricted-doubles",
  sessionId: null,
  matchStartsAt: completedAt,
  completedAt,
  teamPlayerIds: teams,
  scores: [{ scoreA: 11, scoreB: 5 }],
  ...overrides,
});

const makeSession = (
  id: string,
  date: Date,
  overrides: Partial<RankingSession> = {},
): RankingSession => ({
  id,
  name: "정기 세션",
  kind: "regular",
  date,
  startTime: "18:00",
  endTime: "22:00",
  location: "야탑초등학교",
  participantIds: [],
  ...overrides,
});

describe("getRatingAt", () => {
  const first = makeLog(
    "Palice01",
    "Mmatch01",
    at("2026-11-01T10:00:00Z"),
    3.5,
    3.6,
  );
  const second = makeLog(
    "Palice01",
    "Mmatch02",
    at("2026-11-05T10:00:00Z"),
    3.6,
    3.55,
  );
  const logs = [second, first];

  it("로그 앞 시점은 첫 로그의 previous 값이다", () => {
    expect(
      getRatingAt({
        logs,
        currentRating: 3.55,
        category: "doubles",
        at: at("2026-10-01T00:00:00Z"),
      }),
    ).toBe(3.5);
  });

  it("로그 사이 시점은 그 전 마지막 로그의 next 값이다", () => {
    expect(
      getRatingAt({
        logs,
        currentRating: 3.55,
        category: "doubles",
        at: at("2026-11-03T00:00:00Z"),
      }),
    ).toBe(3.6);
  });

  it("같은 시각 로그는 inclusive일 때만 반영한다", () => {
    const point = at("2026-11-05T10:00:00Z");
    expect(
      getRatingAt({
        logs,
        currentRating: 3.55,
        category: "doubles",
        at: point,
      }),
    ).toBe(3.6);
    expect(
      getRatingAt({
        logs,
        currentRating: 3.55,
        category: "doubles",
        at: point,
        inclusive: true,
      }),
    ).toBe(3.55);
  });

  it("로그가 없으면 현재 평점이다", () => {
    expect(
      getRatingAt({
        logs: [],
        currentRating: 3.2,
        category: "doubles",
        at: now,
      }),
    ).toBe(3.2);
  });

  it("현재 NR인 분류는 로그가 있어도 null이다", () => {
    expect(
      getRatingAt({ logs, currentRating: null, category: "doubles", at: now }),
    ).toBeNull();
  });

  it("그 분류 첫 경기 전이고 직전 값이 기본 평점이면 NR(null)이다", () => {
    const newcomer = makeLog(
      "Pnewbie1",
      "Mmatch03",
      at("2026-11-05T10:00:00Z"),
      3,
      3.08,
    );
    expect(
      getRatingAt({
        logs: [newcomer],
        currentRating: 3.08,
        category: "doubles",
        at: at("2026-11-04T00:00:00Z"),
      }),
    ).toBeNull();
    expect(
      getRatingAt({
        logs: [newcomer],
        currentRating: 3.08,
        category: "doubles",
        at: now,
      }),
    ).toBe(3.08);
  });
});

describe("rankPlayersAt", () => {
  it("평점 내림차순 → 경기 수 내림차순 → 아이디 오름차순으로 1부터 연속 번호를 붙인다", () => {
    const players = [
      makePlayer("Pzzz0001", "carol", 3.5),
      makePlayer("Pzzz0002", "bob", 3.5),
      makePlayer("Pzzz0003", "alice", 3.5),
      makePlayer("Pzzz0004", "dave", 3.9),
      makePlayer("Pzzz0005", "nr", null),
      makePlayer("Pzzz0006", "gone", 4.5, { status: "inactive" }),
    ];
    const matches = [
      makeMatch("Mmatch01", at("2026-11-01T10:00:00Z"), [
        ["Pzzz0001"],
        ["Pzzz0004"],
      ]),
      // 단식 경기는 복식 경기 수에 들어가지 않는다
      makeMatch(
        "Mmatch02",
        at("2026-11-01T11:00:00Z"),
        [["Pzzz0002"], ["Pzzz0003"]],
        {
          type: "unrestricted-singles",
        },
      ),
    ];
    const context = createRankingContext(players, [], matches);

    const ranked = rankPlayersAt(context, "doubles", null);

    expect(
      ranked.map((entry) => [
        entry.rank,
        entry.player.username,
        entry.matchCount,
      ]),
    ).toEqual([
      [1, "dave", 1],
      [2, "carol", 1],
      [3, "alice", 0],
      [4, "bob", 0],
    ]);
  });
});

describe("selectBaselineSession", () => {
  it("완료 경기가 없는 세션과 미래 세션을 빼고 시작 직전 시점이 가장 늦은 세션을 고른다", () => {
    const older = makeSession("Solder01", at("2026-11-05T09:00:00Z"));
    const latest = makeSession("Slatest1", at("2026-11-09T09:00:00Z"));
    const empty = makeSession("Sempty01", at("2026-11-10T09:00:00Z"));
    const future = makeSession("Sfuture1", at("2026-11-20T09:00:00Z"));
    const matches = [
      makeMatch("Mmatch01", at("2026-11-05T10:00:00Z"), [["Pa"], ["Pb"]], {
        sessionId: older.id,
      }),
      makeMatch("Mmatch02", at("2026-11-09T10:00:00Z"), [["Pa"], ["Pb"]], {
        sessionId: latest.id,
      }),
      makeMatch("Mmatch03", at("2026-11-21T10:00:00Z"), [["Pa"], ["Pb"]], {
        sessionId: future.id,
      }),
    ];

    const baseline = selectBaselineSession(
      [older, latest, empty, future],
      matches,
      now,
    );

    expect(baseline?.session.id).toBe(latest.id);
    expect(baseline?.startAt).toEqual(latest.date);
  });

  it("세션 date보다 먼저 완료된 경기가 있으면 그 시각이 시작 직전 시점이다", () => {
    const session = makeSession("Ssessio1", at("2026-11-09T09:00:00Z"));
    const early = at("2026-11-09T08:30:00Z");
    const baseline = selectBaselineSession(
      [session],
      [
        makeMatch("Mmatch01", early, [["Pa"], ["Pb"]], {
          sessionId: session.id,
        }),
      ],
      now,
    );
    expect(baseline?.startAt).toEqual(early);
  });
});

describe("buildRankingResponse", () => {
  const sessionDate = at("2026-11-09T09:00:00Z");
  const completedAt = at("2026-11-09T10:00:00Z");
  const session = makeSession("Ssessio1", sessionDate);
  const players = [
    makePlayer("Palice01", "alice", 3.6, {
      statusMessage: "오늘도 화이팅",
      statusMessageBackgroundColor: "blue",
    }),
    makePlayer("Pbob0001", "bob", 3.5),
    makePlayer("Pcarol01", "carol", 3.5),
    makePlayer("Pnewbie1", "newbie", 3.08),
    makePlayer("Pnr00001", "nr", null, { statusMessage: "복귀했어요" }),
  ];
  const logs = [
    makeLog("Palice01", "Mmatch01", completedAt, 3.5, 3.6),
    makeLog("Pbob0001", "Mmatch01", completedAt, 3.4, 3.5),
    makeLog("Pcarol01", "Mmatch01", completedAt, 3.6, 3.5),
    makeLog("Pnewbie1", "Mmatch01", completedAt, 3, 3.08),
  ];
  const matches = [
    makeMatch(
      "Mmatch01",
      completedAt,
      [
        ["Palice01", "Pbob0001"],
        ["Pcarol01", "Pnewbie1"],
      ],
      { sessionId: session.id },
    ),
  ];

  it("가장 최근 세션 시작 직전 순위 대비 변동을 계산하고 그때 순위가 없던 사람은 null이다", () => {
    const context = createRankingContext(players, logs, matches);
    const response = buildRankingResponse({
      context,
      category: "doubles",
      sessions: [session],
      now,
    });

    expect(response.baselineSessionId).toBe(session.id);
    expect(
      response.entries.map((entry) => [
        entry.player.username,
        entry.rank,
        entry.rankChange,
      ]),
    ).toEqual([
      ["alice", 1, 1],
      ["bob", 2, 1],
      ["carol", 3, -2],
      ["newbie", 4, null],
    ]);
    expect(response.entries[0]).not.toHaveProperty("trend");
    // 상태메시지는 값이 있을 때만 싣는다
    expect(response.entries[0]?.player).toEqual({
      id: "Palice01",
      username: "alice",
      avatarUrl: undefined,
      statusMessage: "오늘도 화이팅",
      statusMessageBackgroundColor: "blue",
    });
    expect(response.entries[1]?.player).not.toHaveProperty("statusMessage");
    expect(response.entries[1]?.player).not.toHaveProperty(
      "statusMessageBackgroundColor",
    );
    expect(response.unrated).toEqual([
      {
        player: {
          id: "Pnr00001",
          username: "nr",
          avatarUrl: undefined,
          statusMessage: "복귀했어요",
        },
        matchCount: 0,
        winStreak: 0,
      },
    ]);
  });

  it("기준 세션이 없으면 baselineSessionId와 rankChange가 모두 null이다", () => {
    const context = createRankingContext(
      players,
      logs,
      matches.map((match) => ({ ...match, sessionId: null })),
    );
    const response = buildRankingResponse({
      context,
      category: "doubles",
      sessions: [session],
      now,
    });

    expect(response.baselineSessionId).toBeNull();
    expect(response.entries.every((entry) => entry.rankChange === null)).toBe(
      true,
    );
  });
});

describe("buildSessionReport", () => {
  const session = makeSession("Ssessio1", at("2026-11-09T09:00:00Z"), {
    participantIds: [
      "Palice01",
      "Pbob0001",
      "Pcarol01",
      "Pdave001",
      "Pgone001",
    ],
  });
  const players = [
    makePlayer("Palice01", "alice", 3.62),
    makePlayer("Pbob0001", "bob", 3.52),
    makePlayer("Pcarol01", "carol", 3.48),
    makePlayer("Pdave001", "dave", 3.38),
    makePlayer("Pgone001", "gone", 3, { status: "inactive" }),
  ];
  const first = at("2026-11-09T10:00:00Z");
  const second = at("2026-11-09T10:30:00Z");
  const matches = [
    makeMatch(
      "Mmatch01",
      first,
      [
        ["Palice01", "Pbob0001"],
        ["Pcarol01", "Pdave001"],
      ],
      {
        sessionId: session.id,
      },
    ),
    makeMatch(
      "Mmatch02",
      second,
      [
        ["Palice01", "Pcarol01"],
        ["Pbob0001", "Pdave001"],
      ],
      {
        sessionId: session.id,
        scores: [{ scoreA: 9, scoreB: 11 }],
      },
    ),
  ];
  const logs = [
    makeLog("Palice01", "Mmatch01", first, 3.5, 3.6),
    makeLog("Pbob0001", "Mmatch01", first, 3.45, 3.5),
    makeLog("Pcarol01", "Mmatch01", first, 3.55, 3.5),
    makeLog("Pdave001", "Mmatch01", first, 3.4, 3.35),
    makeLog("Palice01", "Mmatch02", second, 3.6, 3.62),
    makeLog("Pbob0001", "Mmatch02", second, 3.5, 3.52),
    makeLog("Pcarol01", "Mmatch02", second, 3.5, 3.48),
    makeLog("Pdave001", "Mmatch02", second, 3.35, 3.38),
  ];

  it("선수별 경기·승패와 복식 평점·순위 전후를 계산하고 가장 많이 오른 사람을 topRiser로 고른다", () => {
    const report = buildSessionReport({
      context: createRankingContext(players, logs, matches),
      session,
      endedSessions: new Map(),
    });

    expect(report?.session).toMatchObject({
      id: session.id,
      dateKey: "2026-11-09",
      participantCount: 4,
      matchCount: 2,
    });
    expect(report?.topRiser?.player.username).toBe("alice");
    expect(
      report?.players.map((entry) => [
        entry.player.username,
        entry.matchCount,
        entry.wins,
        entry.losses,
        entry.ratingBefore,
        entry.ratingAfter,
        entry.ratingDelta,
        entry.rankBefore,
        entry.rankAfter,
      ]),
    ).toEqual([
      ["alice", 2, 1, 1, 3.5, 3.62, 0.12, 2, 1],
      ["bob", 2, 2, 0, 3.45, 3.52, 0.07, 3, 2],
      ["dave", 2, 1, 1, 3.4, 3.38, -0.02, 4, 4],
      ["carol", 2, 0, 2, 3.55, 3.48, -0.07, 1, 3],
    ]);
  });

  it("평점 변화는 그 세션 경기 로그만 더하고, 같은 날 세션 밖 경기·재계산 로그는 섞지 않는다", () => {
    const sideMatchAt = at("2026-11-09T09:30:00Z");
    const recalculatedAt = at("2026-11-09T09:45:00Z");
    const sideMatch = makeMatch("Mside001", sideMatchAt, [
      ["Palice01", "Pbob0001"],
      ["Pcarol01", "Pdave001"],
    ]);
    const recalculationLog: PlayerRatingChangeLog = {
      id: "log-Palice01-recalc",
      playerId: "Palice01",
      source: "manual_recalculation",
      sourceLogId: "manual-recalculation-1",
      previousRating: { singles: 3, doubles: 3.4 },
      nextRating: { singles: 3, doubles: 3.42 },
      delta: { singles: 0, doubles: 0.02 },
      createdAt: recalculatedAt,
    };
    const aliceLogs = [
      makeLog("Palice01", "Mside001", sideMatchAt, 3.5, 3.4),
      recalculationLog,
      makeLog("Palice01", "Mmatch01", first, 3.42, 3.47),
      makeLog("Palice01", "Mmatch02", second, 3.47, 3.49),
    ];
    const report = buildSessionReport({
      context: createRankingContext(
        players,
        [
          ...logs.filter((log) => log.playerId !== "Palice01"),
          ...aliceLogs,
        ],
        [...matches, sideMatch],
      ),
      session,
      endedSessions: new Map(),
    });

    const alice = report?.players.find(
      (entry) => entry.player.username === "alice",
    );
    // 평점 변화는 세션 두 경기 합(+0.05 +0.02)이고, 세션 전 평점은 0시 시점(3.5)이 아니라 세션 뒤 평점 − 변화다
    expect(alice).toMatchObject({
      ratingBefore: 3.42,
      ratingAfter: 3.49,
      ratingDelta: 0.07,
    });
  });

  it("평점이 오른 사람이 없으면 topRiser는 null이다", () => {
    const flatLogs = logs.map((log) => ({
      ...log,
      previousRating: { ...log.previousRating, doubles: 3.5 },
      nextRating: { ...log.nextRating, doubles: 3.5 },
      delta: { ...log.delta, doubles: 0 },
    }));
    const report = buildSessionReport({
      context: createRankingContext(players, flatLogs, matches),
      session,
      endedSessions: new Map(),
    });
    expect(report?.topRiser).toBeNull();
  });

  it("세션 전 NR이던 회원은 첫 경기 완료 로그의 시작값(3.0)을 세션 전 평점으로 보고 topRiser가 되며 rankBefore는 null이다", () => {
    const nrSession = makeSession("Ssessio2", at("2026-11-09T09:00:00Z"));
    const nrPlayers = [
      makePlayer("Palice01", "alice", 3.55),
      makePlayer("Pbob0001", "bob", 3.45),
      makePlayer("Perin001", "erin", 3.12),
      makePlayer("Pnr00001", "nr", null),
      // 이 세션에서는 단식만 하고 첫 복식은 세션 이후라 세션 리포트에서는 복식 NR이다
      makePlayer("Psolo001", "solo", null, {
        duprRating: { singles: 3.1, doubles: 3.06 },
      }),
    ];
    const nrMatches = [
      makeMatch(
        "Mmatch01",
        first,
        [
          ["Perin001", "Palice01"],
          ["Pbob0001", "Pnr00001"],
        ],
        { sessionId: nrSession.id },
      ),
      makeMatch("Mmatch02", second, [["Psolo001"], ["Pbob0001"]], {
        type: "unrestricted-singles",
        sessionId: nrSession.id,
      }),
      makeMatch("Mlater01", at("2026-11-10T10:00:00Z"), [
        ["Psolo001", "Pnr00001"],
        ["Pother01", "Pother02"],
      ]),
    ];
    const nrLogs = [
      makeLog("Psolo001", "Mlater01", at("2026-11-10T10:00:00Z"), 3, 3.06),
      makeLog("Perin001", "Mmatch01", first, 3, 3.12),
      makeLog("Palice01", "Mmatch01", first, 3.5, 3.55),
      makeLog("Pbob0001", "Mmatch01", first, 3.5, 3.45),
    ];

    const report = buildSessionReport({
      context: createRankingContext(nrPlayers, nrLogs, nrMatches),
      session: nrSession,
      endedSessions: new Map(),
    });

    expect(report?.topRiser?.player.username).toBe("erin");
    expect(
      report?.players.map((entry) => [
        entry.player.username,
        entry.ratingBefore,
        entry.ratingAfter,
        entry.ratingDelta,
        entry.rankBefore,
        entry.rankAfter,
      ]),
    ).toEqual([
      ["erin", 3, 3.12, 0.12, null, 3],
      ["alice", 3.5, 3.55, 0.05, 1, 1],
      ["nr", null, null, 0, null, null],
      ["solo", null, null, 0, null, null],
      ["bob", 3.5, 3.45, -0.05, 2, 2],
    ]);
  });

  it("완료 경기가 없는 세션은 null이다", () => {
    expect(
      buildSessionReport({
        context: createRankingContext(players, logs, []),
        session,
        endedSessions: new Map(),
      }),
    ).toBeNull();
  });

  // 정기 세션(2026-11-09)은 그날 22:00 KST(13:00Z)에 끝난다.
  const sessionEndsAt = at("2026-11-09T13:00:00Z");

  const reportAt = (reportNow: Date) => {
    const context = createRankingContext(players, logs, matches);
    return buildSessionReport({
      context,
      session,
      endedSessions: findEndedSessions(context, [session], reportNow),
    });
  };

  it("끝난 세션의 topRiser는 세션 지배자 업적을 그 세션 출처로 받는다(받은 시각은 그 세션 마지막 경기)", () => {
    const report = reportAt(sessionEndsAt);
    expect(
      report?.achievements.filter((item) =>
        item.achievementId.startsWith("dominator-"),
      ),
    ).toEqual([
      {
        playerId: "Palice01",
        achievementId: "dominator-1",
        earnedSource: { kind: "session", sessionId: session.id },
        earnedAt: second,
      },
    ]);
  });

  it("끝나지 않은 세션의 topRiser는 세션 지배자 업적을 받지 않는다", () => {
    const report = reportAt(new Date(sessionEndsAt.getTime() - 1));
    expect(report?.topRiser?.player.username).toBe("alice");
    expect(
      report?.achievements.some((item) =>
        item.achievementId.startsWith("dominator-"),
      ),
    ).toBe(false);
  });

  it("자정을 넘기는 회원 세션은 다음 날 자동 완료(종료 1시간 뒤)가 지나야 지배자를 정한다", () => {
    // 11월 9일 23:30~다음 날 01:30 세션은 11월 10일 02:30 KST(17:30Z)에 끝난다
    const overnight = {
      ...session,
      kind: "custom" as const,
      date: at("2026-11-08T15:00:00Z"),
      startTime: "23:30",
      endTime: "01:30",
    };
    const context = createRankingContext(players, logs, matches);
    const endedAt = (now: Date) =>
      findEndedSessions(context, [overnight], now);

    expect(endedAt(at("2026-11-09T17:29:59Z"))).toEqual(new Map());
    expect(endedAt(at("2026-11-09T17:30:00Z"))).toEqual(
      new Map([[overnight.id, "Palice01"]]),
    );
  });

  it("findEndedSessions는 만료된 세션마다 지배자를 모으고, 오른 사람이 없는 세션은 지배자를 null로 둔다", () => {
    const flatSession = makeSession("Sflat001", at("2026-11-05T09:00:00Z"));
    const flatMatch = makeMatch(
      "Mflat001",
      at("2026-11-05T10:00:00Z"),
      [["Palice01"], ["Pbob0001"]],
      { type: "unrestricted-singles", sessionId: flatSession.id },
    );
    expect(
      findEndedSessions(
        createRankingContext(players, logs, [...matches, flatMatch]),
        [session, flatSession],
        sessionEndsAt,
      ),
    ).toEqual(
      new Map([
        [session.id, "Palice01"],
        [flatSession.id, null],
      ]),
    );
  });

  it("findEndedSessions는 정회원의 규칙 안내 완독 시각만 모범생 입력으로 붙인다", () => {
    const completedAt = at("2026-11-20T09:00:00Z");
    const context = createRankingContext(
      [
        makePlayer("Palice01", "alice", 3.5, { rulesGuideCompletedAt: completedAt }),
        makePlayer("Pbob0001", "bob", 3.5),
        makePlayer("Pguest01", "guest", null, {
          isGuest: true,
          rulesGuideCompletedAt: completedAt,
        }),
      ],
      [],
      [],
    );

    expect(
      findEndedSessions(context, [], sessionEndsAt)
        .rulesGuideCompletedAtByPlayerId,
    ).toEqual(new Map([["Palice01", completedAt]]));
  });

  it("무패 세션 업적은 세션이 만료된 뒤에만 그 세션 출처로 받는다(받은 시각은 전승 4번째 경기)", () => {
    const wins = [0, 1, 2, 3].map((index) =>
      makeMatch(
        `Mwin000${index}`,
        new Date(first.getTime() + index * 600_000),
        [
          ["Palice01", "Pbob0001"],
          ["Pcarol01", "Pdave001"],
        ],
        { sessionId: session.id },
      ),
    );
    const context = createRankingContext(players, [], wins);
    const unbeatenAt = (reportNow: Date) =>
      buildSessionReport({
        context,
        session,
        endedSessions: findEndedSessions(context, [session], reportNow),
      })?.achievements.filter(
        (item) => item.achievementId === "unbeaten-session",
      );

    expect(unbeatenAt(new Date(sessionEndsAt.getTime() - 1))).toEqual([]);
    expect(unbeatenAt(sessionEndsAt)).toEqual(
      ["Palice01", "Pbob0001"].map((playerId) => ({
        playerId,
        achievementId: "unbeaten-session",
        earnedSource: { kind: "session", sessionId: session.id },
        earnedAt: wins[3].completedAt,
      })),
    );
  });
});

describe("buildSessionHistory", () => {
  const sessions = [
    makeSession("Sold0001", at("2026-11-02T09:00:00Z")),
    makeSession("Snew0001", at("2026-11-09T09:00:00Z"), {
      participantIds: ["Palice01", "Pgone001"],
    }),
    makeSession("Sempty01", at("2026-11-10T09:00:00Z")),
  ];
  const players = [
    makePlayer("Palice01", "alice", 3.5),
    makePlayer("Pbob0001", "bob", 3.5),
    makePlayer("Pgone001", "gone", 3, { status: "inactive" }),
  ];
  const matches = [
    makeMatch(
      "Mmatch01",
      at("2026-11-02T10:00:00Z"),
      [["Pbob0001"], ["Pgone001"]],
      {
        type: "unrestricted-singles",
        sessionId: "Sold0001",
      },
    ),
    makeMatch(
      "Mmatch02",
      at("2026-11-09T10:00:00Z"),
      [["Palice01"], ["Pbob0001"]],
      {
        type: "unrestricted-singles",
        sessionId: "Snew0001",
      },
    ),
  ];
  const context = createRankingContext(players, [], matches);

  it("완료 경기가 있는 세션만 최신순으로 돌려주고 limit로 자른다", () => {
    expect(
      buildSessionHistory({ context, sessions }).map((item) => [
        item.id,
        item.participantCount,
        item.matchCount,
      ]),
    ).toEqual([
      ["Snew0001", 1, 1],
      ["Sold0001", 0, 1],
    ]);
    expect(
      buildSessionHistory({ context, sessions, limit: 1 }).map(
        (item) => item.id,
      ),
    ).toEqual(["Snew0001"]);
  });

  it("playerId를 주면 그 선수가 완료 경기를 뛴 세션만 돌려준다", () => {
    expect(
      buildSessionHistory({ context, sessions, playerId: "Palice01" }).map(
        (item) => item.id,
      ),
    ).toEqual(["Snew0001"]);
  });
});

describe("도전자·개근상 업적 입력", () => {
  const first = at("2026-11-10T10:00:00Z");

  it("경기 직전 평점은 그 경기 분류 평점이고, 정기 세션 경기는 regular로 표시한다", () => {
    const singlesLog: PlayerRatingChangeLog = {
      ...makeLog("Palice01", "Msingle1", first, 3.1, 3.2),
      previousRating: { singles: 2.8, doubles: 3.1 },
    };
    const [doubles, singles, custom] = toAchievementMatches(
      [
        makeMatch(
          "Mdouble1",
          first,
          [
            ["Palice01", "Pbob0001"],
            ["Pcarol01", "Pdave001"],
          ],
          { sessionId: "Sregular1", regularSession: true },
        ),
        makeMatch("Msingle1", first, [["Palice01"], ["Pbob0001"]], {
          type: "singles",
          sessionId: "Scustom01",
        }),
        makeMatch("Mcustom1", first, [["Palice01"], ["Pbob0001"]], {
          sessionId: "Scustom01",
          regularSession: false,
        }),
      ],
      [makeLog("Palice01", "Mdouble1", first, 3.3, 3.35), singlesLog],
    );
    expect(doubles.ratingBefore).toEqual({ Palice01: 3.3 });
    expect(doubles.session).toEqual({
      id: "Sregular1",
      regular: true,
      tournament: false,
    });
    expect(singles.ratingBefore).toEqual({ Palice01: 2.8 });
    expect(singles.session).toEqual({
      id: "Scustom01",
      regular: false,
      tournament: false,
    });
    expect(custom.ratingBefore).toBeUndefined();
  });
});

describe("대회 업적 입력", () => {
  const players = [
    makePlayer("Palice01", "alice", 3.2),
    makePlayer("Pbob0001", "bob", 3.1),
    makePlayer("Pcarol01", "carol", 3.0),
    makePlayer("Pdave001", "dave", 2.9),
  ];
  const first = at("2026-11-10T10:00:00Z");
  const last = at("2026-11-10T11:00:00Z");
  const cupMatches = [
    makeMatch(
      "Mcup0001",
      first,
      [
        ["Palice01", "Pbob0001"],
        ["Pcarol01", "Pdave001"],
      ],
      { sessionId: "Scup0001", tournamentSession: true },
    ),
    makeMatch("Mcup0002", last, [["Palice01"], ["Pcarol01"]], {
      type: "singles",
      sessionId: "Scup0001",
      tournamentSession: true,
    }),
  ];
  const cup = makeSession("Scup0001", at("2026-11-09T15:00:00Z"), {
    kind: "tournament",
    placements: [
      { playerId: "Palice01", place: 1 },
      { playerId: "Pbob0001", place: 1 },
      { playerId: "Pdave001", place: 3 },
    ],
  });

  it("대회 세션 경기는 tournament로 표시한다", () => {
    const [match] = toAchievementMatches(cupMatches, []);
    expect(match.session).toEqual({
      id: "Scup0001",
      regular: false,
      tournament: true,
    });
  });

  it("순위에 든 회원마다 그 대회 마지막 경기 시각을 받은 시각으로 모은다", () => {
    const context = createRankingContext(players, [], cupMatches);
    const placed = findEndedSessions(context, [cup], now).placedSessionsByPlayerId;
    expect(placed?.get("Palice01")).toEqual([
      { sessionId: "Scup0001", place: 1, completedAt: last },
    ]);
    expect(placed?.get("Pbob0001")).toEqual([
      { sessionId: "Scup0001", place: 1, completedAt: first },
    ]);
    expect(placed?.get("Pdave001")?.[0]).toMatchObject({ place: 3 });
    expect(placed?.has("Pcarol01")).toBe(false);
  });

  it("대회가 아닌 세션에 남은 순위와 경기가 없는 회원은 세지 않는다", () => {
    const context = createRankingContext(players, [], cupMatches);
    const changedKind = { ...cup, kind: "custom" as const };
    expect(
      findEndedSessions(context, [changedKind], now).placedSessionsByPlayerId
        ?.size,
    ).toBe(0);
    const noMatches = createRankingContext(players, [], []);
    expect(
      findEndedSessions(noMatches, [cup], now).placedSessionsByPlayerId?.size,
    ).toBe(0);
  });

  it("세션 리포트 업적에 그 대회로 받은 순위 업적이 나온다", () => {
    const context = createRankingContext(players, [], cupMatches);
    const report = buildSessionReport({
      context,
      session: cup,
      endedSessions: findEndedSessions(context, [cup], now),
    });
    expect(
      report?.achievements
        .filter((item) => item.achievementId.startsWith("tournament-"))
        .map((item) => [item.playerId, item.achievementId]),
    ).toEqual(
      expect.arrayContaining([
        ["Palice01", "tournament-entry"],
        ["Palice01", "tournament-podium"],
        ["Palice01", "tournament-champion-1"],
        ["Pbob0001", "tournament-champion-1"],
        ["Pdave001", "tournament-podium"],
      ]),
    );
  });
});

describe("대회 평점 상승 순위", () => {
  const players = [
    makePlayer("Palice01", "alice", 3.25),
    makePlayer("Pbob0001", "bob", 3.15),
    makePlayer("Pcarol01", "carol", 2.95),
    makePlayer("Pdave001", "dave", 2.85),
    makePlayer("Pnewbie1", "newbie", 3.08),
    makePlayer("Pinactv1", "inactive", 3.34, { status: "inactive" }),
    makePlayer("Pguest01", "guest", 3, { isGuest: true }),
    makePlayer("Pnorate1", "norate", null),
  ];
  // 2026-11-10 KST 대회(18:00~22:00, 끝 시각은 자동 완료 23:00 KST = 14:00Z)
  const sessionDate = at("2026-11-09T15:00:00Z");
  const first = at("2026-11-10T10:00:00Z");
  const second = at("2026-11-10T10:30:00Z");
  const third = at("2026-11-10T11:00:00Z");
  const cupMatches = [
    makeMatch(
      "Mrise001",
      first,
      [
        ["Palice01", "Pbob0001"],
        ["Pcarol01", "Pdave001"],
      ],
      { sessionId: "Srise001", tournamentSession: true },
    ),
    // 라운드 없는 게스트 경기도 승수·득실점에 센다(평점은 미반영)
    makeMatch(
      "Mrise002",
      second,
      [
        ["Palice01", "Pguest01"],
        ["Pnewbie1", "Pinactv1"],
      ],
      {
        sessionId: "Srise001",
        tournamentSession: true,
        ratingExcluded: true,
        scores: [{ scoreA: 7, scoreB: 11 }],
      },
    ),
    makeMatch(
      "Mrise003",
      third,
      [
        ["Pnewbie1", "Pinactv1"],
        ["Pcarol01", "Pnorate1"],
      ],
      {
        sessionId: "Srise001",
        tournamentSession: true,
        scores: [{ scoreA: 11, scoreB: 9 }],
      },
    ),
  ];
  const logs = [
    makeLog("Palice01", "Mrise001", first, 3.2, 3.25),
    makeLog("Pbob0001", "Mrise001", first, 3.1, 3.15),
    makeLog("Pcarol01", "Mrise001", first, 3.05, 3.0),
    makeLog("Pdave001", "Mrise001", first, 2.9, 2.85),
    // 세션 전 NR이던 회원은 3.0 기준 변화
    makeLog("Pnewbie1", "Mrise003", third, 3.0, 3.08),
    makeLog("Pinactv1", "Mrise003", third, 3.3, 3.34),
    makeLog("Pcarol01", "Mrise003", third, 3.0, 2.95),
  ];
  const context = createRankingContext(players, logs, cupMatches);
  const cup = makeSession("Srise001", sessionDate, {
    kind: "tournament",
    placementMethod: "rating_rise",
    placementsOverridden: false,
    placements: [{ playerId: "Pdave001", place: 1 }],
  });
  const ended = at("2026-11-10T14:00:00Z");
  const beforeEnd = at("2026-11-10T13:59:00Z");

  it("평점 변화 → 승수 → 득실점 순으로 세우고 게스트·평점 없는 회원은 빼고 비활성 회원은 넣는다", () => {
    const ranking = buildTournamentRatingRiseRanking(context, cup, cupMatches);
    expect(
      ranking.map((entry) => [
        entry.rank,
        entry.player.username,
        entry.ratingDelta,
        entry.wins,
        entry.pointDiff,
      ]),
    ).toEqual([
      [1, "newbie", 0.08, 2, 6],
      [2, "bob", 0.05, 1, 6],
      [3, "alice", 0.05, 1, 2],
      [4, "inactive", 0.04, 2, 6],
      [5, "dave", -0.05, 0, -6],
      [6, "carol", -0.1, 0, -8],
    ]);
  });

  it("평점 변화·승수는 세션 리포트 값과 같다", () => {
    const report = buildSessionReport({
      context,
      session: cup,
      endedSessions: new Map(),
    });
    const reportById = new Map(
      report?.players.map((entry) => [entry.player.id, entry]),
    );
    for (const entry of buildTournamentRatingRiseRanking(
      context,
      cup,
      cupMatches,
    )) {
      expect(entry.ratingDelta).toBe(reportById.get(entry.player.id)?.ratingDelta);
      expect(entry.wins).toBe(reportById.get(entry.player.id)?.wins);
    }
  });

  it("완료 경기가 없으면 빈 배열이다", () => {
    expect(buildTournamentRatingRiseRanking(context, cup, [])).toEqual([]);
  });

  describe("resolveAutoTournamentPlacements", () => {
    const ranking = () =>
      buildTournamentRatingRiseRanking(context, cup, cupMatches);

    it("끝난 뒤(getSessionEndsAt ≤ now)면 앞 1~3위다", () => {
      expect(
        resolveAutoTournamentPlacements(cup, ended, ranking)?.map((entry) => [
          entry.rank,
          entry.player.id,
        ]),
      ).toEqual([
        [1, "Pnewbie1"],
        [2, "Pbob0001"],
        [3, "Palice01"],
      ]);
    });

    it("끝나기 전이면 빈 배열이고 순위를 계산하지 않는다", () => {
      const getRanking = vi.fn(ranking);
      expect(resolveAutoTournamentPlacements(cup, beforeEnd, getRanking)).toEqual(
        [],
      );
      expect(getRanking).not.toHaveBeenCalled();
    });

    it("대상이 3명보다 적으면 그만큼만 들어간다", () => {
      expect(
        resolveAutoTournamentPlacements(cup, ended, () => ranking().slice(0, 2)),
      ).toHaveLength(2);
    });

    it.each([
      ["관리자 입력 방식", { placementMethod: "manual" as const }],
      ["관리자 정정", { placementsOverridden: true }],
      ["대회가 아닌 세션", { kind: "custom" as const }],
    ])("%s이면 저장한 순위를 쓰도록 null이다", (_label, overrides) => {
      expect(
        resolveAutoTournamentPlacements({ ...cup, ...overrides }, ended, ranking),
      ).toBeNull();
    });
  });

  describe("순위 업적 입력(findEndedSessions)", () => {
    it("끝난 뒤 자동 1~3위가 그 대회 마지막 경기 시각으로 받는다", () => {
      const placed = findEndedSessions(context, [cup], ended)
        .placedSessionsByPlayerId;
      expect(placed?.get("Pnewbie1")).toEqual([
        { sessionId: "Srise001", place: 1, completedAt: third },
      ]);
      expect(placed?.get("Pbob0001")).toEqual([
        { sessionId: "Srise001", place: 2, completedAt: first },
      ]);
      expect(placed?.get("Palice01")).toEqual([
        { sessionId: "Srise001", place: 3, completedAt: second },
      ]);
      // 정정이 없으면 저장된 순위 행은 쓰지 않는다
      expect(placed?.has("Pdave001")).toBe(false);
    });

    it("끝나기 전에는 자동 순위로 업적을 주지 않는다", () => {
      expect(
        findEndedSessions(context, [cup], beforeEnd).placedSessionsByPlayerId
          ?.size,
      ).toBe(0);
    });

    it("관리자가 정정했으면 정정한 순위로 받는다", () => {
      const placed = findEndedSessions(
        context,
        [{ ...cup, placementsOverridden: true }],
        beforeEnd,
      ).placedSessionsByPlayerId;
      expect([...(placed?.keys() ?? [])]).toEqual(["Pdave001"]);
      expect(placed?.get("Pdave001")?.[0]).toMatchObject({ place: 1 });
    });
  });
});

describe("평점 업적 입력", () => {
  const first = at("2026-11-10T10:00:00Z");
  const second = at("2026-11-10T10:30:00Z");

  it("경기·선수별로 가장 늦게 쓴 로그의 복식 평점을 쓰고, 경기 완료가 아닌 로그는 뺀다", () => {
    const adjustment: PlayerRatingChangeLog = {
      ...makeLog("Palice01", "unused", second, 3.4, 3.9),
      source: "manual_recalculation",
      sourceLogId: "adjust-1",
    };
    expect(
      buildDoublesRatingAfterByMatchId([
        makeLog("Palice01", "Mmatch01", second, 3.3, 3.42),
        makeLog("Palice01", "Mmatch01", first, 3.3, 3.31),
        makeLog("Pbob0001", "Mmatch01", first, 3.0, 2.95),
        adjustment,
      ]),
    ).toEqual(
      new Map([["Mmatch01", { Palice01: 3.42, Pbob0001: 2.95 }]]),
    );
  });

  it("업적 보유자 수는 랭킹 원천의 평점 로그로 평점 업적을 센다", () => {
    const players = [
      makePlayer("Palice01", "alice", 3.52),
      makePlayer("Pbob0001", "bob", 3.48),
      makePlayer("Pcarol01", "carol", 3.0),
      makePlayer("Pdave001", "dave", 3.0),
    ];
    // 평점 업적은 복식 10경기부터 센다. 마지막(10번째) 경기 직후 평점만 로그로 둔다
    const at = (index: number) => new Date(first.getTime() + index * 60_000);
    const matches = Array.from({ length: 10 }, (_, index) =>
      makeMatch(`Mmatch${String(index + 1).padStart(2, "0")}`, at(index), [
        ["Palice01", "Pbob0001"],
        ["Pcarol01", "Pdave001"],
      ]),
    );
    const logs = [
      makeLog("Palice01", "Mmatch10", at(9), 3.45, 3.52),
      makeLog("Pbob0001", "Mmatch10", at(9), 3.41, 3.48),
    ];
    const counts = countAchievementHolders(
      createRankingContext(players, logs, matches),
      new Map(),
    );
    expect(counts["rating-3.5"]).toBe(1);
    expect(counts["rating-4.0"]).toBe(0);
  });
});

describe("buildAchievementRankingResponse", () => {
  const first = at("2026-11-10T10:00:00Z");
  const second = at("2026-11-10T10:30:00Z");

  it("활성 정회원을 점수 내림차순 → 그 점수에 먼저 도달한 순 → 아이디 순으로 세우고 0점 회원은 맨 아래에 둔다", () => {
    const players = [
      makePlayer("Pcarol01", "carol", 3),
      makePlayer("Pbob0001", "bob", 3),
      makePlayer("Palice01", "alice", 3),
      makePlayer("Pdave001", "dave", 3),
      makePlayer("Pzed0001", "zed", null),
      makePlayer("Pguest01", "guest", null, { isGuest: true }),
      makePlayer("Pivy0001", "ivy", null, { status: "inactive" }),
    ];
    const matches = [
      // 모두 첫 경기 10, alice·bob 첫 승 10
      makeMatch("Mmatch01", first, [
        ["Palice01", "Pbob0001"],
        ["Pcarol01", "Pdave001"],
      ]),
      // carol은 첫 승 10을 늦게 받아 20점에 늦게 도달한다
      makeMatch("Mmatch02", second, [
        ["Palice01", "Pcarol01"],
        ["Pbob0001", "Pdave001"],
      ]),
    ];

    const response = buildAchievementRankingResponse(
      createRankingContext(players, [], matches),
      new Map(),
    );

    expect(response.category).toBe("achievements");
    expect(
      response.entries.map((entry) => [
        entry.rank,
        entry.player.username,
        entry.points,
      ]),
    ).toEqual([
      [1, "alice", 20],
      [2, "bob", 20],
      [3, "carol", 20],
      [4, "dave", 10],
      [5, "zed", 0],
    ]);
  });
});

describe("selectAchievementsEarnedByMatches", () => {
  const at0 = at("2026-11-20T10:00:00Z");
  const earned = [
    {
      playerId: "Pa",
      achievementId: "wins-1",
      earnedSource: { kind: "match" as const, matchId: "M1" },
      earnedAt: at0,
    },
    {
      playerId: "Pa",
      achievementId: "praised-1",
      earnedSource: { kind: "session" as const, sessionId: "S1" },
      earnedAt: at0,
    },
    {
      playerId: "Pa",
      achievementId: "rules-guide",
      earnedSource: { kind: "none" as const },
      earnedAt: at0,
    },
  ];

  it("세션 없이 고르면(경기 상세) 그 경기가 출처인 업적만 고른다", () => {
    expect(
      selectAchievementsEarnedByMatches(earned, new Set(["M1"]), null).map(
        (item) => item.achievementId,
      ),
    ).toEqual(["wins-1"]);
  });

  it("세션과 함께 고르면(세션 리포트) 그 세션 출처 업적도 고르고, 출처 없는 업적은 빠진다", () => {
    expect(
      selectAchievementsEarnedByMatches(earned, new Set(["M1"]), "S1").map(
        (item) => item.achievementId,
      ),
    ).toEqual(["wins-1", "praised-1"]);
    expect(
      selectAchievementsEarnedByMatches(earned, new Set(["M1"]), "S2").map(
        (item) => item.achievementId,
      ),
    ).toEqual(["wins-1"]);
  });
});

describe("findAchievementsEarnedByMatches", () => {
  const players = [
    makePlayer("Pa", "a", 3),
    makePlayer("Pb", "b", 3),
    makePlayer("Pc", "c", 3),
    makePlayer("Pd", "d", 3),
  ];
  const first = at("2026-11-01T10:00:00Z");
  const second = at("2026-11-02T10:00:00Z");
  const matches = [
    makeMatch("M1", first, [["Pa", "Pb"], ["Pc", "Pd"]]),
    makeMatch("M2", second, [["Pa", "Pb"], ["Pc", "Pd"]]),
  ];
  const context = createRankingContext(players, [], matches);
  const allPlayerIds = ["Pa", "Pb", "Pc", "Pd"];

  it("그 경기로 받은 업적만 받은 시각 → 업적 정의 → 회원 id 순으로 돌려준다", () => {
    expect(
      findAchievementsEarnedByMatches(context, new Map(), new Set(["M1"]), allPlayerIds, null).map(
        (item) => [item.playerId, item.achievementId, item.earnedSource],
      ),
    ).toEqual(
      [
        ["Pa", "matches-1"],
        ["Pb", "matches-1"],
        ["Pc", "matches-1"],
        ["Pd", "matches-1"],
        ["Pa", "wins-1"],
        ["Pb", "wins-1"],
      ].map((row) => [...row, { kind: "match", matchId: "M1" }]),
    );
  });

  it("앞 경기에서 이미 받은 업적은 다음 경기에 나오지 않는다", () => {
    expect(
      findAchievementsEarnedByMatches(context, new Map(), new Set(["M2"]), allPlayerIds, null).filter(
        (item) =>
          item.achievementId === "matches-1" || item.achievementId === "wins-1",
      ),
    ).toEqual([]);
  });

  it("넘긴 회원의 업적만 센다", () => {
    expect(
      findAchievementsEarnedByMatches(context, new Map(), new Set(["M1"]), ["Pc"], null).map(
        (item) => item.achievementId,
      ),
    ).toEqual(["matches-1"]);
  });
});
