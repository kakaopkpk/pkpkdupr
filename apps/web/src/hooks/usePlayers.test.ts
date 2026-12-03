import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({ apiFetch: vi.fn() }));
// 훅이 읽는 AuthContext가 Supabase 환경변수를 요구하므로 모듈 함수 테스트에서는 대체한다
vi.mock("@/context/AuthContext", () => ({ useAuth: vi.fn() }));

import { apiFetch } from "@/lib/api";
import {
  ensureOwner,
  fetchPlayers,
  getSnapshot,
  refreshPlayers,
} from "@/hooks/usePlayers";
import { clearUserCaches } from "@/lib/userCache";

const mockedFetch = vi.mocked(apiFetch);

const makeMember = (id: string) => ({ id, username: id });

const okResponse = (body: unknown) =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const failResponse = (status: number) =>
  ({ ok: false, status }) as unknown as Response;

let ownerSeq = 0;
let ownerId = "";

beforeEach(() => {
  mockedFetch.mockReset();
  // 모듈 상태는 계정이 바뀌면 버려지므로 테스트마다 새 계정으로 시작한다
  ownerSeq += 1;
  ownerId = `owner-${ownerSeq}`;
  ensureOwner(ownerId);
});

describe("usePlayers 상태 전이", () => {
  it("캐시가 없으면 loading·error null로 시작한다", () => {
    expect(getSnapshot()).toMatchObject({
      status: "loading",
      players: [],
      error: null,
    });
  });

  it("성공하면 ready가 되고 error는 null이다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));

    await fetchPlayers(ownerId);

    expect(getSnapshot()).toMatchObject({ status: "ready", error: null });
    expect(getSnapshot().players).toHaveLength(1);
  });

  it("목록이 빈 채 실패하면 error 상태로 실패 원인을 보관한다", async () => {
    const cause = new TypeError("Failed to fetch");
    mockedFetch.mockRejectedValueOnce(cause);

    await fetchPlayers(ownerId);

    expect(getSnapshot().status).toBe("error");
    expect(getSnapshot().error).toBe(cause);
  });

  it("서버 오류 응답도 error 상태가 된다", async () => {
    mockedFetch.mockResolvedValueOnce(failResponse(500));

    await fetchPlayers(ownerId);

    expect(getSnapshot().status).toBe("error");
    expect(getSnapshot().error).toBeInstanceOf(Error);
  });

  it("실패 상태에서 재요청을 시작하면 loading·error null이 되고, 성공하면 ready가 된다", async () => {
    mockedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await fetchPlayers(ownerId);
    expect(getSnapshot().status).toBe("error");

    let resolveRetry: (res: Response) => void = () => {};
    mockedFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveRetry = resolve;
      }),
    );
    const retry = fetchPlayers(ownerId);

    expect(getSnapshot()).toMatchObject({ status: "loading", error: null });

    resolveRetry(okResponse([makeMember("a")]));
    await retry;

    expect(getSnapshot()).toMatchObject({ status: "ready", error: null });
  });

  it("다시 시도가 또 실패하면 새 원인으로 error 상태가 된다", async () => {
    mockedFetch.mockRejectedValueOnce(new TypeError("first"));
    await fetchPlayers(ownerId);

    const second = new TypeError("second");
    mockedFetch.mockRejectedValueOnce(second);
    await fetchPlayers(ownerId);

    expect(getSnapshot().status).toBe("error");
    expect(getSnapshot().error).toBe(second);
  });

  it("진행 중 요청은 공유해 연타해도 한 번만 요청한다", async () => {
    mockedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await fetchPlayers(ownerId);

    let resolveRetry: (res: Response) => void = () => {};
    mockedFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveRetry = resolve;
      }),
    );
    const first = fetchPlayers(ownerId);
    const second = fetchPlayers(ownerId);
    const third = fetchPlayers(ownerId);

    expect(second).toBe(first);
    expect(third).toBe(first);
    // 실패 때의 1회 + 다시 시도 1회
    expect(mockedFetch).toHaveBeenCalledTimes(2);

    resolveRetry(okResponse([]));
    await first;
  });

  it("이미 보여 줄 목록이 있으면 재조회가 실패해도 목록을 두고 실패 표시를 하지 않는다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);

    mockedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await fetchPlayers(ownerId);

    expect(getSnapshot()).toMatchObject({ status: "ready", error: null });
    expect(getSnapshot().players).toHaveLength(1);
  });
});

