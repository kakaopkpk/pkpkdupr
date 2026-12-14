import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MatchRow } from "@/components/ui/MatchRow";
import type { MatchInfo } from "@/types/match";

// 아바타가 쓰는 lib/api가 Supabase 환경변수를 요구하므로 대신한다
vi.mock("@/lib/api", () => ({
  resolveAssetUrl: (url?: string | null) => url ?? null,
}));

const makePlayer = (id: string) => ({
  id,
  username: id,
  duprRating: null,
  gender: "M" as const,
  status: "active" as const,
  isGuest: false,
  createdAt: new Date("2026-11-01T00:00:00.000Z"),
  updatedAt: new Date("2026-11-01T00:00:00.000Z"),
});

const makeMatch = (ratingExcluded: boolean): MatchInfo => ({
  id: "match-1",
  type: "mixed-doubles",
  source: "player_created",
  creatorPlayerId: "alice",
  status: "completed",
  teams: [
    { id: "team-a", name: "Team A", players: [makePlayer("alice"), makePlayer("bob")] },
    { id: "team-b", name: "Team B", players: [makePlayer("carol"), makePlayer("dave")] },
  ],
  scores: [{ scoreA: 11, scoreB: 7 }],
  resultSubmittedByPlayerId: "alice",
  resultSubmittedAt: "2026-11-13T12:50:00.000Z",
  location: "야탑초등학교",
  // 시작 21:40 KST, 점수 입력 21:50 KST
  matchStartsAt: "2026-11-13T12:40:00.000Z",
  createdAt: "2026-11-13T12:40:00.000Z",
  completedAt: "2026-11-13T12:50:00.000Z",
  updatedAt: "2026-11-13T12:50:00.000Z",
  ratingExcluded,
});

/** 메타 줄(첫 div)의 글자만 뽑는다 */
const getMetaText = (
  match: MatchInfo,
  timeLabel?: "time" | "weekday-time" | "date-time",
) => {
  const markup = renderToStaticMarkup(
    <MatchRow match={match} timeLabel={timeLabel} />,
  );
  const meta = /<div class="flex min-w-0 items-center gap-2[^"]*">(.*?)<\/div>/.exec(markup)?.[1];
  // 메타 줄 class가 바뀌어 못 찾으면 빈 글자 비교로 흐려지지 않게 바로 실패시킨다
  if (meta === undefined) throw new Error("MatchRow 메타 줄을 찾지 못했어요");
  return meta.replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "");
};

const LOGO_LABEL = 'aria-label="평점 반영 경기"';

const tournamentMatch = (): MatchInfo => ({
  ...makeMatch(false),
  session: {
    id: "session-1",
    date: "2026-11-12T15:00:00.000Z",
    kind: "tournament",
    startTime: null,
    endTime: null,
  },
});

const rivalMatch: NonNullable<MatchInfo["specialMatch"]> = {
  kind: "rival",
  defendingTeamIndex: 1,
  protagonistIds: ["alice", "carol"],
  rivalPairs: [{ attackerId: "alice", defenderId: "carol" }],
  outcome: null,
};

describe("MatchRow 메타 줄", () => {
  it("평점 미반영 경기는 로고도 '평점 미반영' 글자도 없다", () => {
    const html = renderToStaticMarkup(<MatchRow match={makeMatch(true)} />);
    expect(html).not.toContain(LOGO_LABEL);
    expect(html).not.toContain("평점 미반영");
    expect(getMetaText(makeMatch(true))).toBe("21:50");
  });

  it("평점 반영 경기는 메타 줄에 앱 로고(접근성 이름 '평점 반영 경기')를 둔다", () => {
    const html = renderToStaticMarkup(<MatchRow match={makeMatch(false)} />);
    expect(html).toContain(LOGO_LABEL);
    expect(html).toContain("favicon-v3.png");
    expect(getMetaText(makeMatch(false))).toBe("21:50");
  });

  it("'내 경기' 표시는 없다", () => {
    expect(renderToStaticMarkup(<MatchRow match={makeMatch(false)} />)).not.toContain("내 경기");
  });

  it("대회 세션 경기도 반영 경기면 로고가 있고, hideRatedMark(대진)면 없다", () => {
    expect(renderToStaticMarkup(<MatchRow match={tournamentMatch()} />)).toContain(LOGO_LABEL);
    expect(
      renderToStaticMarkup(<MatchRow match={tournamentMatch()} hideRatedMark />),
    ).not.toContain(LOGO_LABEL);
  });

  it("진행 중·예정·취소 경기는 로고가 없다", () => {
    for (const status of ["created", "scheduled", "cancelled"] as const) {
      const html = renderToStaticMarkup(
        <MatchRow match={{ ...makeMatch(false), status, scores: [], completedAt: null }} />,
      );
      expect(html).not.toContain(LOGO_LABEL);
    }
  });

  it("왼쪽 묶음은 로고 → 평점 변화 → 유형 이름 순서이고 시간은 맨 끝(오른쪽)이다", () => {
    const html = renderToStaticMarkup(
      <MatchRow
        match={{
          ...withRatingChange(makeMatch(false), "alice", 0.0184),
          specialMatch: rivalMatch,
        }}
        resultPlayerId="alice"
      />,
    );
    expect(html.indexOf(LOGO_LABEL)).toBeLessThan(html.indexOf("+0.018"));
    expect(html.indexOf("+0.018")).toBeLessThan(html.indexOf("라이벌전"));
    expect(html.indexOf("라이벌전")).toBeLessThan(html.indexOf("21:50"));
    expect(html).toContain('<span class="ml-auto min-w-0 truncate">21:50</span>');
  });
});

