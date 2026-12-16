import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import AuthLoadingScreen from "./components/AuthLoadingScreen";
import BottomNav from "./components/BottomNav";
import OfflineBanner from "./components/OfflineBanner";
import PwaUpdatePrompt from "./components/PwaUpdatePrompt";
import { AppUpdateProvider } from "./context/AppUpdateContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { SystemNoticeProvider } from "./context/SystemNoticeContext";
import {
  INITIAL_KEYBOARD_VIEWPORT_STATE,
  measureKeyboardViewport,
} from "./lib/keyboardViewport";
import ForceChangePassword from "./pages/ForceChangePassword";
import Login from "./pages/Login";
import { OPEN_RULES_GUIDE_STATE, RULES_GUIDE_PATH } from "./lib/rulesGuideLink";
import {
  isSessionJoinSearch,
  SESSION_LINK_PATH,
  toOpenSessionState,
} from "./lib/sessionLink";

// 규칙 안내 그림·사진은 로그인 화면 번들에 넣지 않고 링크로 들어올 때 받는다
const PublicRulesGuide = lazy(() => import("./pages/PublicRulesGuide"));

const publicRulesGuideRoute = (
  <Route
    path={RULES_GUIDE_PATH}
    element={
      <Suspense fallback={null}>
        <PublicRulesGuide />
      </Suspense>
    }
  />
);

/**
 * 로그인한 회원이 세션 링크로 들어오면 /로 바꾸며 표시를 넘겨 셸이 지금 탭(홈) 위에 세션 상세를 연다.
 * 참여 표시(`?join=1`)는 state로만 넘기고 주소에서는 지운다(새로고침·뒤로가기로 다시 참여하지 않게)
 */
const OpenSessionLink = () => {
  const { sessionId } = useParams();
  const { search } = useLocation();
  return (
    <Navigate
      to="/"
      replace
      state={
        sessionId
          ? toOpenSessionState(sessionId, isSessionJoinSearch(search))
          : undefined
      }
    />
  );
};

const KEYBOARD_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

const isIosLike = () =>
  /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
  (window.navigator.platform === "MacIntel" &&
    window.navigator.maxTouchPoints > 1);

const isKeyboardInputElement = (
  element: Element | null | undefined,
): boolean => {
  if (!element) {
    return false;
  }

  if (element instanceof HTMLTextAreaElement) {
    return !element.readOnly && !element.disabled;
  }

  if (element instanceof HTMLInputElement) {
    const inputType = element.type.toLowerCase();
    return (
      KEYBOARD_INPUT_TYPES.has(inputType) && !element.readOnly && !element.disabled
    );
  }

  return (
    element instanceof HTMLElement &&
    element.isContentEditable &&
    element.getAttribute("contenteditable") !== "false"
  );
};

