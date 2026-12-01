import { describe, expect, it } from "vitest";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";
import {
  findRecommendedStartMatches,
  getRecommendedStartToast,
} from "@/lib/recommendedStart";
import type { MatchInfo } from "@/types/match";

const STARTED_AT = "2026-12-01T10:00:00.000Z";

const match = (
  creatorPlayerId: string,
  matchStartsAt: string,
  sessionId: string | null = "s1",
  status: "created" | "scheduled" = "created",
) =>
  ({
    status,
    creatorPlayerId,
    matchStartsAt,
    session: sessionId ? { id: sessionId } : undefined,
  }) as MatchInfo;

const session = (
  lastRecommendedStart: {
    playerId: string;
    username: string;
    startedAt: string;
  } | null,
  participantIds = ["me", "other", "third"],
): Pick<
  MatchSessionDetailInfo,
  "id" | "participants" | "lastRecommendedStart"
> => ({
  id: "s1",
  participants: participantIds.map((id) => ({
    id,
    username: id,
    gender: "M" as const,
    duprRating: null,
    isGuest: false,
  })),
  lastRecommendedStart,
});

const otherStart = { playerId: "other", username: "other", startedAt: STARTED_AT };

describe("findRecommendedStartMatches", () => {
  it("시작한 회원이 그 시각에 만든 이 세션 진행 중 경기만 고른다", () => {
    const matches = [
      match("other", STARTED_AT),
      // 시작 응답의 경기 시각은 초 아래가 남아 있을 수 있다
      match("other", "2026-12-01T10:00:00.640Z"),
      match("other", "2026-12-01T09:50:00.000Z"),
      match("third", STARTED_AT),
      match("other", STARTED_AT, "s2"),
      match("other", STARTED_AT, null),
      match("other", STARTED_AT, "s1", "scheduled"),
    ];
    expect(findRecommendedStartMatches(matches, "s1", otherStart)).toEqual([
      matches[0],
      matches[1],
    ]);
  });
});

describe("getRecommendedStartToast", () => {
  const base = {
    session: session(otherStart),
    playerId: "me",
    inProgressMatches: [match("other", STARTED_AT), match("other", STARTED_AT)],
    now: new Date("2026-12-01T10:01:00.000Z"),
    lastShownKey: null,
  };

  it("남이 시작한 지 2분 안이면 코트 수와 상관없이 토스트 하나를 띄운다", () => {
    expect(getRecommendedStartToast(base)?.message).toBe(
      "other님이 추천 매칭을 시작했어요",
    );
  });

  it("내가 시작했으면 띄우지 않는다", () => {
    expect(getRecommendedStartToast({ ...base, playerId: "other" })).toBeNull();
  });

  it("세션 참여자가 아니면 띄우지 않는다", () => {
    expect(
      getRecommendedStartToast({
        ...base,
        session: session(otherStart, ["other", "third"]),
      }),
    ).toBeNull();
  });

  it("시작한 사람이 세션 참여자가 아니어도 띄운다", () => {
    expect(
      getRecommendedStartToast({
        ...base,
        session: session(otherStart, ["me", "third"]),
      }),
    ).not.toBeNull();
  });

  it("2분이 지났으면 띄우지 않는다", () => {
    expect(
      getRecommendedStartToast({
        ...base,
        now: new Date("2026-12-01T10:02:00.000Z"),
      }),
    ).toBeNull();
  });

  it("이 기기에서 이미 띄운 시작은 다시 띄우지 않고, 새 시작은 띄운다", () => {
    const shown = getRecommendedStartToast(base)!;
    expect(
      getRecommendedStartToast({ ...base, lastShownKey: shown.key }),
    ).toBeNull();
    const later = "2026-12-01T10:00:30.000Z";
    expect(
      getRecommendedStartToast({
        ...base,
        session: session({ ...otherStart, startedAt: later }),
        inProgressMatches: [match("other", later)],
        lastShownKey: shown.key,
      }),
    ).not.toBeNull();
  });

  it("그때 시작한 경기가 진행 중으로 남아 있지 않으면 띄우지 않는다", () => {
    expect(
      getRecommendedStartToast({ ...base, inProgressMatches: [] }),
    ).toBeNull();
    // 같은 사람이 직접 시작한 다른 경기만 있는 경우
    expect(
      getRecommendedStartToast({
        ...base,
        inProgressMatches: [match("other", "2026-12-01T10:00:40.000Z")],
      }),
    ).toBeNull();
  });

  it("추천 매칭 기록이 없거나 세션이 없으면 띄우지 않는다", () => {
    expect(
      getRecommendedStartToast({ ...base, session: session(null) }),
    ).toBeNull();
    expect(getRecommendedStartToast({ ...base, session: null })).toBeNull();
  });
});