describe("MatchRow 특수 매치", () => {
  it("특수 매치면 메타 줄 왼쪽에 유형 이름만 붙이고 결과는 쓰지 않는다", () => {
    const match: MatchInfo = {
      ...makeMatch(false),
      specialMatch: { ...rivalMatch, outcome: "rival_overtaken" },
    };
    expect(getMetaText(match)).toBe("라이벌전21:50");
  });

  it("일반 매치는 유형 이름이 없다", () => {
    expect(getMetaText({ ...makeMatch(false), specialMatch: null })).toBe("21:50");
  });
});

describe("MatchRow 시간 표기", () => {
  it("date-time은 날짜·요일·시각을 보인다", () => {
    expect(getMetaText(makeMatch(false), "date-time")).toBe(
      "11월 13일 금 21:50",
    );
  });

  it("완료 경기는 점수 입력 시각, 진행 중 경기는 시작 시각을 보인다", () => {
    expect(getMetaText(makeMatch(false))).toBe("21:50");
    expect(
      getMetaText({ ...makeMatch(false), status: "created", scores: [], completedAt: null }),
    ).toBe("21:40");
  });
});

/** 기준 회원 승패(sr-only)·팀 줄 이름 순서·굵은 아이디·점수 색·메타 줄 평점 변화를 뽑는다 */
const getResultView = (match: MatchInfo, resultPlayerId?: string) => {
  const markup = renderToStaticMarkup(
    <MatchRow match={match} resultPlayerId={resultPlayerId} />,
  );
  const result = /data-match-result="(win|lose)"/.exec(markup)?.[1] ?? null;
  const teamNames = [
    ...markup.matchAll(
      /<span class="flex min-w-0 flex-col text-pk-13[^"]*">((?:<span[^>]*>[^<]*<\/span>)+)<\/span>/g,
    ),
  ].map(([, inner]) => [...inner.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)]);
  const teamLabels = teamNames.map((names) => names.map(([, , name]) => name).join(" · "));
  const boldNames = teamNames.flatMap((names) =>
    names.filter(([, cls]) => cls.includes("font-bold")).map(([, , name]) => name),
  );
  const scoreColors = [
    ...markup.matchAll(/<span class="min-w-5 text-(?:right|left) (text-pk-[a-z]+)">/g),
  ].map(([, color]) => color);
  const delta =
    /<span class="tabular-nums (text-pk-[a-z]+) text-pk-12 font-bold">([^<]+)<\/span>/.exec(markup);
  return {
    result,
    teamLabels,
    boldNames,
    scoreColors,
    delta: delta ? { color: delta[1], label: delta[2] } : null,
  };
};

const withRatingChange = (match: MatchInfo, playerId: string, doubles: number): MatchInfo => ({
  ...match,
  ratingChanges: [
    {
      id: `log-${playerId}`,
      playerId,
      source: "match_completed",
      sourceLogId: match.id,
      previousRating: { singles: 3, doubles: 3 },
      nextRating: { singles: 3, doubles: 3 + doubles },
      delta: { singles: 0, doubles },
      createdAt: new Date("2026-11-13T12:50:00.000Z"),
    },
  ],
});

