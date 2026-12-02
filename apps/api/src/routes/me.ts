import express from "express";
import {
  ACHIEVEMENTS,
  findUnseenAchievements,
  getAchievementDefinition,
  sumEarnedAchievementPoints,
  type AchievementSource,
  type AchievementSourceKind,
  type SeenAchievementRef,
  type UnseenAchievementsResponse,
} from "@pkpkdupr/shared/achievements";
import {
  PLAYER_AFFILIATION_MAX_COUNT,
  PLAYER_AFFILIATION_NAME_MAX_LENGTH,
  PLAYER_STATUS_MESSAGE_MAX_LENGTH,
} from "@pkpkdupr/shared/player";
import type {
  Player,
  PlayerAffiliation,
} from "@pkpkdupr/shared/player";
import { type MeResponse } from "@pkpkdupr/shared/auth";
import { isEntityId } from "@pkpkdupr/shared/entityId";
import { db } from "../db";
import { type AuthenticatedSession } from "../services/AuthService";
import {
  canEarnAchievements,
  findEndedSessions,
  findPlayerEarnedAchievements,
  toContextAchievementMatches,
} from "../services/RankingService";
import {
  AvatarValidationError,
  buildAvatarObjectPath,
  buildAvatarPublicUrl,
  deleteAvatarObject,
  deleteAvatarObjectQuietly,
  getOwnedAvatarObjectPath,
  parseAvatarDataUrl,
  uploadAvatarObject,
} from "../services/AvatarStorage";
import { getRuntimeWaitUntil } from "../runtime";
import { authService } from "../appContext";
import {
  getAuthPayload,
  getAuthSession,
  sendAccountRequestFailure,
} from "../http/auth";
import { hasOwnProperty } from "../http/matchTeams";
import {
  loadRankingSource,
  sendRankingFailure,
} from "../http/rankingRequests";

export const meRouter: express.Router = express.Router();

const toMeResponse = (session: AuthenticatedSession): MeResponse => ({
  ...session.player,
  isAdmin: session.payload.isAdmin,
  isFirstLogin: session.isFirstLogin,
});

meRouter.get("/api/me", async (req, res) => {
  const session = await getAuthSession(req, res);
  if (!session) {
    return;
  }
  // 앱 진입 기록은 응답을 기다리게 하지 않는다. 실패는 recordAppEntry가 로그로 남긴다.
  const recording = authService.recordAppEntry(session.payload.playerId);
  getRuntimeWaitUntil()?.(recording);
  res.json(toMeResponse(session));
});

meRouter.post("/api/me/password-changed", async (req, res) => {
  const session = await getAuthSession(req, res);
  if (!session) {
    return;
  }

  try {
    res.json(toMeResponse(await authService.markPasswordChanged(session)));
  } catch (error) {
    sendAccountRequestFailure(res, error);
  }
});

const normalizeProfileAffiliations = (value: unknown): PlayerAffiliation[] => {
  if (!Array.isArray(value)) {
    throw new Error("소속은 목록 형식이어야 합니다.");
  }
  if (value.length > PLAYER_AFFILIATION_MAX_COUNT) {
    throw new Error(`소속은 최대 ${PLAYER_AFFILIATION_MAX_COUNT}개까지 등록할 수 있습니다.`);
  }

  const names = new Set<string>();
  const affiliations = value.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("소속 정보가 올바르지 않습니다.");
    }
    const { name, isPrimary } = item as Record<string, unknown>;
    const normalizedName = typeof name === "string" ? name.trim() : "";
    if (!normalizedName) {
      throw new Error("소속명을 입력해 주세요.");
    }
    if (Array.from(normalizedName).length > PLAYER_AFFILIATION_NAME_MAX_LENGTH) {
      throw new Error(
        `소속명은 ${PLAYER_AFFILIATION_NAME_MAX_LENGTH}자 이하여야 합니다.`,
      );
    }
    const duplicateKey = normalizedName.replace(/\s+/g, " ").toLocaleLowerCase();
    if (names.has(duplicateKey)) {
      throw new Error("같은 소속을 중복 등록할 수 없습니다.");
    }
    names.add(duplicateKey);
    if (typeof isPrimary !== "boolean") {
      throw new Error("대표 소속 정보를 확인해 주세요.");
    }
    return { name: normalizedName, isPrimary };
  });

  const primaryCount = affiliations.filter((item) => item.isPrimary).length;
  if (affiliations.length > 0 && primaryCount !== 1) {
    throw new Error("대표 소속을 하나 지정해 주세요.");
  }
  return affiliations;
};

