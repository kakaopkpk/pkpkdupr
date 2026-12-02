import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
    globalIgnores([
        "**/dist/",
        "**/dev-dist/",
        "**/.pages-dist/",
        "**/.design-snapshots/",
        ".claude/",
        ".playwright-mcp/",
        "tmp/",
    ]),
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
    // api·db 서버 코드, 빌드·운영 스크립트, 설정 파일은 Node에서 돈다.
    {
        files: [
            "apps/api/**/*.{js,mjs,ts}",
            "packages/db/**/*.ts",
            "scripts/**/*.{js,mjs}",
            "**/*.config.{js,mjs,ts}",
        ],
        languageOptions: {
            globals: globals.node,
        },
    },
    // 디자인 스냅샷 스크립트는 page.evaluate 안에서 브라우저 코드를 함께 쓴다.
    {
        files: ["scripts/design-snapshot/**/*.mjs"],
        languageOptions: {
            globals: { ...globals.node, ...globals.browser },
        },
    },
    {
        files: ["apps/web/public/**/*.js"],
        languageOptions: {
            globals: globals.serviceworker,
        },
    },
    // Edge Function 진입점은 Deno에서 돈다.
    {
        files: ["supabase/functions/**/*.ts"],
        languageOptions: {
            globals: { ...globals.node, Deno: "readonly", EdgeRuntime: "readonly" },
        },
    },
    {
        files: ["apps/web/**/*.{ts,tsx}", "apps/admin-web/**/*.{ts,tsx}"],
        ignores: ["**/*.config.ts"],
        extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
        languageOptions: {
            globals: globals.browser,
        },
        rules: {
            // 경고도 lint 실패로 다룬다(--max-warnings 0). 기존 위반은 eslint-suppressions.json에 기록한다.
            "react-hooks/exhaustive-deps": "error",
        },
    },
]);
