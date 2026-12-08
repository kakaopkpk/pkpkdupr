import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));

import {
  getNextLiveSessionBoundary,
  pickCompletableSession,
  pickLiveSession,
  pickRecordingSession,
} from "@/context/LiveSessionContext";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

const makeSession = (
  overrides: Pick<MatchSessionDetailInfo, "id" | "kind" | "date"> &
    Partial<MatchSessionDetailInfo>,
): MatchSessionDetailInfo =>
  ({
    name: overrides.id,
    location: "야탑초등학교",
    startTime: null,
    endTime: null,
    participants: [],
    ...overrides,
  }) as MatchSessionDetailInfo;

// 2026-11-19(목) KST
const at = (time: string) => new Date(`2026-11-19T${time}:00+09:00`);

describe("pickLiveSession", () => {
  it("대회 세션은 시작 시각부터 자동 완료(종료 1시간 뒤) 전까지 진행 중이다", () => {
    const tournament = makeSession({
      id: "T",
      kind: "tournament",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "17:00",
    });

    expect(pickLiveSession([tournament], at("09:59"))).toBeNull();
    expect(pickLiveSession([tournament], at("10:00"))?.id).toBe("T");
    expect(pickLiveSession([tournament], at("17:59"))?.id).toBe("T");
    expect(pickLiveSession([tournament], at("18:00"))).toBeNull();
  });

  it("시작 시각 없는 대회 세션은 세션 시각(date)부터 진행 중이다", () => {
    const tournament = makeSession({
      id: "T",
      kind: "tournament",
      date: at("00:00").toISOString(),
    });

    expect(pickLiveSession([tournament], at("00:00"))?.id).toBe("T");
  });

  it("회원 세션도 세션 시각(그날 0시)이 아니라 시작 시각부터 진행 중이다", () => {
    const custom = makeSession({
      id: "C",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "18:00",
      endTime: "21:00",
    });

    expect(pickLiveSession([custom], at("08:00"))).toBeNull();
    expect(pickLiveSession([custom], at("17:59"))).toBeNull();
    expect(pickLiveSession([custom], at("18:00"))?.id).toBe("C");
  });

  it("시작 시각 없는 회원 세션은 세션 시각(date)부터 진행 중이다", () => {
    const untimed = makeSession({
      id: "U",
      kind: "custom",
      date: at("00:00").toISOString(),
    });

    expect(pickLiveSession([untimed], at("00:00"))?.id).toBe("U");
  });

  it("회원 세션은 종료 1시간 뒤에 끝나고, 종료 시각이 없으면 자정까지 진행 중이다", () => {
    const custom = makeSession({
      id: "C",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "12:00",
    });
    const untimed = makeSession({
      id: "U",
      kind: "custom",
      date: at("10:00").toISOString(),
    });

    expect(pickLiveSession([custom], at("12:59"))?.id).toBe("C");
    expect(pickLiveSession([custom], at("13:00"))).toBeNull();
    expect(pickLiveSession([untimed], at("23:59"))?.id).toBe("U");
  });

  it("완료하지 않은 정기 세션은 세션 시각(18:00)부터 자동 완료 22:00 전까지 진행 중이다", () => {
    const regular = makeSession({
      id: "R",
      kind: "regular",
      date: at("18:00").toISOString(),
      startTime: "18:00",
      endTime: "21:00",
    });

    expect(pickLiveSession([regular], at("17:59"))).toBeNull();
    expect(pickLiveSession([regular], at("18:00"))?.id).toBe("R");
    expect(pickLiveSession([regular], at("22:00"))).toBeNull();
  });
});

describe("pickRecordingSession", () => {
  it("시작 전 회원 세션도 그날 0시부터 기록 세션이다", () => {
    const custom = makeSession({
      id: "C",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "18:00",
      endTime: "21:00",
    });

    expect(pickRecordingSession([custom], at("00:00"))?.id).toBe("C");
    expect(pickRecordingSession([custom], at("08:00"))?.id).toBe("C");
  });

  it("시작 전 대회 세션은 기록 세션이 아니다", () => {
    const tournament = makeSession({
      id: "T",
      kind: "tournament",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "17:00",
    });

    expect(pickRecordingSession([tournament], at("09:59"))).toBeNull();
    expect(pickRecordingSession([tournament], at("10:00"))?.id).toBe("T");
  });

  it("종료 시각이 지난 회원·대회 세션도 자정까지 기록 세션이다", () => {
    const custom = makeSession({
      id: "C",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "12:00",
    });

    expect(pickRecordingSession([custom], at("12:00"))?.id).toBe("C");
    expect(pickRecordingSession([custom], at("23:59"))?.id).toBe("C");
  });

  it("같은 날 끝난 세션보다 진행 중 세션을 먼저 고른다", () => {
    const ended = makeSession({
      id: "A",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "12:00",
    });
    const live = makeSession({
      id: "B",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "14:00",
      endTime: "16:00",
    });

    expect(pickLiveSession([ended, live], at("15:00"))?.id).toBe("B");
    expect(pickRecordingSession([ended, live], at("15:00"))?.id).toBe("B");
  });
});

