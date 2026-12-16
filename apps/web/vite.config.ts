import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";

const configDir = path.dirname(fileURLToPath(import.meta.url));

/** 배포 하위 경로(예: GitHub Pages `/pkpkdupr/`). 앞뒤 `/`를 보장하고, 없으면 `/`. */
const normalizeBasePath = (value: string | undefined) => {
  const trimmed = value?.trim().replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}/` : "/";
};

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);

/**
 * 링크 미리보기(og:url·og:image)에 쓰는 사이트 절대 주소. 끝은 `/`다.
 * 미리보기 수집기는 상대 주소를 읽지 못해 Pages 빌드가 `VITE_SITE_URL`(origin + base)로 넘긴다
 * (`scripts/pages/assemble.sh`). 없으면 로컬 dev 주소다.
 */
const siteUrl = (() => {
  const value = process.env.VITE_SITE_URL?.trim();
  if (!value) return `http://localhost:8080${basePath}`;
  return value.endsWith("/") ? value : `${value}/`;
})();

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// admin-web은 같은 Pages 사이트의 `<base>admin/`에 배포된다. web 서비스워커 scope 안이므로
// 이 경로의 탐색 요청을 web index.html로 가로채지 않도록 navigateFallback에서 뺀다.
const adminPathPattern = new RegExp(`^${escapeRegExp(basePath)}admin(?:/|$)`);

const fallbackAppVersion =
  (
    JSON.parse(
      readFileSync(new URL("./package.json", import.meta.url), "utf8"),
    ) as {
      version?: string;
    }
  ).version ?? "0.0.0";

const appVersion = (() => {
  const envVersion = process.env.VITE_APP_VERSION?.trim();
  if (envVersion) return envVersion;
  try {
    return execSync("git describe --tags --abbrev=0", {
      cwd: configDir,
      encoding: "utf8",
    }).trim();
  } catch {
    return fallbackAppVersion;
  }
})();

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  base: basePath,
  plugins: [
    {
      // index.html의 `__SITE_URL__`을 사이트 절대 주소로 바꾼다(링크 미리보기 og 태그).
      name: "pkpkdupr-site-url",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replaceAll("__SITE_URL__", siteUrl),
      },
    },
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      injectRegister: "auto",
      devOptions: {
        enabled: true,
        navigateFallback: `${basePath}index.html`,
        navigateFallbackAllowlist: [
          new RegExp(`^${escapeRegExp(basePath)}$`),
          new RegExp(`^${escapeRegExp(basePath)}login$`),
          new RegExp(`^${escapeRegExp(basePath)}force-change-password$`),
          new RegExp(`^${escapeRegExp(basePath)}rules$`),
          new RegExp(`^${escapeRegExp(basePath)}sessions/[^/]+$`),
        ],
      },
      includeAssets: [
        "favicon-v3.png",
        "pwa-192x192-v3.png",
        "pwa-512x512-v3.png",
        "pwa-maskable-512x512-v3.png",
      ],
      manifest: {
        name: "pkpkdupr",
        short_name: "pkpkdupr",
        description: "Pickleball Rating match and member app",
        id: basePath,
        lang: "ko",
        start_url: basePath,
        scope: basePath,
        display: "standalone",
        background_color: "#f3f5f9",
        theme_color: "#f3f5f9",
        icons: [
          {
            src: `${basePath}pwa-192x192-v3.png`,
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: `${basePath}pwa-512x512-v3.png`,
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: `${basePath}pwa-maskable-512x512-v3.png`,
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        inlineWorkboxRuntime: true,
        importScripts: [`${basePath}cleanup-outdated-caches.js`],
        globPatterns: ["**/*.{js,css,html,ico,png,jpg,svg,webmanifest}"],
        // 링크 미리보기 이미지는 수집기만 받으므로 앱 설치 때 내려받지 않는다.
        globIgnores: ["**/og-image-*.png"],
        navigateFallback: `${basePath}index.html`,
        navigateFallbackDenylist: [/^\/api\//, adminPathPattern],
        runtimeCaching: [
          {
            urlPattern:
              /^https:\/\/cdn\.jsdelivr\.net\/gh\/orioncactus\/pretendard(?:@[^/]+)?\/dist\/web\/.+\.(?:css|woff2?)$/,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "pkpkdupr-pretendard-v1",
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 365 * 24 * 60 * 60,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Barlow Condensed(숫자 폰트): CSS는 fonts.googleapis.com, 글꼴 파일은 fonts.gstatic.com에서 받는다.
            urlPattern:
              /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.+$/,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "pkpkdupr-barlow-v1",
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 365 * 24 * 60 * 60,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // 화면 <img>(no-cors)만 캐시한다. 공유 이미지가 crossOrigin(cors)으로 같은 사진을 부를 때
            // 캐시된 opaque 응답을 돌려주면 로드가 실패하므로, cors 요청은 브라우저 HTTP 캐시·네트워크로 보낸다.
            // workbox가 함수를 문자열로 옮겨 서비스 워커에 넣으므로 바깥 변수를 참조하지 않는다.
            urlPattern: ({ url, request }) =>
              request.mode !== "cors" &&
              /^\/storage\/v1\/object\/public\/avatars\/.+$/.test(url.pathname),
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "pkpkdupr-avatar-v1",
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 30 * 24 * 60 * 60,
              },
              // Storage는 다른 origin이라 crossorigin 없는 <img> 요청의 응답이 opaque(status 0)로 온다.
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@pkpkdupr/shared": path.resolve(__dirname, "../../packages/shared/src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 8080,
    proxy: {
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
});
