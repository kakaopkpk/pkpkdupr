/**
 * 카카오 JavaScript SDK로 카카오톡 공유(`Kakao.Share.sendCustom`, 저장해 둔 메시지 템플릿)를 연다.
 * 키(`VITE_KAKAO_JS_KEY`)가 없는 빌드에서는 공유를 쓰지 않는다(공유 버튼을 숨김).
 * 앱·템플릿·도메인 설정은 docs/deploy.md "카카오톡 공유"가 기준이다.
 */

/** SDK 버전을 올리면 integrity도 그 파일의 sha384로 바꾼다 */
const KAKAO_SDK_URL = "https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js";
const KAKAO_SDK_INTEGRITY =
  "sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj";

export interface KakaoShareRequest {
  templateId: number;
  templateArgs: Record<string, string>;
}

interface KakaoSdk {
  init: (appKey: string) => void;
  isInitialized: () => boolean;
  Share: {
    sendCustom: (settings: KakaoShareRequest) => void;
  };
}

declare global {
  interface Window {
    Kakao?: KakaoSdk;
  }
}

const getKakaoJsKey = (): string | null =>
  import.meta.env.VITE_KAKAO_JS_KEY?.trim() || null;

/** 이 빌드가 카카오톡 공유를 쓸 수 있는지(키가 있는지) */
export const isKakaoShareAvailable = (): boolean => getKakaoJsKey() !== null;

let loadedSdk: KakaoSdk | null = null;
let loadingSdk: Promise<KakaoSdk> | null = null;

const initSdk = (key: string): KakaoSdk => {
  const kakao = window.Kakao;
  if (!kakao) throw new Error("Kakao SDK not found");
  if (!kakao.isInitialized()) kakao.init(key);
  loadedSdk = kakao;
  return kakao;
};

/**
 * SDK를 한 번만 불러와 초기화한다. 실패하면 다음 호출이 다시 시도한다.
 * 공유 버튼이 보일 때 미리 불러 둔다. 누른 뒤에 불러오면 iOS Safari가 사용자 동작이 끝난 것으로 보고 카카오톡을 열지 않을 수 있다
 */
export const loadKakaoSdk = (): Promise<KakaoSdk> => {
  const key = getKakaoJsKey();
  if (!key) return Promise.reject(new Error("VITE_KAKAO_JS_KEY is not set"));
  if (loadedSdk) return Promise.resolve(loadedSdk);
  if (loadingSdk) return loadingSdk;

  loadingSdk = new Promise<KakaoSdk>((resolve, reject) => {
    if (window.Kakao) {
      resolve(initSdk(key));
      return;
    }
    const script = document.createElement("script");
    script.src = KAKAO_SDK_URL;
    script.integrity = KAKAO_SDK_INTEGRITY;
    script.crossOrigin = "anonymous";
    script.async = true;
    script.onload = () => {
      try {
        resolve(initSdk(key));
      } catch (err) {
        reject(err);
      }
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("Kakao SDK load failed"));
    };
    document.head.appendChild(script);
  }).finally(() => {
    loadingSdk = null;
  });
  return loadingSdk;
};

/**
 * 카카오톡 공유를 연다. 열지 못하면(키 없음·SDK 로드 실패·SDK 오류) false.
 * SDK를 이미 불러 뒀으면 누른 동작 안에서 바로 부른다
 */
export const sendKakaoShare = async (request: KakaoShareRequest): Promise<boolean> => {
  try {
    const kakao = loadedSdk ?? (await loadKakaoSdk());
    kakao.Share.sendCustom(request);
    return true;
  } catch (err) {
    console.error("카카오톡 공유를 열지 못했어요.", err);
    return false;
  }
};
