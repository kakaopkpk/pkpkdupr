/** 링크 복사에 실패했을 때(클립보드가 없거나 거부) 토스트 문구 */
export const LINK_COPY_FAILED_MESSAGE = "링크를 복사하지 못했어요";

/**
 * 앱 경로(라우터 기준, 앞 슬래시 있어도 됨)를 배포 base(GitHub Pages `/pkpkdupr/`)를 붙인 절대 주소로 만든다.
 * 공유 링크는 이 주소를 쓴다
 */
export const getAppUrl = (
  path: string,
  origin: string = window.location.origin,
  baseUrl: string = import.meta.env.BASE_URL,
): string =>
  new URL(`${baseUrl.replace(/\/?$/, "/")}${path.replace(/^\//, "")}`, origin).href;

/**
 * 링크를 클립보드에 복사한다. 기기 공유 시트는 열지 않는다.
 * 클립보드가 없거나(비보안 주소 등) 권한이 거부되면 false다
 */
export const copyLink = async (url: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
};
