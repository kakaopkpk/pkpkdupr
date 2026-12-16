import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TournamentRatingRiseEntry } from "@pkpkdupr/shared/tournament";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

// 아바타가 쓰는 lib/api가 Supabase 환경변수를 요구하므로 대신한다
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  resolveAssetUrl: (url?: string | null) => url ?? null,
}));

import { TournamentRatingRiseSection } from "./TournamentRatingRiseSection";

const member = (id: string) => ({ id, username: id });

const entry = (
  rank: number,
  id: string,
  ratingDelta: number,
): TournamentRatingRiseEntry =>
  ({
    rank,
    player: member(id),
    ratingDelta,
    wins: 1,
    pointDiff: 0,
  }) as TournamentRatingRiseEntry;

const RANKING = [
  entry(1, "colin", 0.142),
  entry(2, "dana", 0.05),
  entry(3, "erin", 0),
  entry(4, "brad", -0.012),
];

const makeSession = (
  overrides: Partial<MatchSessionDetailInfo> = {},
): MatchSessionDetailInfo => ({
  id: "Stour001",
  name: "가을 대회",
  kind: "tournament",
  date: "2026-11-21T01:00:00.000Z",
  dateKey: "2026-11-21",
  location: "야탑초등학교",
  startTime: "10:00",
  endTime: "18:00",
  completedAt: null,
  lastRecommendedStart: null,
  capacity: null,
  isToday: true,
  participants: [] as MatchSessionDetailInfo["participants"],
  matchCount: 6,
  placements: [],
  placementMethod: "rating_rise",
  ratingRiseRanking: RANKING,
  ...overrides,
});

const render = (
  session: MatchSessionDetailInfo,
  currentPlayerId: string | null = null,
) =>
  renderToStaticMarkup(
    <TournamentRatingRiseSection
      session={session}
      currentPlayerId={currentPlayerId}
    />,
  );

describe("TournamentRatingRiseSection", () => {
  it("관리자 입력 방식·대회 아님·순위가 비면 아무것도 그리지 않는다", () => {
    expect(render(makeSession({ placementMethod: "manual" }))).toBe("");
    expect(render(makeSession({ kind: "custom" }))).toBe("");
    expect(render(makeSession({ ratingRiseRanking: [] }))).toBe("");
    expect(render(makeSession({ ratingRiseRanking: undefined }))).toBe("");
  });

  it("라벨과 앞 3줄, 변화 색(상승·하락·0)", () => {
    const html = render(makeSession());
    expect(html).toContain("평점 상승 순위");
    expect(html).toContain(">colin<");
    expect(html).toContain("+0.142");
    expect(html).toContain("text-pk-up-on-deep");
    expect(html).toContain(">erin<");
    expect(html).toContain("text-white/70");
    expect(html).not.toContain(">brad<");
    expect(html).not.toContain("bg-white/[0.12]");
  });

  it("3위 밖이면 구분선 아래 내 줄(흐린 순위 숫자, 하락 색)", () => {
    const html = render(makeSession(), "brad");
    expect(html).toContain(">brad<");
    expect(html).toContain("text-white/60");
    expect(html).toContain("text-pk-down-on-deep");
    expect(html).not.toContain("bg-white/[0.12]");
    expect(html.indexOf(">erin<")).toBeLessThan(html.indexOf(">brad<"));
  });

  it("1~3위면 내 줄 없이 그 줄에 띠", () => {
    const html = render(makeSession(), "dana");
    expect(html.match(/bg-white\/\[0\.12\]/g)).toHaveLength(1);
    expect(html.match(/>dana</g)).toHaveLength(1);
    expect(html).not.toContain("text-white/60");
  });

  it("대상이 아니면(게스트·안 뜀) 내 줄도 띠도 없다", () => {
    const html = render(makeSession(), "guest01");
    expect(html).toContain("평점 상승 순위");
    expect(html).not.toContain("bg-white/[0.12]");
    expect(html).not.toContain("text-white/60");
  });
});