const normalizeStatusMessage = (value: unknown): string | null => {
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new Error("상태메시지는 문자열이어야 합니다.");
  }
  const message = value.trim();
  if (Array.from(message).length > PLAYER_STATUS_MESSAGE_MAX_LENGTH) {
    throw new Error(
      `상태메시지는 ${PLAYER_STATUS_MESSAGE_MAX_LENGTH}자 이하여야 합니다.`,
    );
  }
  return message || null;
};

const normalizeStatusMessageBackgroundColor = (value: unknown): string | null => {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error("상태메시지 배경색 형식이 올바르지 않습니다.");
  }
  return value.toUpperCase();
};

meRouter.patch("/api/me/profile", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const input = req.body as Record<string, unknown>;
    const update: {
      affiliations?: PlayerAffiliation[];
      statusMessage?: string | null;
      statusMessageBackgroundColor?: string | null;
    } = {};
    // 아바타는 서버가 Storage에 올린 URL만 저장하므로 /api/me/avatar로만 바꿀 수 있다.
    if (hasOwnProperty(input, "avatarUrl")) {
      return res.status(400).json({
        error: "프로필 이미지는 /api/me/avatar로만 변경할 수 있습니다.",
      });
    }
    if (hasOwnProperty(input, "affiliations")) {
      update.affiliations = normalizeProfileAffiliations(input.affiliations);
    }
    if (hasOwnProperty(input, "statusMessage")) {
      update.statusMessage = normalizeStatusMessage(input.statusMessage);
      if (!update.statusMessage && !hasOwnProperty(input, "statusMessageBackgroundColor")) {
        update.statusMessageBackgroundColor = null;
      }
    }
    if (hasOwnProperty(input, "statusMessageBackgroundColor")) {
      update.statusMessageBackgroundColor = normalizeStatusMessageBackgroundColor(
        input.statusMessageBackgroundColor,
      );
    }

    const player = await authService.updatePlayerProfile(decoded.playerId, update);
    res.json(player);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

meRouter.post("/api/me/avatar", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const previousPlayer = await authService.getPlayerById(decoded.playerId);
    if (!previousPlayer) {
      return res.status(404).json({ error: "사용자를 찾을 수 없습니다." });
    }

    const { imageDataUrl } = req.body as { imageDataUrl?: unknown };
    const avatar = parseAvatarDataUrl(imageDataUrl);
    const objectPath = buildAvatarObjectPath(decoded.playerId, avatar.ext);
    const avatarUrl = buildAvatarPublicUrl(objectPath);

    await uploadAvatarObject(objectPath, avatar);

    let player: Player;
    try {
      player = await authService.updatePlayerProfile(decoded.playerId, {
        avatarUrl,
      });
    } catch (err) {
      await deleteAvatarObjectQuietly(objectPath);
      throw err;
    }

    await deleteAvatarObjectQuietly(
      getOwnedAvatarObjectPath(decoded.playerId, previousPlayer.avatarUrl),
    );

    res.json(player);
  } catch (err) {
    if (err instanceof AvatarValidationError) {
      return res.status(400).json({ error: err.message });
    }
    // Storage 응답 본문·서버 설정·DB 오류는 내부 정보이므로 로그로만 남긴다.
    console.error("[Avatar] 업로드 실패", err);
    res.status(500).json({ error: "프로필 이미지를 저장하지 못했습니다." });
  }
});

meRouter.delete("/api/me/avatar", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const previousPlayer = await authService.getPlayerById(decoded.playerId);
    if (!previousPlayer) {
      return res.status(404).json({ error: "사용자를 찾을 수 없습니다." });
    }

    const previousObjectPath = getOwnedAvatarObjectPath(
      decoded.playerId,
      previousPlayer.avatarUrl,
    );
    // 객체를 먼저 지워 실패 시 avatar_url이 남아 다시 시도할 수 있게 한다.
    if (previousObjectPath) {
      await deleteAvatarObject(previousObjectPath);
    }

    const player = await authService.updatePlayerProfile(decoded.playerId, {
      avatarUrl: null,
    });

    res.json(player);
  } catch (err) {
    console.error("[Avatar] 삭제 실패", err);
    res.status(500).json({ error: "프로필 이미지를 삭제하지 못했습니다." });
  }
});

