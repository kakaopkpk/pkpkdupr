import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MatchInfo } from "@/types/match";

// 아바타가 쓰는 lib/api가 Supabase 환경변수를 요구하므로 대신한다
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  resolveAssetUrl: (url?: string | null) => url ?? null,
}));
vi.mock("@/context/AppNavigationContext", () => ({
  useAppNavigation: () => ({ openMatchDetail: vi.fn() }),
}));

import {
  BracketRoundCard,
  TournamentBracketSection,
} from "./TournamentBracketSection";

const ME = "alice";

const makePlayer = (id: string, doubles: number | null = null) => ({
  id,
  username: id,
  duprRating: doubles === null ? null : { singles: null, doubles },
  gender: "M" as const,
  status: "active" as const,
  isGuest: false,
  createdAt: new Date("2026-11-01T00:00:00.000Z"),
  updatedAt: new Date("2026-11-01T00:00:00.000Z"),
});

const makeMatch = (
  overrides: Partial<MatchInfo> & Pick<MatchInfo, "id">,
  playerIds: [string, string, string, string] = ["bob", "carol", "dave", "erin"],
): MatchInfo => ({
  type: "mixed-doubles",
  source: "admin_created",
  creatorPlayerId: "admin",
  status: "scheduled",
  teams: [
    {
      id: `${overrides.id}-a`,
      name: "Team A",
      players: [makePlayer(playerIds[0], 4), makePlayer(playerIds[1])],
    },
    {
      id: `${overrides.id}-b`,
      name: "Team B",
      players: [makePlayer(playerIds[2], 3.5), makePlayer(playerIds[3], 3.5)],
    },
  ],
  scores: [],
  resultSubmittedByPlayerId: null,
  resultSubmittedAt: null,
  location: "야탑초등학교",
  // 19:08 KST
  matchStartsAt: "2026-11-19T10:08:00.000Z",
  createdAt: "2026-11-18T00:00:00.000Z",
  updatedAt: "2026-11-18T00:00:00.000Z",
  completedAt: null,
  ratingExcluded: false,
  round: 1,
  ...overrides,
});

const myLossInRound = (round: number | null) =>
  makeMatch(
    {
      id: "m1",
      round,
      status: "completed",
      scores: [{ scoreA: 7, scoreB: 11 }] as MatchInfo["scores"],
      // 19:20 KST
      completedAt: "2026-11-19T10:20:00.000Z",
      ratingChanges: [
        {
          id: "log-1",
          playerId: ME,
          source: "match_completed",
          sourceLogId: "match-completed-m1-1",
          previousRating: { singles: 3, doubles: 3.5 },
          nextRating: { singles: 3, doubles: 3.458 },
          delta: { singles: 0, doubles: -0.042 },
          createdAt: new Date("2026-11-19T10:20:00.000Z"),
        },
      ],
    },
    [ME, "carol", "dave", "erin"],
  );

