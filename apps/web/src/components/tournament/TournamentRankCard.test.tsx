import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SessionPlayerReport } from "@pkpkdupr/shared/ranking";
import type { TournamentPlacement } from "@pkpkdupr/shared/tournament";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

// 아바타가 쓰는 lib/api가 Supabase 환경변수를 요구하므로 대신한다
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  resolveAssetUrl: (url?: string | null) => url ?? null,
}));

import { TournamentRankCard, formatPlacementUnitName } from "./TournamentRankCard";

const member = (id: string) => ({ id, username: id });

const makeSession = (
  placements?: TournamentPlacement[],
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
  isToday: false,
  participants: [member("alice"), member("bob"), member("carol")] as MatchSessionDetailInfo["participants"],
  matchCount: 6,
  placements,
});

const makeMine = (
  overrides: Partial<SessionPlayerReport> = {},
): SessionPlayerReport =>
  ({
    player: { id: "alice", username: "alice" },
    matchCount: 4,
    wins: 3,
    losses: 1,
    ratingBefore: 3.5,
    ratingAfter: 3.584,
    ratingDelta: 0.084,
    rankBefore: null,
    rankAfter: null,
    ...overrides,
  }) as SessionPlayerReport;

const render = (
  session: MatchSessionDetailInfo,
  mine: SessionPlayerReport | null,
) => renderToStaticMarkup(<TournamentRankCard session={session} mine={mine} />);

describe("formatPlacementUnitName", () => {
  it("1명은 아이디, 2명은 'a · b', 3명 이상은 '대표 외 N명'", () => {
    expect(formatPlacementUnitName([member("a")])).toBe("a");
    expect(formatPlacementUnitName([member("a"), member("b")])).toBe("a · b");
    expect(
      formatPlacementUnitName([member("a"), member("b"), member("c"), member("d")]),
    ).toBe("a 외 3명");
  });
});

describe("TournamentRankCard", () => {
  it("종료 표시와 순위 오름차순 줄, 승패는 record가 있을 때만", () => {
    const html = render(
      makeSession([
        { place: 2, players: [member("bob")], record: null },
        { place: 1, players: [member("alice"), member("carol")], record: { wins: 3, losses: 1 } },
      ]),
      null,
    );
    expect(html).toContain("종료");
    expect(html).toContain("3명 참여");
    expect(html.indexOf("alice · carol")).toBeLessThan(html.indexOf(">bob<"));
    expect(html.match(/승 /g)).toHaveLength(1);
    expect(html).not.toContain("내 기록");
  });

  it("순위가 없으면 순위 줄 없이 내 기록 줄만, 평점 상승은 pk-up-on-deep", () => {
    const html = render(makeSession([]), makeMine());
    expect(html).not.toContain("최종 순위");
    expect(html).toContain("내 기록");
    expect(html).toContain("3승 1패");
    expect(html).toContain("+0.084");
    expect(html).toContain("text-pk-up-on-deep");
  });

  it("하락은 pk-down-on-deep, 0은 흐린 흰색, 세션 후 평점이 없으면 승패만", () => {
    expect(render(makeSession(), makeMine({ ratingDelta: -0.05 }))).toContain(
      "text-pk-down-on-deep",
    );
    const flat = render(makeSession(), makeMine({ ratingDelta: 0 }));
    expect(flat).toContain("0.000");
    expect(flat).not.toContain("on-deep");
    const unrated = render(
      makeSession(),
      makeMine({ ratingAfter: null, ratingDelta: 0 }),
    );
    expect(unrated).toContain("3승 1패");
    expect(unrated).not.toContain("0.000");
  });
});

describe("TournamentRankCard 평점 상승 방식", () => {
  const rise = (rank: number, id: string, ratingDelta: number) => ({
    rank,
    player: member(id),
    ratingDelta,
    wins: 1,
    pointDiff: 0,
  });
  const ratingRiseSession = (
    placements: TournamentPlacement[] = [
      { place: 1, players: [member("colin")], record: { wins: 3, losses: 0 } },
      { place: 2, players: [member("dana")], record: null },
      { place: 3, players: [member("erin")], record: null },
    ],
  ): MatchSessionDetailInfo => ({
    ...makeSession(placements),
    placementMethod: "rating_rise",
    ratingRiseRanking: [
      rise(1, "colin", 0.142),
      rise(2, "dana", 0.05),
      rise(3, "erin", 0.01),
      rise(4, "alice", -0.02),
    ] as MatchSessionDetailInfo["ratingRiseRanking"],
  });

  it("라벨 없이 승패 대신 상승폭, mine null이면 내 줄·띠 없음", () => {
    const html = render(ratingRiseSession(), null);
    expect(html).not.toContain("평점 상승 순위");
    expect(html).toContain("+0.142");
    expect(html).not.toContain("3승 0패");
    expect(html).not.toContain("bg-white/[0.12]");
  });

  it("2명 단위이거나 순위에 없는 단위는 오른쪽을 비운다", () => {
    const html = render(
      ratingRiseSession([
        { place: 1, players: [member("colin"), member("dana")], record: null },
        { place: 2, players: [member("zed")], record: null },
      ]),
      null,
    );
    expect(html).not.toContain("on-deep");
    expect(html).not.toContain("+0.");
  });

  it("3위 밖이면 '내 기록' 대신 내 순위·변화 줄", () => {
    const html = render(ratingRiseSession(), makeMine());
    expect(html).not.toContain("내 기록");
    expect(html).toContain(">alice<");
    expect(html).toContain("−0.020");
    expect(html).toContain("text-white/60");
  });

  it("1~3위면 내 줄 없이 그 줄에 띠", () => {
    const html = render(
      ratingRiseSession(),
      makeMine({ player: { id: "dana", username: "dana" } } as Partial<SessionPlayerReport>),
    );
    expect(html.match(/bg-white\/\[0\.12\]/g)).toHaveLength(1);
    expect(html.match(/>dana</g)).toHaveLength(1);
    expect(html).not.toContain("내 기록");
  });

  it("순위에 없으면 내 줄도 띠도 없다", () => {
    const html = render(
      ratingRiseSession(),
      makeMine({ player: { id: "zed", username: "zed" } } as Partial<SessionPlayerReport>),
    );
    expect(html).not.toContain("내 기록");
    expect(html).not.toContain("bg-white/[0.12]");
    expect(html).not.toContain(">zed<");
  });

  it("관리자 입력 방식은 승패와 '내 기록' 줄 그대로", () => {
    const html = render(
      { ...ratingRiseSession(), placementMethod: "manual", ratingRiseRanking: undefined },
      makeMine(),
    );
    expect(html).toContain("3승 0패");
    expect(html).toContain("내 기록");
    expect(html).not.toContain("+0.142");
  });
});
