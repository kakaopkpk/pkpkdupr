import { describe, expect, it } from "vitest";
import {
  buildSessionKakaoShare,
  getSessionInviteDescription,
  getSessionKakaoShareLabel,
  getSessionResultDescription,
  SESSION_INVITE_TEMPLATE_ID,
  SESSION_RESULT_TEMPLATE_ID,
} from "./sessionKakaoShare";

type Session = Parameters<typeof buildSessionKakaoShare>[0];

const makeSession = (overrides: Partial<Session> = {}): Session => ({
  id: "s-1",
  name: "목요 정기운동",
  kind: "regular",
  date: "2026-12-17T18:00:00+09:00",
  dateKey: "2026-12-17",
  startTime: "18:00",
  endTime: "21:00",
  location: "야탑초등학교",
  capacity: null,
  participants: [],
  ...overrides,
});

const participants = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `p${index}` })) as Session["participants"];

describe("getSessionInviteDescription", () => {
  it("날짜·시간 → 장소 순서다", () => {
    expect(getSessionInviteDescription(makeSession())).toBe(
      "12월 17일 목 18:00~21:00 · 야탑초등학교",
    );
  });

  it("회원 세션 정원이 있으면 끝에 정원을 붙이고 지금 참여 수는 넣지 않는다", () => {
    expect(
      getSessionInviteDescription(
        makeSession({
          kind: "custom",
          date: "2026-12-19T00:00:00+09:00",
          dateKey: "2026-12-19",
          startTime: "10:00",
          endTime: "12:00",
          location: "탄천 코트",
          capacity: 8,
          participants: participants(3),
        }),
      ),
    ).toBe("12월 19일 토 10:00~12:00 · 탄천 코트 · 정원 8명");
  });

  it("시각·장소가 없으면 그 조각을 뺀다", () => {
    expect(
      getSessionInviteDescription(
        makeSession({
          kind: "custom",
          date: "2026-12-26T00:00:00+09:00",
          dateKey: "2026-12-26",
          startTime: null,
          endTime: null,
          location: "",
        }),
      ),
    ).toBe("12월 26일 토");
  });

  it("대회면 맨 앞에 대회를 붙인다", () => {
    expect(
      getSessionInviteDescription(
        makeSession({ kind: "tournament", startTime: null, endTime: null }),
      ),
    ).toBe("대회 · 12월 17일 목 · 야탑초등학교");
  });
});

describe("getSessionResultDescription", () => {
  it("날짜 · n명 참여 · n경기다", () => {
    expect(
      getSessionResultDescription(makeSession(), { participantCount: 12, matchCount: 9 }),
    ).toBe("12월 17일 목 · 12명 참여 · 9경기");
    expect(
      getSessionResultDescription(makeSession({ kind: "tournament" }), {
        participantCount: 8,
        matchCount: 6,
      }),
    ).toBe("대회 · 12월 17일 목 · 8명 참여 · 6경기");
  });
});

describe("buildSessionKakaoShare", () => {
  it("끝나기 전 세션은 초대 템플릿이다", () => {
    expect(buildSessionKakaoShare(makeSession(), { isEnded: false })).toEqual({
      templateId: SESSION_INVITE_TEMPLATE_ID,
      templateArgs: {
        TITLE: "목요 정기운동",
        DESCRIPTION: "12월 17일 목 18:00~21:00 · 야탑초등학교",
        SESSION_ID: "s-1",
      },
    });
  });

  it("끝난 세션은 결과 템플릿이고 숫자는 리포트 값이다", () => {
    expect(
      buildSessionKakaoShare(makeSession({ participants: participants(5) }), {
        isEnded: true,
        counts: { participantCount: 12, matchCount: 9 },
      }),
    ).toEqual({
      templateId: SESSION_RESULT_TEMPLATE_ID,
      templateArgs: {
        TITLE: "목요 정기운동",
        DESCRIPTION: "12월 17일 목 · 12명 참여 · 9경기",
        SESSION_ID: "s-1",
      },
    });
  });

  it("리포트가 없는 끝난 세션은 참여자 수와 0경기다", () => {
    expect(
      buildSessionKakaoShare(makeSession({ participants: participants(4) }), {
        isEnded: true,
        counts: null,
      }).templateArgs.DESCRIPTION,
    ).toBe("12월 17일 목 · 4명 참여 · 0경기");
  });
});

describe("getSessionKakaoShareLabel", () => {
  it("끝나기 전은 초대, 끝난 세션은 결과 공유다", () => {
    expect(getSessionKakaoShareLabel(false)).toBe("카카오톡으로 초대");
    expect(getSessionKakaoShareLabel(true)).toBe("카카오톡으로 결과 공유");
  });
});
