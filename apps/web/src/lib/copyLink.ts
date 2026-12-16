/** 링크 복사에 실패했을 때(클립보드가 없거나 거부) 토스트 문구 */
export const LINK_COPY_FAILED_MESSAGE = "링크를 복사하지 못했어요";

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
