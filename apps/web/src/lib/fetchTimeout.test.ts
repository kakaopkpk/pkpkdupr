import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isNetworkError } from "./errors";
import { fetchWithGetTimeout, RequestTimeoutError } from "./fetchTimeout";

// signal이 중단될 때까지 응답하지 않는 fetch
const hangingFetch = vi.fn(
  (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("aborted", "AbortError"));
      });
    }),
);

describe("fetchWithGetTimeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { onLine: true });
    hangingFetch.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("메서드를 생략한 GET은 시간이 지나면 네트워크 오류로 끊긴다", async () => {
    const pending = fetchWithGetTimeout("/api/me", {}, {
      timeoutMs: 15_000,
      fetchImpl: hangingFetch,
    });
    const settled = pending.catch((err: unknown) => err);

    await vi.advanceTimersByTimeAsync(14_999);
    expect(hangingFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const err = await settled;
    expect(err).toBeInstanceOf(RequestTimeoutError);
    expect(isNetworkError(err)).toBe(true);
  });

  it("소문자 get에도 타임아웃이 걸린다", async () => {
    const settled = fetchWithGetTimeout("/api/players", { method: "get" }, {
      timeoutMs: 100,
      fetchImpl: hangingFetch,
    }).catch((err: unknown) => err);

    await vi.advanceTimersByTimeAsync(100);
    expect(await settled).toBeInstanceOf(RequestTimeoutError);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "%s에는 타임아웃을 걸지 않는다",
    async (method) => {
      const init = { method, body: "{}" };
      void fetchWithGetTimeout("/api/matches", init, {
        timeoutMs: 100,
        fetchImpl: hangingFetch,
      });

      await vi.advanceTimersByTimeAsync(60_000);
      expect(hangingFetch).toHaveBeenCalledWith("/api/matches", init);
      expect(hangingFetch.mock.calls[0]?.[1]?.signal).toBeUndefined();
    },
  );

  it("시간 안에 응답하면 응답을 그대로 돌려준다", async () => {
    const response = new Response("ok");
    const fetchImpl = vi.fn(async () => response);

    await expect(
      fetchWithGetTimeout("/api/me", {}, { timeoutMs: 100, fetchImpl }),
    ).resolves.toBe(response);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("호출부 signal로 중단하면 타임아웃 오류가 아니라 원래 중단 오류다", async () => {
    const controller = new AbortController();
    const settled = fetchWithGetTimeout(
      "/api/me",
      { signal: controller.signal },
      { timeoutMs: 15_000, fetchImpl: hangingFetch },
    ).catch((err: unknown) => err);

    controller.abort();
    const err = await settled;
    expect(err).not.toBeInstanceOf(RequestTimeoutError);
    expect((err as Error).name).toBe("AbortError");
  });

  it("응답을 받은 뒤 호출부 signal로 중단하면 본문 읽기도 중단된다", async () => {
    const controller = new AbortController();
    let fetchSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        fetchSignal = init?.signal ?? undefined;
        return new Response("ok");
      },
    );

    await fetchWithGetTimeout(
      "/api/me",
      { signal: controller.signal },
      { timeoutMs: 100, fetchImpl },
    );
    expect(fetchSignal?.aborted).toBe(false);

    controller.abort();
    expect(fetchSignal?.aborted).toBe(true);
  });
});
