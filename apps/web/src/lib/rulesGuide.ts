import { useSyncExternalStore } from "react";
import { RULES_GUIDE_CARD_COUNT } from "@pkpkdupr/shared/rulesGuide";

/**
 * 회원별 본 안내 카드 번호(0부터) 배열(JSON) 키의 앞부분. 실제 키는 뒤에 `:<회원 id>`를 붙인다(rulesGuideSeenStorageKey).
 * 회원 id가 붙지 않은 이 키 자체는 기기 단위로 남기던 옛 기록이며, 처음 기록을 읽는 회원에게 옮기고 지운다.
 * 업적 모범생을 넣으며 키를 바꿔 그 전 기록(LEGACY_STORAGE_KEYS)은 읽지 않고 모두 처음부터 센다
 */
export const RULES_GUIDE_SEEN_STORAGE_KEY = "pkpkdupr:rules-guide-seen-v2";
/** 회원별 홈 규칙 안내 카드를 X로 닫았으면 "1"인 키의 앞부분. 쓰임은 RULES_GUIDE_SEEN_STORAGE_KEY와 같다 */
export const RULES_GUIDE_CLOSED_STORAGE_KEY = "pkpkdupr:rules-guide-closed-v2";
/** 더는 읽지 않는 키. 처음 읽을 때 지운다 */
const LEGACY_STORAGE_KEYS = [
  "pkpkdupr:rules-guide-seen",
  "pkpkdupr:rules-guide-closed",
  "pkpkdupr:rules-guide-dismissed",
];

export const rulesGuideSeenStorageKey = (playerId: string) =>
  `${RULES_GUIDE_SEEN_STORAGE_KEY}:${playerId}`;
export const rulesGuideClosedStorageKey = (playerId: string) =>
  `${RULES_GUIDE_CLOSED_STORAGE_KEY}:${playerId}`;

/** 안내 카드 장 수. 안내 화면 모듈(RULES_GUIDE_CARDS)을 홈에 끌어오지 않으려고 shared 값을 쓴다 */
export { RULES_GUIDE_CARD_COUNT };

interface RulesGuideProgress {
  closed: boolean;
  seen: ReadonlySet<number>;
}

const NO_PROGRESS: RulesGuideProgress = { closed: false, seen: new Set() };

const listeners = new Set<() => void>();
/** 지금 회원. 셸이 setRulesGuidePlayerId로 알려 주며, 정해지기 전(null)에는 아무 기록도 보이지 않는다 */
let currentPlayerId: string | null = null;
// 저장소에 쓰지 못하는 환경(사생활 보호 모드 등)에서도 이 실행 동안은 회원별 본 장·닫음을 기억한다
const progressByPlayer = new Map<string, RulesGuideProgress>();
let hasCleanedUp = false;

const isCardIndex = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value < RULES_GUIDE_CARD_COUNT;

const readSeen = (playerId: string): Set<number> => {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(rulesGuideSeenStorageKey(playerId)) ?? "[]",
    );
    return new Set(Array.isArray(parsed) ? parsed.filter(isCardIndex) : []);
  } catch {
    return new Set();
  }
};

const readClosed = (playerId: string): boolean => {
  try {
    return localStorage.getItem(rulesGuideClosedStorageKey(playerId)) === "1";
  } catch {
    return false;
  }
};

const removeLegacyKeys = () => {
  try {
    for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key);
  } catch {
    // 지우지 못해도 읽지 않으므로 그대로 둔다
  }
};

/**
 * 기기 단위로 남기던 기록을 처음 기록을 읽는 회원에게 옮기고 기기 키는 지운다.
 * 대부분 기기가 한 사람 것이라 그 회원의 진행을 잃지 않게 하려는 것이다. 회원 기록이 이미 있으면 그것을 둔다
 */
