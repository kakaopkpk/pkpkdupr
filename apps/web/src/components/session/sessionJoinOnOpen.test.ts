import { describe, expect, it } from "vitest";
import {
  getJoinOnOpenErrorMessage,
  SESSION_JOIN_FULL_MESSAGE,
} from "./sessionJoinOnOpen";

/** lib/rankings의 RequestError와 같은 모양(그 모듈은 Supabase 클라이언트를 불러와 테스트에서 쓰지 않는다) */
const requestError = (message: string, status: number) =>
  Object.assign(new Error(message), { status });

describe("getJoinOnOpenErrorMessage", () => {
  it("정원 마감(409)은 정원이 찼어요다", () => {
    expect(getJoinOnOpenErrorMessage(requestError("정원이 찼어요.", 409))).toBe(
      SESSION_JOIN_FULL_MESSAGE,
    );
  });

  it("지난 세션(403)은 알리지 않는다", () => {
    expect(getJoinOnOpenErrorMessage(requestError("지난 세션", 403))).toBeNull();
  });

  it("그 밖의 오류는 서버 문구, 없으면 기본 문구다", () => {
    expect(getJoinOnOpenErrorMessage(requestError("서버 오류", 500))).toBe("서버 오류");
    expect(getJoinOnOpenErrorMessage(null)).toBe("참여하지 못했어요.");
  });
});