describe("MatchRow 기준 회원 승패", () => {
  it("기준 회원이 이긴 경기는 그 팀을 왼쪽에 두고 그 아이디만 굵게, 그 팀 점수를 블루로 칠한다", () => {
    expect(getResultView(makeMatch(false), "alice")).toMatchObject({
      result: "win",
      teamLabels: ["alice · bob", "carol · dave"],
      boldNames: ["alice"],
      scoreColors: ["text-pk-primary", "text-pk-muted"],
    });
  });

  it("기준 회원이 진 경기도 그 팀을 왼쪽에 두고 그 팀 점수를 빨강, 상대 점수를 회색으로 칠한다", () => {
    expect(getResultView(makeMatch(false), "carol")).toMatchObject({
      result: "lose",
      teamLabels: ["carol · dave", "alice · bob"],
      boldNames: ["carol"],
      scoreColors: ["text-pk-down", "text-pk-muted"],
    });
  });

  it("메타 줄에 그 경기로 바뀐 기준 회원 평점(경기 분류)을 붙인다", () => {
    expect(getResultView(withRatingChange(makeMatch(false), "alice", 0.0184), "alice").delta).toEqual({
      color: "text-pk-up",
      label: "+0.018",
    });
    expect(getResultView(withRatingChange(makeMatch(false), "carol", -0.024), "carol").delta).toEqual({
      color: "text-pk-down",
      label: "−0.024",
    });
  });

  it("기준 회원 평점 변경 로그가 없으면(평점 미반영 등) 평점 변화가 없다", () => {
    expect(getResultView(makeMatch(true), "alice").delta).toBeNull();
    expect(getResultView(withRatingChange(makeMatch(false), "bob", 0.02), "alice").delta).toBeNull();
  });

  it("기준 회원이 없으면 이긴 팀이 왼쪽이고 이긴 팀 전체가 굵다", () => {
    const loserFirst: MatchInfo = { ...makeMatch(false), scores: [{ scoreA: 7, scoreB: 11 }] };
    expect(getResultView(loserFirst)).toMatchObject({
      result: null,
      teamLabels: ["carol · dave", "alice · bob"],
      boldNames: [],
      scoreColors: ["text-pk-primary", "text-pk-muted"],
      delta: null,
    });
    expect(getResultView(withRatingChange(loserFirst, "erin", 0.02), "erin")).toMatchObject({
      result: null,
      delta: null,
    });
  });

  it("점수가 없거나 승자가 없으면 기준 회원 강조는 없고 그 팀만 왼쪽에 둔다", () => {
    expect(
      getResultView({ ...makeMatch(false), status: "created", scores: [], completedAt: null }, "carol"),
    ).toMatchObject({ result: null, teamLabels: ["carol · dave", "alice · bob"], boldNames: [] });
    expect(
      getResultView({ ...makeMatch(false), scores: [{ scoreA: 11, scoreB: 11 }] }, "carol").result,
    ).toBeNull();
  });
});

/** 가운데 칸 글자(점수 제외)와 메타 줄 유무 */
const renderRow = (match: MatchInfo, timeLabel?: "time" | "none") =>
  renderToStaticMarkup(<MatchRow match={match} timeLabel={timeLabel} />);

describe("MatchRow 가운데 칸", () => {
  it("점수가 있으면 왼쪽 팀 점수 : 오른쪽 팀 점수다", () => {
    const html = renderRow({ ...makeMatch(false), scores: [{ scoreA: 7, scoreB: 11 }] });
    expect(html.indexOf(">11<")).toBeLessThan(html.indexOf(">7<"));
    expect(html).not.toContain(">vs<");
  });

  it("진행 중이면 앰버 점과 진행 중, 예정이면 vs다", () => {
    const live = renderRow({ ...makeMatch(false), status: "created", scores: [], completedAt: null });
    expect(live).toContain("bg-pk-hl");
    expect(live).toContain("진행 중");
    expect(live).not.toContain(">vs<");
    const scheduled = renderRow({ ...makeMatch(false), status: "scheduled", scores: [], completedAt: null });
    expect(scheduled).toContain(">vs<");
    expect(scheduled).not.toContain("진행 중");
  });

  it("시간이 none이고 보일 것이 없으면 메타 줄이 없고, 특수 매치만 있으면 그것만 보인다", () => {
    expect(renderRow(makeMatch(true), "none")).not.toContain("text-pk-12 text-pk-muted tabular-nums");
    const html = renderRow(
      {
        ...makeMatch(false),
        specialMatch: {
          kind: "rival",
          defendingTeamIndex: 1,
          protagonistIds: ["alice", "carol"],
          rivalPairs: [{ attackerId: "alice", defenderId: "carol" }],
          outcome: null,
        },
      },
      "none",
    );
    expect(html).not.toContain("21:50");
    expect(html).toContain("라이벌전");
  });
});
