// ESLint flat config —— 基础质量门禁的一部分（票 #01）。
//
// 设计约束：
// - 只 lint src/**（前端 TS/TSX）。服务端 .mjs 由 scripts/check-size.mjs 与
//   scripts/check-boundaries.mjs 覆盖，避免 ESLint 对 CommonJS/ESM 混合产生噪音。
// - 本仓当前无 CI（无 .github/），门禁落在 npm scripts：npm run lint。
// - 规则以"现有代码可通过"为起点：会大面积报错的规则先降为 warn 或 off。
// - max-lines 对 src/App.tsx 显式豁免，行数基线由 scripts/check-size.mjs 锁定，
//   拆除它的票是 #04 App.tsx 第一刀：外提纯逻辑与独立组件。

import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const IGNORES = [
  "node_modules/**",
  "dist/**",
  "dist-navigation-check/**",
  "backups/**",
  ".scratch/**",
  ".scratch-*/**",
  // Agent worktrees 自带一份 tsconfig.json，会被 typescript-eslint 当成第二个
  // TSConfigRootDir 候选，导致全仓解析报错；它不是本仓源码，一律不 lint。
  ".agents/**",
  ".release-staging*/**",
  "playwright-report/**",
  "test-results*/**",
  "data/**",
  "uploads/**",
  "_shots/**",
  "tests/**",
];

export default tseslint.config(
  { ignores: IGNORES },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.browser },
    },
    rules: {
      // 现状是 0 个 useCallback、大量 any 与宽泛类型；先不阻塞，逐步收紧。
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          args: "after-used",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrors: "none",
        },
      ],
      // 单文件规模上限：与 scripts/check-size.mjs 的 1200 行保持一致。
      "max-lines": ["error", { max: 1200, skipBlankLines: true, skipComments: false }],
      // 中文排版使用全角空格，no-irregular-whitespace 会大量误报，关闭。
      "no-irregular-whitespace": "off",
      // 现存小瑕疵（跨文件各 1 处），先降为 warn，不阻塞门禁：
      // - InventoryPanel.tsx:47 `\/` 多余转义
      // - UnpaidCostsPanel.tsx:281 `!!` 冗余布尔转换
      "no-useless-escape": "warn",
      "no-extra-boolean-cast": "warn",
      // App.tsx 的常量真值死代码块已删除（票「App.tsx 死代码块」）；规则保留 warn 作回归护栏。
      "no-constant-binary-expression": "warn",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    // App.tsx 在第三刀收口（#19）后压到 3000 行，这里设成同一上限的硬约束；
    // 后续刀继续下调时同步改 scripts/check-size.mjs 的 PER_FILE_LIMITS。
    files: ["src/App.tsx"],
    rules: {
      "max-lines": ["error", { max: 3000, skipBlankLines: true, skipComments: false }],
    },
  },
);