const moveDeviceRecord = (playerId: string) => {
  const moves = [
    [RULES_GUIDE_SEEN_STORAGE_KEY, rulesGuideSeenStorageKey(playerId)],
    [RULES_GUIDE_CLOSED_STORAGE_KEY, rulesGuideClosedStorageKey(playerId)],
  ] as const;
  try {
    for (const [deviceKey, playerKey] of moves) {
      const value = localStorage.getItem(deviceKey);
      if (value === null) continue;
      if (localStorage.getItem(playerKey) === null) {
        localStorage.setItem(playerKey, value);
      }
      localStorage.removeItem(deviceKey);
    }
  } catch {
    // 옮기지 못하면 기기 기록을 그대로 두고 다음 실행에 다시 옮긴다
  }
};

/** 지금 회원의 기록. 회원이 정해지기 전이면 null */
const getProgress = (): RulesGuideProgress | null => {
  if (!currentPlayerId) return null;
  let progress = progressByPlayer.get(currentPlayerId);
  if (!progress) {
    if (!hasCleanedUp) {
      hasCleanedUp = true;
      removeLegacyKeys();
      moveDeviceRecord(currentPlayerId);
    }
    progress = {
      closed: readClosed(currentPlayerId),
      seen: readSeen(currentPlayerId),
    };
    progressByPlayer.set(currentPlayerId, progress);
  }
  return progress;
};

const notify = () => {
  for (const listener of listeners) listener();
};

const update = (
  playerId: string,
  next: RulesGuideProgress,
  key: string,
  value: string,
) => {
  progressByPlayer.set(playerId, next);
  try {
    localStorage.setItem(key, value);
  } catch {
    // 메모리 값으로 이 실행 동안만 기억한다
  }
  notify();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * 지금 로그인한 회원을 알린다. 셸(BottomNav)이 회원이 정해지면 그 id로, 로그아웃·언마운트 때 null로 부른다.
 * 바뀌면 그 회원의 기록으로 다시 그린다
 */
export const setRulesGuidePlayerId = (playerId: string | null): void => {
  if (playerId === currentPlayerId) return;
  currentPlayerId = playerId;
  notify();
};

export const getRulesGuidePlayerId = (): string | null => currentPlayerId;

/** 지금 회원이 본 안내 카드 장 수 */
export const getRulesGuideSeenCount = (): number =>
  (getProgress() ?? NO_PROGRESS).seen.size;

/** 지금 회원이 모든 장을 봤는지(업적 모범생 조건) */
export const isRulesGuideRead = (): boolean =>
  getRulesGuideSeenCount() >= RULES_GUIDE_CARD_COUNT;

/** 홈 규칙 안내 카드를 숨길지. 회원이 정해지기 전이거나, 지금 회원이 X로 닫았거나 모든 장을 봤으면 숨긴다 */
export const isRulesGuideCardHidden = (): boolean => {
  const progress = getProgress();
  return !progress || progress.closed || isRulesGuideRead();
};

/** 안내 화면에서 index(0부터)번째 카드가 지금 카드가 되면 부른다. 회원이 정해지기 전이면 남기지 않는다 */
export const markRulesGuideCardSeen = (index: number): void => {
  const current = getProgress();
  if (!currentPlayerId || !current) return;
  if (!isCardIndex(index) || current.seen.has(index)) return;
  const seen = new Set(current.seen).add(index);
  update(
    currentPlayerId,
    { ...current, seen },
    rulesGuideSeenStorageKey(currentPlayerId),
    JSON.stringify([...seen].sort((a, b) => a - b)),
  );
};

/** 홈 카드의 X. 그 회원에게는 홈 카드가 다시 나오지 않는다 */
export const closeRulesGuideCard = (): void => {
  const current = getProgress();
  if (!currentPlayerId || !current || current.closed) return;
  update(
    currentPlayerId,
    { ...current, closed: true },
    rulesGuideClosedStorageKey(currentPlayerId),
    "1",
  );
};

/** 홈 규칙 안내 카드를 숨길지. 안내 화면에서 카드를 넘기거나 X를 누르면 바로 바뀐다 */
export const useIsRulesGuideCardHidden = (): boolean =>
  useSyncExternalStore(subscribe, isRulesGuideCardHidden, () => true);

/** 지금 회원이 본 안내 카드 장 수(홈 카드의 "15장 중 n장 읽음") */
export const useRulesGuideSeenCount = (): number =>
  useSyncExternalStore(subscribe, getRulesGuideSeenCount, () => 0);
