import { getAppUrl } from "@/lib/copyLink";

/** 로그인 없이 보는 규칙 안내 경로(라우터 기준). App.tsx 라우트·vite.config.ts 서비스워커 허용 목록과 같아야 한다 */
export const RULES_GUIDE_PATH = "/rules";

/** 셸(BottomNav)이 location.state로 받아 규칙 안내를 여는 표시. 로그인한 회원이 /rules 링크로 들어온 경우다 */
export const OPEN_RULES_GUIDE_STATE = { openRulesGuide: true } as const;

export const isOpenRulesGuideState = (state: unknown): boolean =>
  typeof state === "object" &&
  state !== null &&
  (state as { openRulesGuide?: unknown }).openRulesGuide === true;

/** 복사할 규칙 안내 링크. 배포 base(GitHub Pages `/pkpkdupr/`)를 붙인 절대 주소다 */
export const getRulesGuideUrl = (origin?: string, baseUrl?: string): string =>
  getAppUrl(RULES_GUIDE_PATH, origin, baseUrl);
