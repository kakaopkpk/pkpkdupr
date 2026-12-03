import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decideNullSessionAction, shouldCheckSessionError } from "./authRestore";

describe("shouldCheckSessionError", () => {
  it("앱을 켤 때(INITIAL_SESSION)만 getSession 오류를 확인한다", () => {
    expect(shouldCheckSessionError("INITIAL_SESSION")).toBe(true);
  });

  it("SIGNED_OUT은 확인 없이 로그인 화면이다", () => {
    expect(shouldCheckSessionError("SIGNED_OUT")).toBe(false);
    expect(shouldCheckSessionError("TOKEN_REFRESHED")).toBe(false);
  });
});

describe("decideNullSessionAction", () => {
  it("토큰 갱신이 네트워크 오류로 실패했으면 로딩을 유지하고 다시 시도한다", () => {
    expect(
      decideNullSessionAction(new AuthRetryableFetchError("Failed to fetch", 0)),
    ).toBe("retryRestore");
  });

  it("저장된 세션이 없는 첫 방문(오류 없음)은 로그인 화면이다", () => {
    expect(decideNullSessionAction(null)).toBe("signOut");
    expect(decideNullSessionAction(undefined)).toBe("signOut");
  });

  it("재시도할 수 없는 오류는 로그인 화면이다", () => {
    expect(
      decideNullSessionAction(
        new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"),
      ),
    ).toBe("signOut");
    expect(decideNullSessionAction(new AuthSessionMissingError())).toBe(
      "signOut",
    );
  });

  it("이름만 같은 일반 오류는 Supabase Auth 오류가 아니라 로그인 화면이다", () => {
    const error = new Error("Failed to fetch");
    error.name = "AuthRetryableFetchError";
    expect(decideNullSessionAction(error)).toBe("signOut");
    expect(decideNullSessionAction(new TypeError("Failed to fetch"))).toBe(
      "signOut",
    );
  });
});