describe("getNextLiveSessionBoundary", () => {
  it("대회 세션 시작 전이면 다음 경계는 그 시작 시각이다", () => {
    const tournament = makeSession({
      id: "T",
      kind: "tournament",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "17:00",
    });

    expect(getNextLiveSessionBoundary([tournament], at("09:00"))).toEqual(
      at("10:00"),
    );
  });

  it("회원 세션은 시작 시각·완료 가능 시각·자동 완료 시각을 경계로 쓴다", () => {
    const custom = makeSession({
      id: "C",
      kind: "custom",
      date: at("00:00").toISOString(),
      startTime: "10:00",
      endTime: "12:00",
    });

    expect(getNextLiveSessionBoundary([custom], at("09:00"))).toEqual(
      at("10:00"),
    );
    expect(getNextLiveSessionBoundary([custom], at("10:00"))).toEqual(
      at("11:50"),
    );
    expect(getNextLiveSessionBoundary([custom], at("11:50"))).toEqual(
      at("13:00"),
    );
    // 자동 완료 뒤 회원 세션 만료(다음 날 0시) 전 가장 이른 경계는 정기 회차 시작(목요일 18:00)이다
    expect(getNextLiveSessionBoundary([custom], at("13:00"))).toEqual(
      at("18:00"),
    );
  });
});

describe("정기 세션 완료", () => {
  const regular = makeSession({
    id: "R",
    kind: "regular",
    date: at("18:00").toISOString(),
    startTime: "18:00",
    endTime: "21:00",
    completedAt: null,
  });

  it("종료 10분 전 20:50부터 22:00 전까지 완료할 수 있고, 그동안 LIVE는 이어진다", () => {
    expect(pickCompletableSession([regular], at("20:49"))).toBeNull();
    expect(pickCompletableSession([regular], at("20:50"))?.id).toBe("R");
    expect(pickLiveSession([regular], at("21:30"))?.id).toBe("R");
    expect(pickCompletableSession([regular], at("22:00"))).toBeNull();
  });

  it("완료한 정기 세션은 완료 시각부터 진행 중·기록 세션이 아니다", () => {
    const completed = { ...regular, completedAt: at("21:10").toISOString() };

    expect(pickCompletableSession([completed], at("21:20"))).toBeNull();
    expect(pickLiveSession([completed], at("21:20"))).toBeNull();
    expect(pickRecordingSession([completed], at("21:20"))).toBeNull();
  });

  it("정기 세션 완료 가능 시각(20:50)을 다음 경계로 쓴다", () => {
    expect(getNextLiveSessionBoundary([regular], at("20:00"))).toEqual(
      at("20:50"),
    );
  });
});

describe("회원·대회 세션 완료", () => {
  const custom = makeSession({
    id: "C",
    kind: "custom",
    date: at("00:00").toISOString(),
    startTime: "11:30",
    endTime: "14:00",
    completedAt: null,
  });

  it("종료 10분 전부터 자동 완료(종료 1시간 뒤) 전까지 완료할 수 있고, 그동안 LIVE는 이어진다", () => {
    expect(pickCompletableSession([custom], at("13:49"))).toBeNull();
    expect(pickCompletableSession([custom], at("13:50"))?.id).toBe("C");
    expect(
      pickCompletableSession([{ ...custom, kind: "tournament" }], at("14:30"))
        ?.id,
    ).toBe("C");
    expect(pickLiveSession([custom], at("14:30"))?.id).toBe("C");
    expect(pickCompletableSession([custom], at("15:00"))).toBeNull();
  });

  it("시각 없는 세션은 완료할 수 없다", () => {
    expect(
      pickCompletableSession(
        [{ ...custom, startTime: null, endTime: null }],
        at("23:55"),
      ),
    ).toBeNull();
  });

  it("완료한 세션은 완료 시각부터 진행 중·기록 세션이 아니다", () => {
    const completed = { ...custom, completedAt: at("13:52").toISOString() };

    expect(pickCompletableSession([completed], at("13:53"))).toBeNull();
    expect(pickLiveSession([completed], at("13:53"))).toBeNull();
    expect(pickRecordingSession([completed], at("13:53"))).toBeNull();
  });

  it("완료 가능 시각(종료 10분 전)을 다음 경계로 쓴다", () => {
    expect(getNextLiveSessionBoundary([custom], at("13:00"))).toEqual(
      at("13:50"),
    );
  });
});
