/**
 * 앱 경로(라우터 기준, 앞 슬래시 있어도 됨)를 배포 base(GitHub Pages `/pkpkdupr/`)를 붙인 절대 주소로 만든다.
 * 공유 링크(규칙 안내·세션)는 이 주소를 쓴다
 */
export const getAppUrl = (
  path: string,
  origin: string = window.location.origin,
  baseUrl: string = import.meta.env.BASE_URL,
): string =>
  new URL(`${baseUrl.replace(/\/?$/, "/")}${path.replace(/^\//, "")}`, origin).href;
