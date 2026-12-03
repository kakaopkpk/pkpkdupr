import { apiFetch } from "@/lib/api";
import { trackAchievementWrite } from "@/lib/achievements";
import { getRulesGuidePlayerId, isRulesGuideRead } from "@/lib/rulesGuide";

/** 이 실행에서 완독이 서버에 있다고 아는 회원. 다시 보내지 않는다 */
const completedPlayerIds = new Set<string>();
let pending: { playerId: string; promise: Promise<boolean> } | null = null;

const postRulesGuideComplete = async (): Promise<boolean> => {
  const res = await apiFetch("/api/me/rules-guide/complete", { method: "POST" });
  return res.ok;
};

/**
 * 지금 회원(setRulesGuidePlayerId)이 모든 장을 봤으면 서버에 완독(업적 모범생)을 남긴다. 처음 남겼으면 true다.
 * 실패는 알리지 않고 다음 앱 진입(syncRulesGuideCompletion) 때 다시 보낸다.
 * 미확인 업적 조회가 이 요청을 기다리므로, 안내 화면을 닫자마자 축하가 뜬다
 */
export const submitRulesGuideCompletion = (): Promise<boolean> => {
  const playerId = getRulesGuidePlayerId();
  if (!playerId || completedPlayerIds.has(playerId) || !isRulesGuideRead()) {
    return Promise.resolve(false);
  }
  if (pending?.playerId === playerId) return pending.promise;
  const promise = trackAchievementWrite(
    postRulesGuideComplete()
      .catch(() => false)
      .then((ok) => {
        if (ok) completedPlayerIds.add(playerId);
        if (pending?.promise === promise) pending = null;
        return ok;
      }),
  );
  pending = { playerId, promise };
  return promise;
};

/**
 * 앱 진입 때 부른다. 그 회원이 다 읽었는데 서버에 완독이 없으면(전에 보내다 실패) 다시 보낸다.
 * serverCompletedAt은 /api/me 회원의 rulesGuideCompletedAt이다.
 * 셸이 규칙 안내 모듈에 알린 회원이 playerId가 아니면 그 회원의 기록을 알 수 없으므로 보내지 않는다
 */
export const syncRulesGuideCompletion = (
  playerId: string,
  serverCompletedAt: unknown,
): Promise<boolean> => {
  // 같은 회원의 옛 회원 정보(null)로 다시 불려도 이 실행에서 보낸 기록은 지킨다
  if (serverCompletedAt) completedPlayerIds.add(playerId);
  if (getRulesGuidePlayerId() !== playerId) return Promise.resolve(false);
  return submitRulesGuideCompletion();
};
