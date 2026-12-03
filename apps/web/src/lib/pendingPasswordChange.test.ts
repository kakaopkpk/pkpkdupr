import { afterEach, describe, expect, it, vi } from "vitest";

const createStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    values,
  };
};

// 메모리 값도 모듈에 기억하므로 테스트마다 새로 불러온다
const loadModule = async () => {
  vi.resetModules();
  return import("./pendingPasswordChange");
};

describe("강제 비밀번호 변경 대기 표시", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("남긴 사용자에게만 적용되고 새로 불러와도(새로고침) 남아 있다", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const first = await loadModule();
    first.markPasswordChangePending("user-a");

    const reloaded = await loadModule();
    expect(reloaded.isPasswordChangePending("user-a")).toBe(true);
    expect(reloaded.isPasswordChangePending("user-b")).toBe(false);
    expect(reloaded.isPasswordChangePending(null)).toBe(false);
  });

  it("그 사용자의 완료 때 지우고, 다른 사용자의 완료로는 지우지 않는다", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const {
      PENDING_PASSWORD_CHANGE_STORAGE_KEY,
      clearPasswordChangePending,
      isPasswordChangePending,
      markPasswordChangePending,
    } = await loadModule();
    markPasswordChangePending("user-a");

    clearPasswordChangePending("user-b");
    expect(isPasswordChangePending("user-a")).toBe(true);

    clearPasswordChangePending("user-a");
    expect(isPasswordChangePending("user-a")).toBe(false);
    expect(storage.values.has(PENDING_PASSWORD_CHANGE_STORAGE_KEY)).toBe(false);
  });

  it("저장소를 쓸 수 없어도 이 실행 동안은 기억한다", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    const {
      clearPasswordChangePending,
      isPasswordChangePending,
      markPasswordChangePending,
    } = await loadModule();

    expect(() => markPasswordChangePending("user-a")).not.toThrow();
    expect(isPasswordChangePending("user-a")).toBe(true);
    expect(() => clearPasswordChangePending("user-a")).not.toThrow();
    expect(isPasswordChangePending("user-a")).toBe(false);
  });
});
