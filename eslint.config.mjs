import js from "@eslint/js";
import { fileURLToPath } from "node:url";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

// TS 파일은 typescript-eslint가 no-undef를 끄므로 실행 환경 전역은 JS 파일에만 준다.
export default defineConfig([
    includeIgnoreFile(fileURLToPath(new URL(".gitignore", import.meta.url))),
    {
        files: ["**/*.{js,mjs,cjs,ts,tsx}"],
        extends: [js.configs.recommended, tseslint.configs.recommended],
        languageOptions: {
            ecmaVersion: 2022,
        },
        rules: {
            // 밑줄로 시작하는 이름은 일부러 쓰지 않는 값(구조 분해로 필드 빼기, 자리 채우는 인자)이다.
            "@typescript-eslint/no-unused-vars": [
                "error",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                    caughtErrorsIgnorePattern: "^_",
                    destructuredArrayIgnorePattern: "^_",
                    ignoreRestSiblings: true,
                },
            ],
        },
    },
    {
        files: ["**/*.{js,mjs,cjs}"],
        ignores: ["apps/web/public/**"],
        languageOptions: {
            globals: globals.node,
        },
    },
    // 디자인 스냅샷 스크립트는 page.evaluate 안에서 브라우저 코드를 함께 쓴다.
    {
        files: ["scripts/design-snapshot/**/*.mjs"],
        languageOptions: {
            globals: globals.browser,
        },
    },
    {
        files: ["apps/web/public/**/*.js"],
        languageOptions: {
            globals: globals.serviceworker,
        },
    },
    {
        files: ["apps/web/**/*.{ts,tsx}", "apps/admin-web/**/*.{ts,tsx}"],
        extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
        rules: {
            // bulk suppressions는 error만 기록하므로, 기존 위반을 기록하고 새 위반을 막도록 error로 둔다.
            "react-hooks/exhaustive-deps": "error",
        },
    },
]);
