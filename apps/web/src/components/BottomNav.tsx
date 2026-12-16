import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { Alert, CloseButton } from "@heroui/react";
import type { MatchTopLevelType } from "@pkpkdupr/shared/match";
import {
  getSessionCompleteWindow,
  isSessionFull,
} from "@pkpkdupr/shared/session";
import {
  CompleteSessionBar,
  JoinSessionBar,
  MyMatchBar,
  NavPill,
  PlusMenu,
  getTabId,
  getTabPanelId,
  TAB_ITEMS,
} from "@/components/BottomDock";
import PwaInstallPrompt from "@/components/PwaInstallPrompt";
import UnseenAchievementCelebration from "@/components/profile/UnseenAchievementCelebration";
import PendingSessionPraisePopup from "@/components/praise/PendingSessionPraisePopup";
import {
  PUSH_SCREEN_TRANSITION_CLASS,
  PushScreenCoverDim,
  PushScreenStackProvider,
  isPushScreenShown,
  usePushScreenCoverStyle,
  usePushScreenStackState,
} from "@/components/PushScreen";
import PullToRefreshIndicator from "@/components/PullToRefreshIndicator";
import MatchDetailDrawer from "@/components/match/MatchDetailDrawer";
import AchievementDetailSheet from "@/components/profile/AchievementDetailSheet";
import MemberProfileDrawer from "@/components/profile/MemberProfileDrawer";
import PlayerAchievementsDrawer from "@/components/profile/PlayerAchievementsDrawer";
import RecordMatchSheet from "@/components/record/RecordMatchSheet";
import SessionReportDrawer from "@/components/records/SessionReportDrawer";
import { CompleteSessionConfirmDialog } from "@/components/session/CompleteSessionConfirmDialog";
import CreateSessionSheet from "@/components/session/CreateSessionSheet";
import SettingsDrawer from "@/components/settings/SettingsDrawer";
import {
  type AchievementDetailRequest,
  type AchievementsScreenRequest,
  AppNavigationProvider,
  type AppNavigationContextValue,
  type CreateSessionRequest,
  type MemberProfileOpenOptions,
  type RecordMatchSheetRequest,
} from "@/context/AppNavigationContext";
import { useAuth, useIsGuest } from "@/context/AuthContext";
import {
  DataSyncProvider,
  useInvalidateData,
} from "@/context/DataSyncContext";
import { ScreenVisibilityProvider } from "@/context/ScreenVisibilityContext";
import { useDataSyncRealtime } from "@/context/useDataSyncRealtime";
import {
  LiveSessionProvider,
  useLiveSessionState,
} from "@/context/LiveSessionContext";
import {
  TabNavigationProvider,
  type TabDepthEntry,
  type TabDepthKind,
  type TabDepthStacks,
  type TabKey,
  type PullToRefreshHandler,
  type TabResetHandler,
} from "@/context/TabNavigationContext";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { RECOMMENDED_MATCH_SHEET_DEPTH_ID } from "@/components/home/RecommendedMatchSheet";
import { usePresence } from "@/hooks/usePresence";
import { useRecommendedStartToast } from "@/hooks/useRecommendedStartToast";
import {
  PULL_TO_REFRESH_BASE_RESISTANCE,
  PULL_TO_REFRESH_MIN_RESISTANCE,
  PULL_TO_REFRESH_THRESHOLD,
} from "@/hooks/usePullToRefresh";
import {
  createPullToRefreshStore,
  type PullToRefreshStatus,
} from "@/lib/pullToRefreshStore";
import { triggerHapticFeedback } from "@/lib/haptics";
import {
  addMatchSessionParticipant,
  completeMatchSession,
  type MatchSessionDetailInfo,
} from "@/lib/matchSessions";
import { setRulesGuidePlayerId } from "@/lib/rulesGuide";
import { isOpenRulesGuideState } from "@/lib/rulesGuideLink";
import { getOpenSessionFromState } from "@/lib/sessionLink";
import { syncRulesGuideCompletion } from "@/lib/rulesGuideCompletion";
import { useDimmedThemeColor } from "@/lib/themeColor";
import Home from "@/pages/Home";
import Me from "@/pages/Me";
import Ranking from "@/pages/Ranking";
import Schedule from "@/pages/Schedule";

// 규칙 안내는 그림 움직임 CSS가 커서 처음 열 때 따로 받는다(PWA 사전 캐시에는 들어 있다)
const RulesGuideScreen = lazy(
  () => import("@/components/rules/RulesGuideScreen"),
);

const TAB_KEYS: TabKey[] = TAB_ITEMS.map((item) => item.key);
// 탭 페이지는 props가 없으므로 memo로 감싸 셸 state가 바뀔 때 숨은 탭까지 다시 렌더링되지 않게 한다.
const TAB_PAGES: Record<TabKey, React.ComponentType> = {
  home: React.memo(Home),
  schedule: React.memo(Schedule),
  ranking: React.memo(Ranking),
  me: React.memo(Me),
};

const emptyDepthStacks = (): TabDepthStacks => ({
  home: [],
  schedule: [],
  ranking: [],
  me: [],
});

const emptyDepthEntries = (): Record<TabKey, TabDepthEntry[]> => ({
  home: [],
  schedule: [],
  ranking: [],
  me: [],
});

const initiallyVisitedTabs = (): Record<TabKey, boolean> => ({
  home: true,
  schedule: false,
  ranking: false,
  me: false,
});

/** 탭 루트의 당겨서 새로고침과 터치를 막는 깊이 */
const BLOCKING_DEPTH_KINDS: TabDepthKind[] = [
  "bottom-sheet",
  "dropdown",
  "dialog",
];
const GLOBAL_MENU_DEPTH_ID = "global-menu";

/** 하단 바 높이·미니바 높이·둘 사이 간격·화면 아래(safe-area 위) 여백(px) */
const NAV_BAR_HEIGHT_PX = 66;
const DOCK_BAR_HEIGHT_PX = 60;
const DOCK_BAR_GAP_PX = 10;
const NAV_BOTTOM_GAP_PX = 8;
/** 하단 바 줄 좌우 여백(px-4). 알약·+ 버튼 사이 간격(gap-2.5)은 DOCK_BAR_GAP_PX와 같다 */
const DOCK_SIDE_PADDING_PX = 16;

const HISTORY_DEPTH_STATE_KEY = "__pkpkduprTabDepth";
const PULL_TO_REFRESH_SLOW_REQUEST_MS = 8_000;
const PULL_GESTURE_DIRECTION_THRESHOLD = 8;
const DEEP_LINK_MATCH_ID_PARAM = "matchId";

const getDeepLinkMatchId = () => {
  if (typeof window === "undefined") return null;

  const matchId = new URLSearchParams(window.location.search)
    .get(DEEP_LINK_MATCH_ID_PARAM)
    ?.trim();
  return matchId || null;
};

