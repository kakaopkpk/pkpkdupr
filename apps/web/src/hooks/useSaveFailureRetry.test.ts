import { describe, expect, it, vi } from "vitest";
import type { SaveFailureNoticeOptions } from "@/context/SystemNoticeContext";

// 훅이 읽는 알림 컨텍스트(토스트 UI)는 순수 함수 테스트에 필요 없다
vi.mock("@/context/SystemNoticeContext", () => ({ useSystemNotice: vi.fn() }));

import {
  createSaveFailureRetry,
  type SaveFailureNoticeSlot,
} from "./useSaveFailureRetry";

/** 알림 쪽 흉내: 마지막으로 띄운 알림과 닫힌 알림을 기록한다 */
const createNotice = () => {
  const shown: SaveFailureNoticeOptions[] = [];
  const dismissed: SaveFailureNoticeOptions[] = [];
  const showSaveFailure = vi.fn((options: SaveFailureNoticeOptions) => {
    shown.push(options);
    return () => {
      dismissed.push(options);
    };
  });
  return { shown, dismissed, showSaveFailure };
};

const networkError = () => new TypeError("Failed to fetch");

describe("createSaveFailureRetry", () => {
  it("성공하면 결과를 돌려주고 알림을 띄우지 않는다", async () => {
    const notice = createNotice();
    const retry = createSaveFailureRetry(notice.showSaveFailure, async (n: number) => n * 2);

    await expect(retry.run(2)).resolves.toEqual({ saved: true, result: 4 });
    expect(notice.showSaveFailure).not.toHaveBeenCalled();
  });

  it("네트워크 오류면 알림을 띄우고 saved false, 그 밖의 오류는 던진다", async () => {
    const notice = createNotice();
    const save = vi.fn<(value: string) => Promise<void>>().mockRejectedValueOnce(networkError());
    const retry = createSaveFailureRetry(notice.showSaveFailure, save);

    await expect(retry.run("a")).resolves.toEqual({ saved: false });
    expect(notice.shown).toHaveLength(1);

    const serverError = new Error("409");
    save.mockRejectedValueOnce(serverError);
    await expect(retry.run("b")).rejects.toBe(serverError);
    expect(notice.shown).toHaveLength(1);
  });

  it("다시 시도는 실패 당시가 아니라 가장 최근 저장 함수를 부른다", async () => {
    const notice = createNotice();
    const failing = vi.fn().mockRejectedValue(networkError());
    const retry = createSaveFailureRetry<[], void>(notice.showSaveFailure, failing);
    await retry.run();

    // 실패 뒤 점수를 고쳐 다시 렌더되면 저장 함수가 바뀐다
    const latest = vi.fn().mockResolvedValue(undefined);
    retry.setSave(latest);
    await notice.shown[0]!.onRetry();

    expect(failing).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(notice.dismissed).toEqual([notice.shown[0]]);
  });

  it("다시 시도는 가장 최근 run 인자로 저장한다", async () => {
    const notice = createNotice();
    const save = vi
      .fn<(input: string) => Promise<void>>()
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockResolvedValue(undefined);
    const retry = createSaveFailureRetry(notice.showSaveFailure, save);

    await retry.run("old");
    await retry.run("new");
    await notice.shown[0]!.onRetry();

    expect(save).toHaveBeenLastCalledWith("new");
  });

  it("실패 토스트가 떠 있는 동안 다른 경로로 저장이 성공하면 그 토스트를 닫는다", async () => {
    const notice = createNotice();
    const save = vi
      .fn<(input: string) => Promise<void>>()
      .mockRejectedValueOnce(networkError())
      .mockResolvedValue(undefined);
    const retry = createSaveFailureRetry(notice.showSaveFailure, save);

    await retry.run("old");
    expect(notice.dismissed).toEqual([]);
    await retry.run("new");

    expect(notice.dismissed).toEqual([notice.shown[0]]);
  });

  it("다시 시도가 다시 실패하면 토스트를 닫지 않고 오류를 던진다", async () => {
    const notice = createNotice();
    const save = vi.fn().mockRejectedValue(networkError());
    const retry = createSaveFailureRetry<[], void>(notice.showSaveFailure, save);

    await retry.run();
    await expect(notice.shown[0]!.onRetry()).rejects.toBeInstanceOf(TypeError);

    expect(notice.dismissed).toEqual([]);
  });

  it("같은 자리를 쓰는 다른 묶음의 저장이 성공해도 남은 실패 토스트를 닫는다", async () => {
    const notice = createNotice();
    const slot: SaveFailureNoticeSlot = { dismiss: null };
    const home = createSaveFailureRetry(
      notice.showSaveFailure,
      vi.fn().mockRejectedValue(networkError()),
      slot,
    );
    const schedule = createSaveFailureRetry(
      notice.showSaveFailure,
      vi.fn().mockResolvedValue(undefined),
      slot,
    );
    const other = createSaveFailureRetry(
      notice.showSaveFailure,
      vi.fn().mockResolvedValue(undefined),
    );

    await home.run();
    await other.run();
    expect(notice.dismissed).toEqual([]);
    await schedule.run();

    expect(notice.dismissed).toEqual([notice.shown[0]]);
  });
});