describe("usePlayers 마운트 재조회", () => {
  it("이미 ready인 상태에서 새 소비처가 마운트되면 보이던 목록을 둔 채 다시 받고 응답으로 교체한다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);

    let resolveRefresh: (res: Response) => void = () => {};
    mockedFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    const refresh = refreshPlayers(ownerId);

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(getSnapshot()).toMatchObject({ status: "ready", error: null });
    expect(getSnapshot().players).toHaveLength(1);

    resolveRefresh(okResponse([makeMember("a"), makeMember("b")]));
    await refresh;

    expect(getSnapshot().status).toBe("ready");
    expect(getSnapshot().players).toHaveLength(2);
  });

  it("동시에 마운트해도 요청은 한 번이다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);

    mockedFetch.mockReturnValueOnce(new Promise<Response>(() => {}));
    const first = refreshPlayers(ownerId);
    const second = refreshPlayers(ownerId);
    const third = refreshPlayers(ownerId);

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });

  it("마운트 재조회가 실패해도 보이던 목록을 지우거나 오류 상태로 바꾸지 않는다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);

    mockedFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await refreshPlayers(ownerId);

    expect(getSnapshot()).toMatchObject({ status: "ready", error: null });
    expect(getSnapshot().players).toHaveLength(1);
  });
});

describe("usePlayers 로그아웃 정리", () => {
  it("clearUserCaches가 불리면 메모리 목록이 초기 상태로 돌아간다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);
    expect(getSnapshot().players).toHaveLength(1);

    clearUserCaches();

    expect(getSnapshot()).toMatchObject({
      ownerId: null,
      players: [],
      status: "loading",
      error: null,
    });
  });

  it("정리 뒤 같은 계정으로 다시 로그인하면 이전 목록 없이 시작해 새로 받을 수 있다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);
    clearUserCaches();

    // 훅은 state.ownerId가 로그인 회원과 다르면 첫 로드로 보고 받는다
    expect(getSnapshot().ownerId).not.toBe(ownerId);
    ensureOwner(ownerId);
    expect(getSnapshot()).toMatchObject({ status: "loading", players: [] });

    mockedFetch.mockResolvedValueOnce(
      okResponse([makeMember("a"), makeMember("b")]),
    );
    await fetchPlayers(ownerId);

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(getSnapshot().players).toHaveLength(2);
  });

  it("정리 때 진행 중이던 이전 요청의 응답은 버려진다", async () => {
    let resolveOld: (res: Response) => void = () => {};
    mockedFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveOld = resolve;
      }),
    );
    const old = fetchPlayers(ownerId);

    clearUserCaches();
    resolveOld(okResponse([makeMember("stale")]));
    await old;

    expect(getSnapshot()).toMatchObject({ ownerId: null, players: [] });
  });

  it("정리 뒤 같은 계정 재로그인에서 새 요청이 이전 진행 중 요청에 묶이지 않는다", async () => {
    mockedFetch.mockReturnValueOnce(new Promise<Response>(() => {}));
    void fetchPlayers(ownerId);

    clearUserCaches();
    ensureOwner(ownerId);
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("fresh")]));
    await fetchPlayers(ownerId);

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(getSnapshot().players).toHaveLength(1);
  });

  it("정리 전에 나간 요청이 같은 계정 재로그인 뒤 늦게 도착해도 새 목록을 덮어쓰지 않는다", async () => {
    let resolveOld: (res: Response) => void = () => {};
    mockedFetch.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveOld = resolve;
      }),
    );
    const old = fetchPlayers(ownerId);

    clearUserCaches();
    ensureOwner(ownerId);
    mockedFetch.mockResolvedValueOnce(
      okResponse([makeMember("fresh-a"), makeMember("fresh-b")]),
    );
    await fetchPlayers(ownerId);

    resolveOld(okResponse([makeMember("stale")]));
    await old;

    expect(getSnapshot()).toMatchObject({ ownerId, status: "ready" });
    expect(getSnapshot().players).toHaveLength(2);
  });

  it("계정 전환은 이전 계정 목록을 버린다", async () => {
    mockedFetch.mockResolvedValueOnce(okResponse([makeMember("a")]));
    await fetchPlayers(ownerId);

    ensureOwner(`${ownerId}-other`);

    expect(getSnapshot().players).toEqual([]);
  });
});
