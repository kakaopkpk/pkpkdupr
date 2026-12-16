/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_FUNCTION_REGION?: string;
  /** 카카오 JavaScript 키(카카오톡 공유). 없으면 공유 아이콘을 숨긴다 */
  readonly VITE_KAKAO_JS_KEY?: string;
}