// player_seen_achievements.earned_match_id 길이. 경기 id는 이관 데이터에 형식이 다른 id가 있어 길이만 본다
const MAX_ID_LENGTH = 255;

const isSourceMatchId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** 확인 요청의 받은 출처. 형식이 틀리거나 업적의 출처 종류와 다르면 null */
const parseSeenAchievementSource = (
  value: unknown,
  sourceKind: AchievementSourceKind,
): AchievementSource | null => {
  const source = (value ?? {}) as Record<string, unknown>;
  if (source.kind !== sourceKind) return null;
  switch (sourceKind) {
    case "match":
      return isSourceMatchId(source.matchId)
        ? { kind: "match", matchId: source.matchId }
        : null;
    case "session":
      return isEntityId(source.sessionId, "session")
        ? { kind: "session", sessionId: source.sessionId }
        : null;
    case "none":
      return { kind: "none" };
  }
};

/** POST /api/me/achievements/seen 본문. 형식이 틀리거나 모르는 업적이면 null */
const parseSeenAchievements = (body: unknown): SeenAchievementRef[] | null => {
  const items = (body as { achievements?: unknown } | null)?.achievements;
  if (!Array.isArray(items) || items.length > ACHIEVEMENTS.length) return null;
  const parsed: SeenAchievementRef[] = [];
  for (const item of items) {
    const { achievementId, earnedSource } = (item ?? {}) as Record<
      string,
      unknown
    >;
    const definition =
      typeof achievementId === "string"
        ? getAchievementDefinition(achievementId)
        : null;
    if (!definition) return null;
    const source = parseSeenAchievementSource(
      earnedSource,
      definition.sourceKind,
    );
    if (!source) return null;
    parsed.push({ achievementId: definition.id, earnedSource: source });
  }
  return parsed;
};

meRouter.get("/api/me/achievements/unseen", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const [{ context, sessions }, seen] = await Promise.all([
      loadRankingSource(),
      db.playerSeenAchievements.findByPlayerId(decoded.playerId),
    ]);
    // 게스트 본인은 업적을 받지 않는다
    const earned = canEarnAchievements(context, decoded.playerId)
      ? findPlayerEarnedAchievements(
          toContextAchievementMatches(context),
          findEndedSessions(context, sessions, new Date()),
          decoded.playerId,
        )
      : [];
    const response: UnseenAchievementsResponse = {
      achievements: findUnseenAchievements(earned, seen),
      points: sumEarnedAchievementPoints(earned),
    };
    res.json(response);
  } catch (err) {
    sendRankingFailure(res, err);
  }
});

/** 규칙 안내를 끝까지 읽음(모범생). 처음 시각만 남기므로 여러 번 불러도 같다 */
meRouter.post("/api/me/rules-guide/complete", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    await db.players.markRulesGuideCompleted(decoded.playerId, new Date());
    res.status(204).end();
  } catch (err) {
    console.error("[RULES_GUIDE] 완독 저장 실패", err);
    res.status(500).json({ error: "규칙 안내 완독을 저장하지 못했습니다." });
  }
});

meRouter.post("/api/me/achievements/seen", async (req, res) => {
  try {
    const decoded = await getAuthPayload(req, res);
    if (!decoded) {
      return;
    }

    const items = parseSeenAchievements(req.body);
    if (!items) {
      res.status(400).json({ error: "확인할 업적 형식이 올바르지 않습니다." });
      return;
    }
    await db.playerSeenAchievements.markSeen(
      decoded.playerId,
      items,
      new Date(),
    );
    res.status(204).end();
  } catch (err) {
    // DB 오류 문구에는 제약·컬럼 이름이 들어가므로 서버에만 남긴다
    console.error("[ACHIEVEMENT] 업적 확인 저장 실패", err);
    res.status(500).json({ error: "업적 확인을 저장하지 못했습니다." });
  }
});
