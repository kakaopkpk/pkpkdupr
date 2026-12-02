import type express from "express";
import {
  GUEST_FORBIDDEN_MESSAGE,
  type AuthErrorCode,
  type AuthErrorResponse,
} from "@pkpkdupr/shared/auth";
import {
  AccountRequestError,
  AuthError,
  type AuthenticatedSession,
} from "../services/AuthService";
import { authService } from "../appContext";

const authErrorStatus: Record<AuthErrorCode, number> = {
  SESSION_INVALID: 401,
  SESSION_UNAVAILABLE: 503,
  ACCOUNT_NOT_LINKED: 403,
  FORBIDDEN: 403,
};

export const sendAuthError = (
  res: express.Response,
  code: AuthErrorCode,
  error: string,
) => {
  const body: AuthErrorResponse = { error, code };
  res.status(authErrorStatus[code]).json(body);
};

/** AuthError는 code대로, 그 밖의 오류(Auth 서버·DB 장애)는 세션을 확인하지 못한 것으로 응답한다. */
export const handleAuthFailure = (res: express.Response, error: unknown) => {
  if (error instanceof AuthError) {
    return sendAuthError(res, error.code, error.message);
  }
  console.error("[AUTH] Failed to verify session", error);
  sendAuthError(
    res,
    "SESSION_UNAVAILABLE",
    "세션을 일시적으로 확인하지 못했습니다.",
  );
};

const BEARER_PREFIX = "Bearer ";

const getBearerToken = (req: express.Request, res: express.Response) => {
  const header = req.headers.authorization;
  const token = header?.startsWith(BEARER_PREFIX)
    ? header.slice(BEARER_PREFIX.length).trim()
    : "";
  if (!token) {
    sendAuthError(res, "SESSION_INVALID", "로그인이 필요합니다.");
    return null;
  }
  return token;
};

/**
 * 요청자 세션을 확인한다. requireAdmin과 라우트가 같은 요청에서 다시 부르면
 * Auth 서버를 한 번만 호출하도록 res.locals에 담아 둔다.
 */
export const getAuthSession = async (
  req: express.Request,
  res: express.Response,
): Promise<AuthenticatedSession | null> => {
  const cached = res.locals.authSession as AuthenticatedSession | undefined;
  if (cached) {
    return cached;
  }

  const token = getBearerToken(req, res);
  if (!token) {
    return null;
  }

  try {
    const session = await authService.authenticateAccessToken(token);
    res.locals.authSession = session;
    return session;
  } catch (err) {
    handleAuthFailure(res, err);
    return null;
  }
};

export const getAuthPayload = async (req: express.Request, res: express.Response) => {
  const session = await getAuthSession(req, res);
  return session?.payload ?? null;
};

/**
 * 게스트가 할 수 없는 쓰기(경기 기록·시작·수정·삭제, 세션 만들기·완료, 게스트 추가)용 인증. 게스트 세션이면 403이다.
 * 게스트는 보기와 본인 세션 참석·빠지기, 칭찬, 내 프로필 수정만 한다.
 */
export const getMemberAuthPayload = async (
  req: express.Request,
  res: express.Response,
) => {
  const session = await getAuthSession(req, res);
  if (!session) {
    return null;
  }
  if (session.player.isGuest) {
    sendAuthError(res, "FORBIDDEN", GUEST_FORBIDDEN_MESSAGE);
    return null;
  }
  return session.payload;
};

export const requireAdmin = async (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) => {
  const session = await getAuthSession(req, res);
  if (!session) {
    return;
  }
  if (!session.payload.isAdmin) {
    return sendAuthError(res, "FORBIDDEN", "관리자 권한이 필요합니다.");
  }
  next();
};

/** 계정 관리 요청 오류는 지정한 상태로, 그 밖의 오류는 500으로 `{error}`를 응답한다. */
export const sendAccountRequestFailure = (res: express.Response, error: unknown) => {
  const status = error instanceof AccountRequestError ? error.status : 500;
  res.status(status).json({ error: (error as Error).message });
};