function AppRoutes() {
  const { status } = useAuth();

  // 규칙 안내 링크(/rules)도 인증 확인을 기다린다. 확인이 길어지는 건 저장된 세션이 있는(회원) 경우라,
  // 공개 화면을 먼저 보이면 읽던 중에 앱 안 안내로 바뀐다. 세션 없는 첫 방문은 바로 signedOut이다
  if (status === "loading") {
    return <AuthLoadingScreen />;
  }

  if (status === "signedOut") {
    return (
      <Routes>
        {publicRulesGuideRoute}
        {/* 세션 링크는 주소를 둔 채 로그인을 보이고, 로그인하면 같은 주소에서 세션 상세로 이어 간다 */}
        <Route path={SESSION_LINK_PATH} element={<Login />} />
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (status === "mustChangePassword") {
    return (
      <Routes>
        {publicRulesGuideRoute}
        <Route path={SESSION_LINK_PATH} element={<ForceChangePassword />} />
        <Route
          path="/force-change-password"
          element={<ForceChangePassword />}
        />
        <Route
          path="*"
          element={<Navigate to="/force-change-password" replace />}
        />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<BottomNav />} />
      {/* 로그인한 회원은 앱 안 규칙 안내로 열어 본 장·완독(업적 모범생)을 남긴다 */}
      <Route
        path={RULES_GUIDE_PATH}
        element={<Navigate to="/" replace state={OPEN_RULES_GUIDE_STATE} />}
      />
      <Route path={SESSION_LINK_PATH} element={<OpenSessionLink />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function App() {
  // 확대 잠금은 index.html viewport(user-scalable=no)가 맡지만 iOS Safari는 이를 무시하므로
  // iOS에서만 핀치·더블탭 제스처를 직접 막는다.
  useEffect(() => {
    if (typeof window === "undefined" || !isIosLike()) {
      return;
    }

    const root = document.documentElement;
    const listenerOptions = { capture: true, passive: false };
    const preventGestureZoom = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
      }
    };
    const preventMultiTouchZoom = (event: TouchEvent) => {
      if (event.touches.length > 1 && event.cancelable) {
        event.preventDefault();
      }
    };

    root.dataset.iosViewportLocked = "true";

    document.addEventListener(
      "gesturestart",
      preventGestureZoom,
      listenerOptions,
    );
    document.addEventListener(
      "gesturechange",
      preventGestureZoom,
      listenerOptions,
    );
    document.addEventListener("dblclick", preventGestureZoom, listenerOptions);
    document.addEventListener(
      "touchmove",
      preventMultiTouchZoom,
      listenerOptions,
    );

    return () => {
      document.removeEventListener("gesturestart", preventGestureZoom, true);
      document.removeEventListener("gesturechange", preventGestureZoom, true);
      document.removeEventListener("dblclick", preventGestureZoom, true);
      document.removeEventListener("touchmove", preventMultiTouchZoom, true);
      delete root.dataset.iosViewportLocked;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let isKeyboardInputFocused = isKeyboardInputElement(document.activeElement);
    let keyboardViewportState = INITIAL_KEYBOARD_VIEWPORT_STATE;
    let appliedOffset: number | null = null;
    let appliedOpen: boolean | null = null;

    const updateViewportMetrics = () => {
      const visualViewport = window.visualViewport;
      const { state, open, offset } = measureKeyboardViewport(
        keyboardViewportState,
        {
          inputFocused: isKeyboardInputFocused,
          width: window.innerWidth,
          innerHeight: window.innerHeight,
          visualHeight: visualViewport?.height ?? window.innerHeight,
          visualOffsetTop: visualViewport?.offsetTop ?? 0,
        },
      );
      keyboardViewportState = state;

      // resize·scroll마다 불리므로 값이 바뀔 때만 DOM에 쓴다
      if (offset !== appliedOffset) {
        appliedOffset = offset;
        document.documentElement.style.setProperty(
          "--app-keyboard-offset",
          `${offset}px`,
        );
      }
      if (open !== appliedOpen) {
        appliedOpen = open;
        // 키보드가 열려 있는 동안 하단 버튼(index.css `html[data-keyboard-open]`)을 숨기는 기준
        document.documentElement.toggleAttribute("data-keyboard-open", open);
      }
    };

    const syncKeyboardFocusState = () => {
      isKeyboardInputFocused = isKeyboardInputElement(document.activeElement);
      updateViewportMetrics();
    };

    const handleFocusOut = () => {
      window.requestAnimationFrame(syncKeyboardFocusState);
    };

    updateViewportMetrics();

    window.addEventListener("resize", updateViewportMetrics);
    window.addEventListener("focusin", syncKeyboardFocusState);
    window.addEventListener("focusout", handleFocusOut);
    window.visualViewport?.addEventListener("resize", updateViewportMetrics);
    window.visualViewport?.addEventListener("scroll", updateViewportMetrics);

    return () => {
      window.removeEventListener("resize", updateViewportMetrics);
      window.removeEventListener("focusin", syncKeyboardFocusState);
      window.removeEventListener("focusout", handleFocusOut);
      window.visualViewport?.removeEventListener("resize", updateViewportMetrics);
      window.visualViewport?.removeEventListener("scroll", updateViewportMetrics);
      document.documentElement.removeAttribute("data-keyboard-open");
    };
  }, []);

  return (
    <div
      className="flex h-full w-full min-w-[320px] justify-center overflow-hidden bg-gray-900"
    >
      <main
        className="h-full w-full max-w-[480px] overflow-hidden bg-white shadow-none min-[481px]:shadow-lg"
      >
        <AppUpdateProvider>
          <AuthProvider>
            <SystemNoticeProvider>
              <OfflineBanner />
              <PwaUpdatePrompt />
              <AppRoutes />
            </SystemNoticeProvider>
          </AuthProvider>
        </AppUpdateProvider>
      </main>
    </div>
  );
}

export default App;
