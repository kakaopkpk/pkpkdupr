/** 홈 화면에 추가한 앱(standalone 등)으로 열렸는지 */
export const isStandaloneDisplay = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  window.matchMedia("(display-mode: fullscreen)").matches ||
  window.matchMedia("(display-mode: minimal-ui)").matches ||
  ("standalone" in window.navigator &&
    Boolean(
      (window.navigator as Navigator & { standalone?: boolean }).standalone,
    ));

/** iPhone·iPad(데스크톱 UA로 보이는 iPadOS 포함) */
export const isIosLike = () =>
  /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
  (window.navigator.platform === "MacIntel" &&
    window.navigator.maxTouchPoints > 1);

export const isAndroidLike = () => /android/i.test(window.navigator.userAgent);

/** 홈 화면 추가 안내 대상인 모바일(iOS·Android) */
export const isMobileInstallTarget = () => isIosLike() || isAndroidLike();
