import { tryNativeShare } from "@/lib/shareImage";

/** 로그인 없이 보는 규칙 안내 경로(라우터 기준). App.tsx 라우트·vite.config.ts 서비스워커 허용 목록과 같아야 한다 */
export const RULES_GUIDE_PATH = "/rules";

/** 셸(BottomNav)이 location.state로 받아 규칙 안내를 여는 표시. 로그인한 회원이 /rules 링크로 들어온 경우다 */
export const OPEN_RULES_GUIDE_STATE = { openRulesGuide: true } as const;

export const isOpenRulesGuideState = (state: unknown): boolean =>
  typeof state === "object" &&
  state !== null &&
  (state as { openRulesGuide?: unknown }).openRulesGuide === true;

/** 공유할 규칙 안내 링크. 배포 base(GitHub Pages `/pkpkdupr/`)를 붙인 절대 주소다 */
export const getRulesGuideUrl = (
  origin: string = window.location.origin,
  baseUrl: string = import.meta.env.BASE_URL,
): string => new URL(`${baseUrl.replace(/\/?$/, "/")}rules`, origin).href;

export type RulesGuideShareResult = "shared" | "copied" | "canceled" | "failed";

/**
 * 규칙 안내 링크를 기기 공유 시트로 보낸다. 공유 시트가 없거나(PC 등) 공유가 거절되면 클립보드에 복사한다.
 * 사용자가 공유 시트를 닫으면 canceled다
 */
export const shareRulesGuideLink = async (
  title: string,
): Promise<RulesGuideShareResult> => {
  const url = getRulesGuideUrl();
  const shared = await tryNativeShare({ title, url });
  if (shared !== "unavailable") return shared;
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    // 클립보드가 없거나(비보안 주소 등) 권한이 거부됐다
    return "failed";
  }
};