const getUrlWithoutDeepLinkMatchId = () => {
  const url = new URL(window.location.href);
  url.searchParams.delete(DEEP_LINK_MATCH_ID_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
};

interface TabDepthHistoryState {
  [HISTORY_DEPTH_STATE_KEY]: true;
  tabKey: TabKey;
  depthId: string;
  sequence: number;
}

const isTabDepthHistoryState = (
  state: unknown,
): state is TabDepthHistoryState => {
  if (!state || typeof state !== "object") return false;

  const maybeState = state as Partial<TabDepthHistoryState>;
  return (
    maybeState[HISTORY_DEPTH_STATE_KEY] === true &&
    typeof maybeState.depthId === "string" &&
    TAB_KEYS.includes(maybeState.tabKey as TabKey)
  );
};

type GlobalScreenRoute =
  | { kind: "match-detail"; matchId: string }
  | {
      kind: "member-profile";
      playerId: string;
      initialCategory?: MatchTopLevelType;
    }
  | {
      kind: "session-report";
      sessionId: string;
      /** 세션 링크 `?join=1`로 열었으면 true. 열면서 본인을 참여시킨다(같은 화면 판정에는 쓰지 않음) */
      join?: boolean;
    }
  | ({ kind: "achievements" } & AchievementsScreenRequest)
  | { kind: "rules-guide" };

/**
 * 화면 위에 계속 쌓을 수 있는 전역 화면(경기 상세·회원 프로필·세션 상세·업적 전체 보기·규칙 안내) 하나.
 * id는 깊이 id로도 쓰며, 닫힌 뒤(isOpen=false)에도 닫히는 움직임이 끝날 때까지 남는다.
 */
interface GlobalScreenEntry {
  id: string;
  tabKey: TabKey;
  route: GlobalScreenRoute;
  isOpen: boolean;
}

const isSameRoute = (a: GlobalScreenRoute, b: GlobalScreenRoute) => {
  switch (a.kind) {
    case "match-detail":
      return b.kind === "match-detail" && a.matchId === b.matchId;
    case "member-profile":
      return b.kind === "member-profile" && a.playerId === b.playerId;
    case "session-report":
      return b.kind === "session-report" && a.sessionId === b.sessionId;
    case "achievements":
      return (
        b.kind === "achievements" &&
        a.playerId === b.playerId &&
        a.focusAchievementId === b.focusAchievementId
      );
    case "rules-guide":
      return b.kind === "rules-guide";
  }
};

/** 전역 화면 하나의 열림 상태. tabKey는 연 탭이며 닫힌 뒤에도 닫히는 애니메이션을 위해 유지한다 */
interface GlobalLayerState<T> {
  value: T | null;
  tabKey: TabKey;
}

const closedLayer = <T,>(): GlobalLayerState<T> => ({
  value: null,
  tabKey: "home",
});

/** 하단 바 뒤 블러·흰빛 덮개 공통 자리. 바 윗변 위 3rem(index.css --pb-ramp와 같은 값)부터 화면 아래까지 */
const BOTTOM_DOCK_OVERLAY_CLASS =
  "app-keyboard-hidden pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[calc(var(--app-bottom-dock-height)+3rem)]";

/** 흰빛 두 구역의 경계. 알약 윗변과 미니바 아랫변 사이 간격 가운데다 */
const TINT_ZONE_SPLIT = `calc(var(--safe-bottom) + ${
  NAV_BOTTOM_GAP_PX + NAV_BAR_HEIGHT_PX + DOCK_BAR_GAP_PX / 2
}px)`;

/**
 * 하단 바 주변 흰빛(index.css .app-bottom-tint). 알약과 미니바·알림 바·세션 완료 바 자리를 비우고 둘레만 칠한다.
 * 구멍 위치는 하단 바 줄 배치(좌우 여백·높이·간격 상수)와 맞춘다. 위 바 구멍은 표시 조건을 따라 바로 생기고 없어지며,
 * 바 두 개가 쌓이면 사이 간격까지 한 구멍으로 비운다.
 */
const BottomDockTint = React.memo<{ dockBarCount: number }>(
  ({ dockBarCount }) => (
    <div
      aria-hidden="true"
      className={`app-bottom-tint ${BOTTOM_DOCK_OVERLAY_CLASS}`}
    >
      <div
        className="absolute inset-x-0 top-0 overflow-hidden"
        style={{ bottom: TINT_ZONE_SPLIT }}
      >
        {/* 미니바가 없을 때도 높이 0으로 남겨 그림자가 이 구역을 칠하게 한다 */}
        <span
          className="app-bottom-tint-hole absolute rounded-full"
          style={{
            left: DOCK_SIDE_PADDING_PX,
            right: DOCK_SIDE_PADDING_PX,
            bottom: DOCK_BAR_GAP_PX / 2,
            height:
              dockBarCount > 0
                ? dockBarCount * DOCK_BAR_HEIGHT_PX +
                  (dockBarCount - 1) * DOCK_BAR_GAP_PX
                : 0,
          }}
        />
      </div>
      <div
        className="absolute inset-x-0 bottom-0 overflow-hidden"
        style={{ height: TINT_ZONE_SPLIT }}
      >
        <span
          className="app-bottom-tint-hole absolute rounded-full"
          style={{
            left: DOCK_SIDE_PADDING_PX,
            right: DOCK_SIDE_PADDING_PX + NAV_BAR_HEIGHT_PX + DOCK_BAR_GAP_PX,
            bottom: `calc(var(--safe-bottom) + ${NAV_BOTTOM_GAP_PX}px)`,
            height: NAV_BAR_HEIGHT_PX,
          }}
        />
      </div>
    </div>
  ),
);

const BottomNavShell: React.FC = () => {
  const { player } = useAuth();
  const isGuest = useIsGuest();
  const invalidateData = useInvalidateData();
  const isOnline = useOnlineStatus();
  const liveSessionState = useLiveSessionState(player?.id);
  const playerId = player?.id;

  const rulesGuideCompletedAt = player?.rulesGuideCompletedAt;
  // 규칙 안내 본 장·닫음은 회원별 기록이라 지금 회원을 알린다. 아래 완독 동기화보다 먼저 실행돼야 한다
  useEffect(() => {
    setRulesGuidePlayerId(playerId ?? null);
    return () => setRulesGuidePlayerId(null);
  }, [playerId]);
  // 이 회원이 규칙 안내를 다 읽었는데 서버에 완독이 없으면(전에 보내다 실패) 앱 진입 때 다시 보낸다
  useEffect(() => {
    if (!playerId) return;
    void syncRulesGuideCompletion(playerId, rulesGuideCompletedAt).then((isSent) => {
      if (isSent) invalidateData(["achievements"]);
    });
  }, [invalidateData, playerId, rulesGuideCompletedAt]);
  // 남의 변경 신호를 받아 무효화한다
  useDataSyncRealtime(!!player);
  const [selectedTab, setSelectedTab] = useState<TabKey>("home");
  const [visitedTabs, setVisitedTabs] =
    useState<Record<TabKey, boolean>>(initiallyVisitedTabs);
  const [depthStacks, setDepthStacks] =
    useState<TabDepthStacks>(emptyDepthStacks);
  useRecommendedStartToast({
    playerId,
    liveSession: liveSessionState.liveSession,
    inProgressMatches: liveSessionState.inProgressMatches,
    isSheetOpen: depthStacks.home.includes(RECOMMENDED_MATCH_SHEET_DEPTH_ID),
  });
  const [isGlobalMenuOpen, setIsGlobalMenuOpen] = useState(false);
  // 칭찬 팝업 조회 중·표시 중이면 업적 축하가 기다린다. 첫 조회가 끝날 때까지 막아 칭찬 팝업이 먼저 뜬다
  const [isSessionPraiseBusy, setIsSessionPraiseBusy] = useState(true);
  const [isAchievementCelebrationShowing, setIsAchievementCelebrationShowing] =
    useState(false);
  const [globalMenuTabKey, setGlobalMenuTabKey] = useState<TabKey>("home");
  const [globalScreens, setGlobalScreens] = useState<GlobalScreenEntry[]>([]);
  const [recordMatchLayer, setRecordMatchLayer] =
    useState<GlobalLayerState<RecordMatchSheetRequest>>(closedLayer);
  const [createSessionLayer, setCreateSessionLayer] =
    useState<GlobalLayerState<CreateSessionRequest>>(closedLayer);
  const [settingsLayer, setSettingsLayer] =
    useState<GlobalLayerState<true>>(closedLayer);
  const [achievementDetailLayer, setAchievementDetailLayer] =
    useState<GlobalLayerState<AchievementDetailRequest>>(closedLayer);
  const [isJoiningLiveSession, setIsJoiningLiveSession] = useState(false);
  const [joinLiveSessionError, setJoinLiveSessionError] = useState(false);
  const [isCompletingSession, setIsCompletingSession] = useState(false);
  const [completeSessionError, setCompleteSessionError] = useState(false);
  // 세션 완료 확인 창. value는 확인할 세션 id
  const [completeConfirmLayer, setCompleteConfirmLayer] =
    useState<GlobalLayerState<string>>(closedLayer);
  const closeCompleteConfirm = useCallback(
    () => setCompleteConfirmLayer((current) => ({ ...current, value: null })),
    [],
  );
  const [pullToRefreshStore] = useState(createPullToRefreshStore);
  const [isPullRefreshSlow, setIsPullRefreshSlow] = useState(false);
  const handledDeepLinkRef = useRef(false);
  const globalScreenSequenceRef = useRef(0);
  const pushScreenStack = usePushScreenStackState();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const selectedTabRef = useRef<TabKey>(selectedTab);
  const depthEntriesRef = useRef<Record<TabKey, TabDepthEntry[]>>(
    emptyDepthEntries(),
  );
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const historySequenceRef = useRef(0);
  const currentHistoryDepthRef = useRef<TabDepthHistoryState | null>(null);
  const afterCloseCallbacksRef = useRef(new Map<string, () => void>());
  const closingDepthKeysRef = useRef(new Set<string>());
  const pullToRefreshHandlersRef = useRef<
    Partial<Record<TabKey, PullToRefreshHandler>>
  >({});
  const tabResetHandlersRef = useRef<Partial<Record<TabKey, TabResetHandler>>>(
    {},
  );
  const pullStartRef = useRef<{
    identifier: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const isPullToRefreshArmedRef = useRef(false);
  const isPullGestureActiveRef = useRef(false);
  const pullGestureAxisRef = useRef<"undecided" | "vertical" | "horizontal">(
    "undecided",
  );
  const isPullRefreshingRef = useRef(false);
  const pullRefreshRequestIdRef = useRef(0);
  const pullStatusTimeoutRef = useRef<number | null>(null);
  const pullSlowRequestTimeoutRef = useRef<number | null>(null);

  const depthCallbackKey = (tabKey: TabKey, depthId: string) =>
    `${tabKey}:${depthId}`;

  const syncDepthStacks = useCallback(() => {
    setDepthStacks({
      home: depthEntriesRef.current.home.map((entry) => entry.id),
      schedule: depthEntriesRef.current.schedule.map((entry) => entry.id),
      ranking: depthEntriesRef.current.ranking.map((entry) => entry.id),
      me: depthEntriesRef.current.me.map((entry) => entry.id),
    });
  }, []);

  const getScrollPositionKey = useCallback((tabKey: TabKey) => {
    const tabDepthStack = depthEntriesRef.current[tabKey];
    const activeDepth = tabDepthStack[tabDepthStack.length - 1];

    return `${tabKey}:${activeDepth?.id ?? "root"}`;
  }, []);

  // 화면 이동(PushScreen)은 자기 스크롤 영역을 따로 가지므로 셸은 탭 스크롤 영역만 다룬다
  const getActiveScrollContainer = useCallback(
    () => scrollContainerRef.current,
    [],
  );

  const getScrollTop = useCallback(
    () => getActiveScrollContainer()?.scrollTop ?? 0,
    [getActiveScrollContainer],
  );

  const saveScrollPosition = useCallback(
    (tabKey = selectedTabRef.current) => {
      scrollPositionsRef.current[getScrollPositionKey(tabKey)] = getScrollTop();
    },
    [getScrollPositionKey, getScrollTop],
  );

  const restoreScrollTop = useCallback(
    (tabKey = selectedTabRef.current) => {
      const scrollPositionKey = getScrollPositionKey(tabKey);

      window.requestAnimationFrame(() => {
        if (selectedTabRef.current !== tabKey) return;

        const scrollContainer = getActiveScrollContainer();
        if (!scrollContainer) return;

        scrollContainer.scrollTop =
          scrollPositionsRef.current[scrollPositionKey] ?? 0;
      });
    },
    [getActiveScrollContainer, getScrollPositionKey],
  );

  const scrollToTop = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      getActiveScrollContainer()?.scrollTo({ top: 0, behavior });
    },
    [getActiveScrollContainer],
  );

  const registerPullToRefresh = useCallback(
    (tabKey: TabKey, handler: PullToRefreshHandler) => {
      pullToRefreshHandlersRef.current[tabKey] = handler;

      return () => {
        if (pullToRefreshHandlersRef.current[tabKey] === handler) {
          delete pullToRefreshHandlersRef.current[tabKey];
        }
      };
    },
    [],
  );

  const registerTabReset = useCallback(
    (tabKey: TabKey, handler: TabResetHandler) => {
      tabResetHandlersRef.current[tabKey] = handler;

      return () => {
        if (tabResetHandlersRef.current[tabKey] === handler) {
          delete tabResetHandlersRef.current[tabKey];
        }
      };
    },
    [],
  );

  const removeDepthEntry = useCallback(
    (tabKey: TabKey, depthId: string) => {
      const stack = depthEntriesRef.current[tabKey];
      const targetEntry = stack.find((entry) => entry.id === depthId);

      if (!targetEntry) return false;

      depthEntriesRef.current = {
        ...depthEntriesRef.current,
        [tabKey]: stack.filter((entry) => entry.id !== depthId),
      };
      syncDepthStacks();
      targetEntry.onClose();

      const callbackKey = depthCallbackKey(tabKey, depthId);
      closingDepthKeysRef.current.delete(callbackKey);
      const afterClose = afterCloseCallbacksRef.current.get(callbackKey);
      if (afterClose) {
        afterCloseCallbacksRef.current.delete(callbackKey);
        afterClose();
      }

      return true;
    },
    [syncDepthStacks],
  );

  const isCurrentHistoryDepth = useCallback(
    (tabKey: TabKey, depthId: string) => {
      const historyState = window.history.state;

      return (
        isTabDepthHistoryState(historyState) &&
        historyState.tabKey === tabKey &&
        historyState.depthId === depthId
      );
    },
    [],
  );

  const pushDepth = useCallback(
    (tabKey: TabKey, entry: TabDepthEntry) => {
      const stack = depthEntriesRef.current[tabKey];
      const existingEntry = stack.find(
        (stackEntry) => stackEntry.id === entry.id,
      );

      if (!existingEntry) {
        depthEntriesRef.current = {
          ...depthEntriesRef.current,
          [tabKey]: [...stack, entry],
        };
        syncDepthStacks();
        historySequenceRef.current += 1;
        const historyState = {
          [HISTORY_DEPTH_STATE_KEY]: true,
          tabKey,
          depthId: entry.id,
          sequence: historySequenceRef.current,
        } satisfies TabDepthHistoryState;
        window.history.pushState(historyState, "", window.location.href);
        currentHistoryDepthRef.current = historyState;
      }

      return () => {
        const currentStack = depthEntriesRef.current[tabKey];
        if (!currentStack.some((stackEntry) => stackEntry.id === entry.id)) {
          return;
        }

        depthEntriesRef.current = {
          ...depthEntriesRef.current,
          [tabKey]: currentStack.filter(
            (stackEntry) => stackEntry.id !== entry.id,
          ),
        };
        syncDepthStacks();
      };
    },
    [syncDepthStacks],
  );

  const closeDepth = useCallback(
    (tabKey: TabKey, depthId: string, afterClose?: () => void) => {
      const stack = depthEntriesRef.current[tabKey];
      if (!stack.some((entry) => entry.id === depthId)) return false;

      if (afterClose) {
        afterCloseCallbacksRef.current.set(
          depthCallbackKey(tabKey, depthId),
          afterClose,
        );
      }

      const callbackKey = depthCallbackKey(tabKey, depthId);
      if (isCurrentHistoryDepth(tabKey, depthId)) {
        if (!closingDepthKeysRef.current.has(callbackKey)) {
          closingDepthKeysRef.current.add(callbackKey);
          window.history.back();
        }
        return true;
      }

      return removeDepthEntry(tabKey, depthId);
    },
    [isCurrentHistoryDepth, removeDepthEntry],
  );

  const requestCloseTopDepth = useCallback(
    (tabKey = selectedTabRef.current) => {
      const stack = depthEntriesRef.current[tabKey];
      const topEntry = stack[stack.length - 1];
      if (!topEntry) return false;

      return closeDepth(tabKey, topEntry.id);
    },
    [closeDepth],
  );

  const selectTab = useCallback(
    (nextTab: TabKey) => {
      const currentTab = selectedTabRef.current;
      if (nextTab === currentTab) return;

      saveScrollPosition(currentTab);
      setVisitedTabs((currentVisitedTabs) =>
        currentVisitedTabs[nextTab]
          ? currentVisitedTabs
          : { ...currentVisitedTabs, [nextTab]: true },
      );
      selectedTabRef.current = nextTab;
      setSelectedTab(nextTab);
      restoreScrollTop(nextTab);
    },
    [restoreScrollTop, saveScrollPosition],
  );

  useEffect(() => {
    selectedTabRef.current = selectedTab;
  }, [selectedTab]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const historyDepth = currentHistoryDepthRef.current;
      // Set the destination before running an entry's close callback. A close
      // callback can immediately open another layer (for example, replacing
      // the global menu with a bottom sheet), which pushes a new history state.
      // Updating this ref afterwards would overwrite that new state with the
      // old destination and make the next OS back close the covered depth.
      currentHistoryDepthRef.current = isTabDepthHistoryState(event.state)
        ? event.state
        : null;

      if (historyDepth) {
        removeDepthEntry(historyDepth.tabKey, historyDepth.depthId);
      } else {
        const activeTab = selectedTabRef.current;
        const activeStack = depthEntriesRef.current[activeTab];
        const topEntry = activeStack[activeStack.length - 1];

        if (topEntry) {
          removeDepthEntry(activeTab, topEntry.id);
        }
      }
    };

    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [removeDepthEntry]);
  const handleTabPress = useCallback(
    (tabKey: TabKey) => {
      if (selectedTabRef.current !== tabKey) {
        selectTab(tabKey);
        return;
      }

      // 활성 탭을 다시 누르면 맨 위로 올린다. 열린 깊이가 있으면 이미 맨 위일 때 가장 위 깊이를 닫고,
      // 없으면 탭 선택 상태도 기본값으로 되돌린다
      const hasDepth = depthEntriesRef.current[tabKey].length > 0;
      if (hasDepth && getScrollTop() === 0) {
        requestCloseTopDepth(tabKey);
        return;
      }

      scrollToTop("smooth");
      if (!hasDepth) tabResetHandlersRef.current[tabKey]?.();
    },
    [getScrollTop, requestCloseTopDepth, scrollToTop, selectTab],
  );

  const openGlobalMenu = useCallback(() => {
    const tabKey = selectedTabRef.current;
    setGlobalMenuTabKey(tabKey);
    pushDepth(tabKey, {
      id: GLOBAL_MENU_DEPTH_ID,
      kind: "dropdown",
      onClose: () => setIsGlobalMenuOpen(false),
    });
    setIsGlobalMenuOpen(true);
  }, [pushDepth]);

  /** 메뉴를 닫고, 히스토리 정리가 끝난 뒤 afterClose를 실행한다 */
  const closeGlobalMenu = useCallback(
    (afterClose?: () => void) => {
      if (!closeDepth(globalMenuTabKey, GLOBAL_MENU_DEPTH_ID, afterClose)) {
        setIsGlobalMenuOpen(false);
        afterClose?.();
      }
    },
    [closeDepth, globalMenuTabKey],
  );

  /** 지금 탭에 화면을 하나 더 쌓는다. 맨 위 화면과 같은 화면이면 다시 쌓지 않는다 */
  const openGlobalScreen = useCallback((route: GlobalScreenRoute) => {
    const tabKey = selectedTabRef.current;
    globalScreenSequenceRef.current += 1;
    const id = `global-screen-${globalScreenSequenceRef.current}`;

    setGlobalScreens((current) => {
      const topScreen = [...current]
        .reverse()
        .find((screen) => screen.isOpen && screen.tabKey === tabKey);
      if (topScreen && isSameRoute(topScreen.route, route)) return current;
      return [...current, { id, tabKey, route, isOpen: true }];
    });
  }, []);

  const openMatchDetail = useCallback(
    (matchId: string) => openGlobalScreen({ kind: "match-detail", matchId }),
    [openGlobalScreen],
  );

  const openMemberProfile = useCallback(
    (playerId: string, options?: MemberProfileOpenOptions) => {
      if (playerId === player?.id) {
        selectTab("me");
        return;
      }

      openGlobalScreen({
        kind: "member-profile",
        playerId,
        initialCategory: options?.initialCategory,
      });
    },
    [openGlobalScreen, player?.id, selectTab],
  );

  const openRecordMatch = useCallback((request: RecordMatchSheetRequest) => {
    setRecordMatchLayer((current) => ({
      value: request,
      tabKey: current.value ? current.tabKey : selectedTabRef.current,
    }));
  }, []);

  const openCreateSession = useCallback((request: CreateSessionRequest = {}) => {
    setCreateSessionLayer((current) =>
      current.value
        ? current
        : { value: request, tabKey: selectedTabRef.current },
    );
  }, []);

  const openSettings = useCallback(() => {
    setSettingsLayer((current) =>
      current.value ? current : { value: true, tabKey: selectedTabRef.current },
    );
  }, []);

  const openAchievementDetail = useCallback(
    (request: AchievementDetailRequest) => {
      setAchievementDetailLayer((current) => ({
        value: request,
        tabKey: current.value ? current.tabKey : selectedTabRef.current,
      }));
    },
    [],
  );

  const openAchievements = useCallback(
    (request: AchievementsScreenRequest) =>
      openGlobalScreen({
        kind: "achievements",
        playerId: request.playerId,
        focusAchievementId: request.focusAchievementId,
      }),
    [openGlobalScreen],
  );

  const openSessionReport = useCallback(
    (sessionId: string, options?: { join?: boolean }) =>
      openGlobalScreen({
        kind: "session-report",
        sessionId,
        ...(options?.join ? { join: true } : {}),
      }),
    [openGlobalScreen],
  );

  const openRulesGuide = useCallback(
    () => openGlobalScreen({ kind: "rules-guide" }),
    [openGlobalScreen],
  );

  const reloadLiveSession = liveSessionState.reload;

  const closeGlobalScreen = useCallback((id: string) => {
    setGlobalScreens((current) =>
      current.map((screen) =>
        screen.id === id && screen.isOpen ? { ...screen, isOpen: false } : screen,
      ),
    );
  }, []);
  const removeGlobalScreen = useCallback((id: string) => {
    setGlobalScreens((current) => current.filter((screen) => screen.id !== id));
  }, []);
  const closeRecordMatch = useCallback(
    () => setRecordMatchLayer((current) => ({ ...current, value: null })),
    [],
  );
  const closeCreateSession = useCallback(
    () => setCreateSessionLayer((current) => ({ ...current, value: null })),
    [],
  );
  const closeSettings = useCallback(
    () => setSettingsLayer((current) => ({ ...current, value: null })),
    [],
  );
  const closeAchievementDetail = useCallback(
    () => setAchievementDetailLayer((current) => ({ ...current, value: null })),
    [],
  );

  const handleSessionCreated = (session: MatchSessionDetailInfo) => {
    // 세션 수정은 경기 응답에 실리는 세션 이름·장소·시각도 바꾼다
    invalidateData(
      createSessionLayer.value?.editSession ? ["sessions", "matches"] : ["sessions"],
    );
    createSessionLayer.value?.onCreated?.(session);
  };

  // 진입 딥링크는 처음 한 번만 연다.
  // ?matchId=는 아래에 matchId 없는 히스토리를 남기고 경기 상세를 연다. 그래서 뒤로가기로 닫으면 주소에서 matchId가 빠지고 드로어가 다시 열리지 않는다.
  // 로그인한 회원이 규칙 안내 링크(/rules)·세션 링크(/sessions/<id>, 참여 표시 ?join=1 포함)로 들어오면 App이 /로 바꾸며 표시를 넘긴다. 표시를 지운 뒤 열어 새로고침해도 다시 열리거나 참여하지 않는다
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (handledDeepLinkRef.current) return;
    handledDeepLinkRef.current = true;

    const matchId = getDeepLinkMatchId();
    if (matchId) {
      window.history.replaceState(
        window.history.state,
        "",
        getUrlWithoutDeepLinkMatchId(),
      );
      openMatchDetail(matchId);
      return;
    }
    if (isOpenRulesGuideState(location.state)) {
      navigate(".", { replace: true, state: null });
      openRulesGuide();
      return;
    }
    const openSession = getOpenSessionFromState(location.state);
    if (openSession) {
      navigate(".", { replace: true, state: null });
      openSessionReport(openSession.sessionId, { join: openSession.join });
    }
  }, [location.state, navigate, openMatchDetail, openRulesGuide, openSessionReport]);

  const joinLiveSession = useCallback(async () => {
    const sessionId = liveSessionState.liveSession?.id;
    if (!sessionId || !player?.id || isJoiningLiveSession) return;

    setIsJoiningLiveSession(true);
    setJoinLiveSessionError(false);
    try {
      await addMatchSessionParticipant(sessionId, player.id);
      // 참여자 목록이 바뀐 세션을 받아야 알림 바가 사라진다. 받은 뒤 다른 화면도 다시 받게 한다
      await reloadLiveSession();
      invalidateData(["sessions"]);
    } catch {
      setJoinLiveSessionError(true);
    } finally {
      setIsJoiningLiveSession(false);
    }
  }, [
    invalidateData,
    isJoiningLiveSession,
    liveSessionState.liveSession?.id,
    player?.id,
    reloadLiveSession,
  ]);

  const completeSession = useCallback(async () => {
    const sessionId = liveSessionState.completableSession?.id;
    if (!sessionId || isCompletingSession) return;

    setIsCompletingSession(true);
    setCompleteSessionError(false);
    try {
      await completeMatchSession(sessionId);
      // 완료된 세션을 받아야 완료 바와 LIVE가 사라진다. 받은 뒤 다른 화면도 다시 받게 한다(세션 지배자·무패 세션 업적 확정)
      await reloadLiveSession();
      invalidateData(["sessions", "achievements"]);
    } catch {
      setCompleteSessionError(true);
    } finally {
      setIsCompletingSession(false);
      // 실패 문구는 완료 바에 보이므로 확인 창은 결과와 상관없이 닫는다
      closeCompleteConfirm();
    }
  }, [
    closeCompleteConfirm,
    invalidateData,
    isCompletingSession,
    liveSessionState.completableSession?.id,
    reloadLiveSession,
  ]);

  const isGlobalMenuVisible =
    isGlobalMenuOpen && globalMenuTabKey === selectedTab;
  const hasBlockingLayer = useMemo(
    () =>
      isGlobalMenuVisible ||
      depthEntriesRef.current[selectedTab].some((entry) =>
        BLOCKING_DEPTH_KINDS.includes(entry.kind),
      ),
    // depthStacks는 depthEntriesRef가 바뀔 때마다 함께 바뀐다
    [depthStacks, isGlobalMenuVisible, selectedTab],
  );

  // 전역 화면은 연 탭과 상관없이 셸 전체를 덮으므로 모든 탭의 깊이가 비어야 탭이 드러난다
  const isEveryTabUncovered = TAB_KEYS.every(
    (tabKey) => depthStacks[tabKey].length === 0,
  );
  const isHomeTabUncovered = selectedTab === "home" && isEveryTabUncovered;
  // 전역 화면·바텀시트·메뉴가 하나도 열려 있지 않다(칭찬 팝업·업적 축하를 띄울 수 있다)
  const isShellIdle = isEveryTabUncovered && !isGlobalMenuOpen;

  // 지금 탭 위에 화면이 열려 있으면 탭 셸(하단 바·미니바·알림 바·+ 버튼 포함)이 그 아래로 밀려 가려진다
  const isShellCovered = isPushScreenShown(pushScreenStack.entries);
  const shellCoverStyle = usePushScreenCoverStyle(isShellCovered);

  const myInProgressMatch = liveSessionState.myInProgressMatch;
  const liveSession = liveSessionState.liveSession;
  const isMyMatchBarVisible =
    selectedTab !== "home" && !!myInProgressMatch && !!player?.id;
  // 정원이 찬 회원 세션은 참여할 수 없으므로(서버 409) 참여 알림 바를 띄우지 않는다
  const isJoinSessionBarVisible =
    selectedTab === "home" &&
    !!liveSession &&
    !liveSessionState.isParticipant &&
    !isSessionFull(liveSession);
  const isDockBarVisible = isMyMatchBarVisible || isJoinSessionBarVisible;
  // 바 자리는 하나다. 미니바 ↔ 알림 바로 바뀌면 key가 달라져 이전 바는 퇴장 없이 바로 바뀐다
  const dockBarItem = useMemo(
    () =>
      isMyMatchBarVisible && myInProgressMatch && player?.id
        ? {
            kind: "my-match" as const,
            match: myInProgressMatch,
            playerId: player.id,
          }
        : isJoinSessionBarVisible && liveSession
          ? { kind: "join-session" as const, sessionName: liveSession.name }
          : null,
    [
      isJoinSessionBarVisible,
      isMyMatchBarVisible,
      liveSession,
      myInProgressMatch,
      player?.id,
    ],
  );
  // 퇴장하는 동안 마지막 내용을 유지한다(경기가 끝나 myInProgressMatch가 null이 되어도)
  const dockBar = usePresence(dockBarItem, { key: dockBarItem?.kind });

  // 세션 완료 바는 어느 탭에서나 위 바와 별도로 뜨고, 함께 뜨면 그 위에 쌓인다
  // 게스트는 세션을 완료하지 않으므로 완료 바를 띄우지 않는다
  const completableSession = isGuest
    ? null
    : liveSessionState.completableSession;
  const completeBarItem = useMemo(() => {
    if (!completableSession) return null;
    const completeWindow = getSessionCompleteWindow(
      completableSession.kind,
      new Date(completableSession.date),
      completableSession,
    );
    return (
      completeWindow && {
        sessionId: completableSession.id,
        endAt: completeWindow.endAt,
        autoCompleteAt: completeWindow.autoCompleteAt,
      }
    );
  }, [completableSession]);
  const completeBar = usePresence(completeBarItem, {
    key: completeBarItem?.sessionId,
  });
  const dockBarCount =
    (isDockBarVisible ? 1 : 0) + (completeBarItem ? 1 : 0);

  useEffect(() => {
    if (!isJoinSessionBarVisible) setJoinLiveSessionError(false);
  }, [isJoinSessionBarVisible]);

  useEffect(() => {
    if (!completeBarItem) setCompleteSessionError(false);
  }, [completeBarItem]);

  // 페이지·시트가 하단 바에 가리지 않게 화면 아래에서 바(미니바·알림 바 포함) 윗변까지 거리를 알린다
  useEffect(() => {
    const dockHeightPx =
      NAV_BAR_HEIGHT_PX +
      NAV_BOTTOM_GAP_PX +
      dockBarCount * (DOCK_BAR_HEIGHT_PX + DOCK_BAR_GAP_PX);
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty(
      "--app-bottom-dock-height",
      `calc(${dockHeightPx}px + var(--safe-bottom))`,
    );

    return () => {
      rootStyle.removeProperty("--app-bottom-dock-height");
    };
  }, [dockBarCount]);

  useEffect(() => {
    if (!isGlobalMenuVisible) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeGlobalMenu();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeGlobalMenu, isGlobalMenuVisible]);

  // + 메뉴 딤(bg-pk-ink/30)과 같은 투명도
  useDimmedThemeColor(isGlobalMenuVisible, 0.3);

  const resetPullToRefresh = useCallback(
    (status: PullToRefreshStatus = "idle") => {
      pullStartRef.current = null;
      isPullToRefreshArmedRef.current = false;
      isPullGestureActiveRef.current = false;
      pullGestureAxisRef.current = "undecided";
      if (scrollContainerRef.current) {
        scrollContainerRef.current.style.overflow = "";
      }
      pullToRefreshStore.set({ distance: 0, status });
    },
    [pullToRefreshStore],
  );

  const schedulePullToRefreshReset = useCallback(
    (status: PullToRefreshStatus, delay: number) => {
      if (pullStatusTimeoutRef.current != null) {
        window.clearTimeout(pullStatusTimeoutRef.current);
      }
      pullStatusTimeoutRef.current = window.setTimeout(() => {
        pullStatusTimeoutRef.current = null;
        isPullRefreshingRef.current = false;
        resetPullToRefresh();
      }, delay);
      pullToRefreshStore.set({ status });
    },
    [pullToRefreshStore, resetPullToRefresh],
  );

  const clearPullRefreshSlowWarning = useCallback(() => {
    if (pullSlowRequestTimeoutRef.current != null) {
      window.clearTimeout(pullSlowRequestTimeoutRef.current);
      pullSlowRequestTimeoutRef.current = null;
    }
    setIsPullRefreshSlow(false);
  }, []);

  const cancelPullToRefresh = useCallback(() => {
    pullRefreshRequestIdRef.current += 1;
    if (pullStatusTimeoutRef.current != null) {
      window.clearTimeout(pullStatusTimeoutRef.current);
      pullStatusTimeoutRef.current = null;
    }
    clearPullRefreshSlowWarning();
    isPullRefreshingRef.current = false;
    resetPullToRefresh();
  }, [clearPullRefreshSlowWarning, resetPullToRefresh]);

  useEffect(() => {
    cancelPullToRefresh();
  }, [cancelPullToRefresh, selectedTab]);

  useEffect(
    () => () => {
      if (pullStatusTimeoutRef.current != null) {
        window.clearTimeout(pullStatusTimeoutRef.current);
      }
      if (pullSlowRequestTimeoutRef.current != null) {
        window.clearTimeout(pullSlowRequestTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const scrollContainer = scrollContainerRef.current;
    if (!scrollContainer) return;

    const handleTouchStart = (event: TouchEvent) => {
      if (
        event.touches.length !== 1 ||
        isPullRefreshingRef.current ||
        hasBlockingLayer ||
        !pullToRefreshHandlersRef.current[selectedTab]
      ) {
        return;
      }

      const touch = event.touches[0];
      pullStartRef.current = {
        identifier: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
      };
      pullToRefreshStore.set({ distance: 0 });
      isPullToRefreshArmedRef.current = false;
      isPullGestureActiveRef.current = false;
      pullGestureAxisRef.current = "undecided";
    };

    const preventScrollWhilePullIndicatorVisible = (event: TouchEvent) => {
      if (pullStartRef.current && isPullGestureActiveRef.current) {
        if (event.cancelable) {
          event.preventDefault();
        }
      }
    };

    scrollContainer.addEventListener("touchstart", handleTouchStart, {
      passive: false,
    });
    scrollContainer.addEventListener(
      "touchmove",
      preventScrollWhilePullIndicatorVisible,
      { passive: false },
    );

    return () => {
      scrollContainer.removeEventListener("touchstart", handleTouchStart);
      scrollContainer.removeEventListener(
        "touchmove",
        preventScrollWhilePullIndicatorVisible,
      );
    };
  }, [hasBlockingLayer, pullToRefreshStore, selectedTab]);

  const updatePullDistance = useCallback(
    (touch: React.Touch) => {
      const start = pullStartRef.current;
      if (!start || hasBlockingLayer || isPullRefreshingRef.current) {
        return false;
      }

      if (pullGestureAxisRef.current !== "vertical") {
        const totalDeltaX = touch.clientX - start.startX;
        const totalDeltaY = touch.clientY - start.startY;
        if (
          Math.max(Math.abs(totalDeltaX), Math.abs(totalDeltaY)) <
          PULL_GESTURE_DIRECTION_THRESHOLD
        ) {
          return true;
        }

        if (Math.abs(totalDeltaX) > Math.abs(totalDeltaY)) {
          pullGestureAxisRef.current = "horizontal";
          resetPullToRefresh();
          return false;
        }

        pullGestureAxisRef.current = "vertical";
      }

      const deltaY = touch.clientY - start.lastY;
      pullStartRef.current = {
        ...start,
        lastX: touch.clientX,
        lastY: touch.clientY,
      };

      let pullDeltaY = deltaY;
      if (!isPullGestureActiveRef.current) {
        if (deltaY <= 0) return true;

        const scrollContainer = scrollContainerRef.current;
        const scrollTop = Math.max(scrollContainer?.scrollTop ?? 0, 0);
        if (scrollTop > 0) {
          if (deltaY <= scrollTop) return true;

          scrollContainer!.scrollTop = 0;
          pullDeltaY = deltaY - scrollTop;
        }
      }

      const currentDistance = pullToRefreshStore.get().distance;
      const pullProgress = Math.min(
        currentDistance / PULL_TO_REFRESH_THRESHOLD,
        1,
      );
      const downwardResistance =
        PULL_TO_REFRESH_BASE_RESISTANCE -
        (PULL_TO_REFRESH_BASE_RESISTANCE - PULL_TO_REFRESH_MIN_RESISTANCE) *
          pullProgress;
      const adjustedDeltaY =
        pullDeltaY > 0
          ? pullDeltaY * downwardResistance
          : pullDeltaY * PULL_TO_REFRESH_BASE_RESISTANCE;
      const distance = Math.min(
        Math.max(0, currentDistance + adjustedDeltaY),
        PULL_TO_REFRESH_THRESHOLD * 1.25,
      );
      const isArmed = distance >= PULL_TO_REFRESH_THRESHOLD;
      if (isArmed && !isPullToRefreshArmedRef.current) {
        triggerHapticFeedback(15);
      }
      isPullToRefreshArmedRef.current = isArmed;
      const isGestureActive = distance > 0;
      if (isGestureActive !== isPullGestureActiveRef.current) {
        isPullGestureActiveRef.current = isGestureActive;
        if (isGestureActive) {
          scrollContainerRef.current?.style.setProperty("overflow", "hidden");
        } else {
          scrollContainerRef.current?.style.removeProperty("overflow");
        }
      }
      pullToRefreshStore.set({
        distance,
        status: distance === 0 ? "idle" : isArmed ? "armed" : "pulling",
      });
      return true;
    },
    [hasBlockingLayer, pullToRefreshStore, resetPullToRefresh],
  );

  const handlePullTouchMove = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const start = pullStartRef.current;
      if (!start) return;

      if (event.touches.length !== 1) {
        resetPullToRefresh();
        return;
      }

      const touch = Array.from(event.touches).find(
        (candidate) => candidate.identifier === start.identifier,
      );
      if (!touch) return;

      updatePullDistance(touch);
      if (isPullGestureActiveRef.current && event.cancelable) {
        event.preventDefault();
      }
    },
    [resetPullToRefresh, updatePullDistance],
  );

  const handlePullTouchRefresh = useCallback(async () => {
    const shouldRefresh =
      !hasBlockingLayer &&
      pullToRefreshStore.get().distance >= PULL_TO_REFRESH_THRESHOLD &&
      !isPullRefreshingRef.current;
    const refreshHandler = pullToRefreshHandlersRef.current[selectedTab];

    if (!shouldRefresh || !refreshHandler) {
      resetPullToRefresh();
      return;
    }

    pullStartRef.current = null;
    // 끄는 동안 건 스크롤 잠금은 손을 떼 새로고침이 시작되면 푼다. 응답을 기다리는 동안에도 탭을 스크롤할 수 있다
    isPullGestureActiveRef.current = false;
    scrollContainerRef.current?.style.removeProperty("overflow");
    isPullRefreshingRef.current = true;
    const requestId = pullRefreshRequestIdRef.current + 1;
    pullRefreshRequestIdRef.current = requestId;
    clearPullRefreshSlowWarning();
    pullSlowRequestTimeoutRef.current = window.setTimeout(() => {
      if (
        pullRefreshRequestIdRef.current === requestId &&
        isPullRefreshingRef.current
      ) {
        setIsPullRefreshSlow(true);
      }
    }, PULL_TO_REFRESH_SLOW_REQUEST_MS);
    pullToRefreshStore.set({ distance: 0, status: "refreshing" });

    try {
      // 진행 중 세션(미니바·참여 알림 바)도 함께 새로 읽는다. reload는 실패해도 throw하지 않는다
      await Promise.all([refreshHandler(), liveSessionState.reload()]);
      if (pullRefreshRequestIdRef.current !== requestId) return;
      clearPullRefreshSlowWarning();
      schedulePullToRefreshReset("refreshing", 350);
    } catch {
      if (pullRefreshRequestIdRef.current !== requestId) return;
      clearPullRefreshSlowWarning();
      schedulePullToRefreshReset("error", 1600);
    }
  }, [
    hasBlockingLayer,
    clearPullRefreshSlowWarning,
    liveSessionState,
    pullToRefreshStore,
    resetPullToRefresh,
    schedulePullToRefreshReset,
    selectedTab,
  ]);

  const handlePullTouchEnd = useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const start = pullStartRef.current;
      if (!start) return;

      const endingTouch = Array.from(event.changedTouches).find(
        (touch) => touch.identifier === start.identifier,
      );
      if (!endingTouch || !updatePullDistance(endingTouch)) return;

      void handlePullTouchRefresh();
    },
    [handlePullTouchRefresh, updatePullDistance],
  );

  const navigationContextValue = useMemo(
    () => ({
      selectedTab,
      depthStacks,
      pushDepth,
      closeDepth,
      requestCloseTopDepth,
      saveScrollPosition,
      restoreScrollTop,
      scrollToTop,
      getScrollTop,
      registerPullToRefresh,
      registerTabReset,
    }),
    [
      closeDepth,
      depthStacks,
      getScrollTop,
      pushDepth,
      requestCloseTopDepth,
      registerPullToRefresh,
      registerTabReset,
      restoreScrollTop,
      saveScrollPosition,
      scrollToTop,
      selectedTab,
    ],
  );

  const appNavigationContextValue = useMemo<AppNavigationContextValue>(
    () => ({
      selectTab,
      openMatchDetail,
      openMemberProfile,
      openRecordMatch,
      openCreateSession,
      openSettings,
      openAchievementDetail,
      openAchievements,
      openSessionReport,
      openRulesGuide,
    }),
    [
      openAchievementDetail,
      openAchievements,
      openCreateSession,
      openMatchDetail,
      openMemberProfile,
      openRecordMatch,
      openRulesGuide,
      openSessionReport,
      openSettings,
      selectTab,
    ],
  );

  const dockBottom = "bottom-[calc(var(--safe-bottom)+8px)]";

  return (
    <TabNavigationProvider value={navigationContextValue}>
      <AppNavigationProvider value={appNavigationContextValue}>
        <LiveSessionProvider value={liveSessionState}>
          <PushScreenStackProvider value={pushScreenStack}>
            <div
              inert={isShellCovered}
              style={shellCoverStyle}
              className={`relative flex h-full w-full flex-col overflow-hidden bg-pk-bg ${PUSH_SCREEN_TRANSITION_CLASS}`}
            >
              <div
                ref={scrollContainerRef}
                className="app-tab-panel-scroll-area relative flex-1"
                onTouchMove={handlePullTouchMove}
                onTouchEnd={handlePullTouchEnd}
                onTouchCancel={() => resetPullToRefresh()}
              >
                <PullToRefreshIndicator
                  store={pullToRefreshStore}
                  threshold={PULL_TO_REFRESH_THRESHOLD}
                />
                {isPullRefreshSlow ? (
                  <div className="absolute inset-x-0 top-14 z-30 px-3">
                    <Alert
                      status="warning"
                      className="items-center rounded-2xl border border-amber-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur"
                    >
                      <Alert.Indicator className="shrink-0 self-center" />
                      <Alert.Content className="min-w-0 gap-0 self-center">
                        <Alert.Title className="text-sm font-bold text-pk-sub">
                          응답이 지연되고 있어요.
                        </Alert.Title>
                        <Alert.Description className="text-xs font-semibold text-[#888]">
                          네트워크 연결 상태를 확인해주세요.
                        </Alert.Description>
                      </Alert.Content>
                      <CloseButton
                        className="shrink-0 self-center"
                        aria-label="지연 안내 닫기"
                        onClick={() => setIsPullRefreshSlow(false)}
                      />
                    </Alert>
                  </div>
                ) : null}
                {/* 한 번 연 탭은 숨겨도 마운트를 유지한다(keep-alive) */}
                {TAB_ITEMS.map(({ key }) => {
                  if (!visitedTabs[key]) return null;
                  const TabPage = TAB_PAGES[key];

                  return (
                    <div
                      key={key}
                      role="tabpanel"
                      id={getTabPanelId(key)}
                      aria-labelledby={getTabId(key)}
                      hidden={selectedTab !== key}
                      className="min-h-full bg-pk-bg pb-[calc(var(--app-bottom-dock-height)+var(--app-bottom-toast-height)+1rem)]"
                    >
                      <ScreenVisibilityProvider
                        isVisible={selectedTab === key && !isShellCovered}
                      >
                        <TabPage />
                      </ScreenVisibilityProvider>
                    </div>
                  );
                })}
              </div>

              {/* 바 윗변 위 3rem부터 바 뒤·아래까지 콘텐츠가 점점 세게 흐려지게 한다(층 5개는 index.css) */}
              <div
                aria-hidden="true"
                className={`app-progressive-blur ${BOTTOM_DOCK_OVERLAY_CLASS}`}
              >
                <div />
                <div />
                <div />
                <div />
                <div />
              </div>

              <BottomDockTint dockBarCount={dockBarCount} />

              {/* 바를 살짝 빗나간 터치(바 아래 여백·바 위 가장자리)가 뒤 콘텐츠로 가지 않게 막는다 */}
              <div
                aria-hidden="true"
                className="app-keyboard-hidden absolute inset-x-0 bottom-0 z-[15] h-[calc(var(--app-bottom-dock-height)+12px)]"
              />

              <div
                className={`app-keyboard-hidden fixed left-1/2 z-20 flex app-shell-width -translate-x-1/2 flex-col gap-2.5 px-4 ${dockBottom}`}
              >
                {completeBar ? (
                  <CompleteSessionBar
                    key={completeBar.key}
                    endAt={completeBar.item.endAt}
                    autoCompleteAt={completeBar.item.autoCompleteAt}
                    isPending={isCompletingSession}
                    hasError={completeSessionError}
                    isActionDisabled={!isOnline}
                    isExiting={completeBar.isExiting}
                    onComplete={() =>
                      setCompleteConfirmLayer({
                        value: completeBar.item.sessionId,
                        tabKey: selectedTab,
                      })
                    }
                  />
                ) : null}
                {dockBar?.item.kind === "my-match" ? (
                  <MyMatchBar
                    key={dockBar.key}
                    match={dockBar.item.match}
                    playerId={dockBar.item.playerId}
                    isActionDisabled={!isOnline}
                    isExiting={dockBar.isExiting}
                    onEnterScore={
                      isGuest
                        ? undefined
                        : (matchId) => openRecordMatch({ kind: "score", matchId })
                    }
                    onOpenDetail={openMatchDetail}
                  />
                ) : dockBar?.item.kind === "join-session" ? (
                  <JoinSessionBar
                    key={dockBar.key}
                    sessionName={dockBar.item.sessionName}
                    isPending={isJoiningLiveSession}
                    hasError={joinLiveSessionError}
                    isActionDisabled={!isOnline || !player?.id}
                    isExiting={dockBar.isExiting}
                    onJoin={() => void joinLiveSession()}
                  />
                ) : null}
                {/* 바가 등장·퇴장하며 하단 바 뒤를 지나도록 하단 바 줄을 위 레이어에 둔다 */}
                <div className="relative z-[1] flex items-center gap-2.5">
                  <NavPill selectedTab={selectedTab} onPressTab={handleTabPress} />
                  {/* + 버튼 자리. 버튼은 dim 위에 올라와야 해서 따로 그린다 */}
                  <div aria-hidden="true" className="size-[66px] shrink-0" />
                </div>
              </div>

              <PushScreenCoverDim isCovered={isShellCovered} className="z-30" />
            </div>

            <PwaInstallPrompt isActive={isHomeTabUncovered} />
            <CompleteSessionConfirmDialog
              // 확인할 세션이 완료할 수 없게 되면(자동 완료·남이 완료) 함께 닫힌다
              isOpen={
                !!completeConfirmLayer.value &&
                completeConfirmLayer.value === completableSession?.id
              }
              tabKey={completeConfirmLayer.tabKey}
              isConfirming={isCompletingSession}
              onCancel={closeCompleteConfirm}
              onConfirm={() => void completeSession()}
            />
            {/* 칭찬 팝업과 업적 축하는 함께 뜨지 않고, 겹치면 칭찬 팝업이 먼저다 */}
            <PendingSessionPraisePopup
              playerId={player?.id ?? null}
              isActive={isShellIdle && !isAchievementCelebrationShowing}
              tabKey={selectedTab}
              onBusyChange={setIsSessionPraiseBusy}
            />
            <UnseenAchievementCelebration
              playerId={player?.id ?? null}
              isActive={isShellIdle && !isSessionPraiseBusy}
              onShowingChange={setIsAchievementCelebrationShowing}
            />

            {globalScreens.map((screen) => {
              const screenProps = {
                isOpen: screen.isOpen,
                tabKey: screen.tabKey,
                depthId: screen.id,
                onClose: () => closeGlobalScreen(screen.id),
                onExited: () => removeGlobalScreen(screen.id),
              };
              switch (screen.route.kind) {
                case "match-detail":
                  return (
                    <MatchDetailDrawer
                      key={screen.id}
                      matchId={screen.route.matchId}
                      {...screenProps}
                    />
                  );
                case "member-profile":
                  return (
                    <MemberProfileDrawer
                      key={screen.id}
                      playerId={screen.route.playerId}
                      initialCategory={screen.route.initialCategory}
                      {...screenProps}
                    />
                  );
                case "session-report":
                  return (
                    <SessionReportDrawer
                      key={screen.id}
                      sessionId={screen.route.sessionId}
                      joinOnOpen={screen.route.join === true}
                      {...screenProps}
                    />
                  );
                case "achievements":
                  return (
                    <PlayerAchievementsDrawer
                      key={screen.id}
                      playerId={screen.route.playerId}
                      focusAchievementId={screen.route.focusAchievementId}
                      {...screenProps}
                    />
                  );
                case "rules-guide":
                  return (
                    <Suspense key={screen.id} fallback={null}>
                      <RulesGuideScreen {...screenProps} />
                    </Suspense>
                  );
              }
            })}
            <RecordMatchSheet
              request={recordMatchLayer.value}
              tabKey={recordMatchLayer.tabKey}
              onClose={closeRecordMatch}
            />
            <CreateSessionSheet
              isOpen={!!createSessionLayer.value}
              tabKey={createSessionLayer.tabKey}
              initialDateKey={createSessionLayer.value?.dateKey ?? null}
              editSession={createSessionLayer.value?.editSession ?? null}
              onClose={closeCreateSession}
              onCreated={handleSessionCreated}
            />
            <SettingsDrawer
              isOpen={!!settingsLayer.value}
              tabKey={settingsLayer.tabKey}
              onClose={closeSettings}
            />
            <AchievementDetailSheet
              request={achievementDetailLayer.value}
              tabKey={achievementDetailLayer.tabKey}
              onClose={closeAchievementDetail}
            />

            {typeof document !== "undefined"
              ? createPortal(
                  <>
                    <button
                      type="button"
                      aria-label="새로 만들기 메뉴 닫기"
                      aria-hidden={!isGlobalMenuVisible}
                      tabIndex={-1}
                      onClick={() => closeGlobalMenu()}
                      className={`fixed inset-0 z-50 cursor-default bg-pk-ink/30 transition-opacity duration-[84ms] ease-out ${
                        isGlobalMenuVisible
                          ? "opacity-100"
                          : "pointer-events-none opacity-0"
                      }`}
                    />
                    <div
                      inert={isShellCovered}
                      style={shellCoverStyle}
                      className={`pointer-events-none fixed left-1/2 flex app-shell-width -translate-x-1/2 justify-end px-4 ${PUSH_SCREEN_TRANSITION_CLASS} ${dockBottom} ${
                        isGlobalMenuVisible ? "z-[60]" : "z-40"
                      }`}
                    >
                      <div className="pointer-events-auto relative">
                        <PlusMenu
                          isOpen={isGlobalMenuVisible}
                          isDisabled={!isOnline}
                          isLocked={isGuest}
                          onToggle={() =>
                            isGlobalMenuVisible
                              ? closeGlobalMenu()
                              : openGlobalMenu()
                          }
                          onRecordMatch={() =>
                            closeGlobalMenu(() => openRecordMatch({ kind: "new" }))
                          }
                          onCreateSession={() =>
                            closeGlobalMenu(() =>
                              // + 메뉴에서 만든 세션은 홈 다음 세션 카드에서 보인다
                              openCreateSession({
                                onCreated: () => selectTab("home"),
                              }),
                            )
                          }
                        />
                        <PushScreenCoverDim
                          isCovered={isShellCovered}
                          className="rounded-full"
                        />
                      </div>
                    </div>
                  </>,
                  document.body,
                )
              : null}
          </PushScreenStackProvider>
        </LiveSessionProvider>
      </AppNavigationProvider>
    </TabNavigationProvider>
  );
};

/** 탭 셸. 진행 중 세션 상태(셸)도 데이터 무효화를 따르므로 셸 바깥에서 DataSyncProvider로 감싼다 */
const BottomNav: React.FC = () => (
  <DataSyncProvider>
    <BottomNavShell />
  </DataSyncProvider>
);

export default BottomNav;