describe("BracketRoundCard", () => {
  const renderCard = (
    matches: MatchInfo[],
    round: number | null = 1,
    resultPlayerId?: string,
  ) =>
    renderToStaticMarkup(
      <BracketRoundCard
        round={round}
        matches={matches}
        resultPlayerId={resultPlayerId}
        onOpenMatch={() => {}}
      />,
    );

  it("예정 경기는 가운데 vs이고 시각·팀 평균·진행 중 표시가 없다", () => {
    const html = renderCard([makeMatch({ id: "m1" })]);
    expect(html).toContain(">vs<");
    expect(html).not.toContain("19:08");
    expect(html).not.toContain("평균");
    expect(html).not.toContain("진행 중");
    expect(html).not.toContain("bg-pk-hl");
  });

  it("진행 중 경기는 가운데에 앰버 점과 진행 중을 보이고 vs는 없다", () => {
    const html = renderCard([makeMatch({ id: "m1", status: "created" })]);
    expect(html).toContain("bg-pk-hl");
    expect(html).toContain("진행 중");
    expect(html).not.toContain(">vs<");
    expect(html).not.toContain("19:08");
  });

  it("끝난 라운드 경기는 점수만 보이고 시각·평균이 없으며 이긴 팀이 왼쪽이다", () => {
    const html = renderCard([
      makeMatch(
        { id: "m1", status: "completed", scores: [{ scoreA: 7, scoreB: 11 }] as MatchInfo["scores"] },
        [ME, "carol", "dave", "erin"],
      ),
    ]);
    expect(html).toContain(">11<");
    expect(html).not.toContain("19:08");
    expect(html).not.toContain("평균");
    expect(html).not.toContain("data-match-result");
    expect(html.indexOf("dave")).toBeLessThan(html.indexOf(ME));
  });

  it("내 경기 보기면 내 팀이 왼쪽이고 내 평점 변화를 라운드 제목 줄에 둔다", () => {
    const html = renderCard([myLossInRound(1)], 1, ME);
    expect(html).toContain('data-match-result="lose"');
    expect(html.indexOf(ME)).toBeLessThan(html.indexOf("dave"));
    // 평점 변화는 경기 줄 앞(제목 줄)에 한 번만 나온다
    expect(html.match(/0\.042/g)).toHaveLength(1);
    expect(html.indexOf("0.042")).toBeLessThan(html.indexOf(ME));
    expect(html).not.toContain("19:08");
  });

  it("내 경기 보기의 예정 경기도 내 팀이 왼쪽이다", () => {
    const html = renderCard(
      [makeMatch({ id: "m1" }, ["bob", "carol", ME, "erin"])],
      1,
      ME,
    );
    expect(html.indexOf(ME)).toBeLessThan(html.indexOf("bob"));
  });

  it("내 경기 보기에서 한 라운드에 내 경기가 둘이면 경기 줄마다 메타 줄에 평점 변화를 보인다(시각 없음)", () => {
    const html = renderCard(
      [myLossInRound(1), { ...myLossInRound(1), id: "m2" }],
      1,
      ME,
    );
    expect(html.match(/0\.042/g)).toHaveLength(2);
    expect(html).not.toContain("19:20");
  });

  it("라운드 경기 줄은 평점 반영 경기도 로고가 없어 메타 줄이 없다", () => {
    const rated = renderCard([myLossInRound(1)]);
    expect(rated).not.toContain('aria-label="평점 반영 경기"');
    expect(rated).not.toContain("text-pk-12 text-pk-muted tabular-nums");
    expect(rated).not.toContain("19:20");
    const excluded = renderCard([{ ...myLossInRound(1), ratingExcluded: true, ratingChanges: [] }]);
    expect(excluded).not.toContain("평점 미반영");
    expect(excluded).not.toContain('aria-label="평점 반영 경기"');
    expect(excluded).not.toContain("text-pk-12 text-pk-muted tabular-nums");
  });

  it("그 밖의 경기는 메타 줄(평점 변화·시각)이 있는 경기 줄이고 로고는 없다", () => {
    const html = renderCard([myLossInRound(null)], null, ME);
    expect(html).toContain("그 밖의 경기");
    expect(html).toContain("19:20");
    expect(html.match(/0\.042/g)).toHaveLength(1);
    expect(html.indexOf("0.042")).toBeLessThan(html.indexOf("19:20"));
    expect(html).not.toContain('aria-label="평점 반영 경기"');
  });
});

describe("TournamentBracketSection", () => {
  it("라운드마다 카드 첫 줄에 라운드 이름을 보이고 라운드 없는 경기는 맨 끝이다", () => {
    const html = renderToStaticMarkup(
      <TournamentBracketSection
        matches={[
          makeMatch({ id: "free", round: null }),
          makeMatch({ id: "r2", round: 2 }),
          makeMatch({ id: "r1", round: 1 }),
          makeMatch({ id: "cancel", round: 3, status: "cancelled" }),
        ]}
      />,
    );
    expect(html).toContain("대진");
    const first = html.indexOf("1라운드");
    const second = html.indexOf("2라운드");
    const other = html.indexOf("그 밖의 경기");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(other).toBeGreaterThan(second);
    expect(html).not.toContain("3라운드");
    // 전환 라벨 개수는 보이는 대진 줄 수다(취소 경기 제외)
    expect(html).toContain("전체 3");
    expect(html).toContain("내 경기 0");
  });

  it("경기가 없으면 빈 상태 문구를 보이고 showFilter가 거짓이면 전환이 없다", () => {
    const html = renderToStaticMarkup(
      <TournamentBracketSection matches={[]} showFilter={false} />,
    );
    expect(html).toContain("아직 대진이 없어요");
    expect(html).not.toContain("전체");
  });
});
