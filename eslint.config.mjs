// ESLint flat config —— 基础质量门禁的一部分（票 #01）。
//
// 设计约束：
// - 覆盖三段：src/**（前端 TS/TSX）、tests/**（测试）、服务端 .mjs
//   （server.mjs + server/ + shared/，票 #03 接入）。
// - 关于服务端：在票 #03 之前这里写着「服务端 .mjs 已由 scripts/check-size.mjs 与
//   scripts/check-boundaries.mjs 覆盖」——这条注释是错的。那两个脚本一个只查行数、
//   一个只管 import 方向，都不检查未定义标识符，正是「调用未导入函数」的缺陷
//   存活 8 天而门禁全程绿灯的原因。服务端现在由两条独立检查覆盖：
//     · 本文件的服务端段 —— no-undef 为 error，未使用变量为 warn
//     · tsconfig.server.json（npm run typecheck:server）—— 非严格类型检查，
//       追未定义标识符、参数个数不符、明显类型冲突三类信号
//   两者分工不重叠，缺任一条都会漏掉一类问题。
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
  // tests/** 曾在此处被整体忽略（票 #04）。当时测试代码被当作「一次性的验证脚手架」，
  // 认为不值得投入配置成本；结果是测试里的未定义变量、未使用导入不会在门禁阶段暴露，
  // 缺陷只能在运行期才现形。现在纳入覆盖：测试代码同样是仓库的一部分，静态检查
  // 成本远低于一次误跑的调试成本。E2E 的执行时机不受影响——本仓裁决仍是
  // 「发布前必跑、不进门禁」，纳入 lint 只是静态检查，不是执行。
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
    // 测试目录：TS/TSX 与 src 前端同源，沿用同一套规则（含 max-lines 与 unused-vars）。
    // 语言环境取 node + browser 的并集，这是测试代码的真实运行环境：
    // - Vitest 用例本身跑在 Node 下（tests/unit 里直接 import server/*.mjs）；
    // - 但 tests/unit 的 .tsx 用 react-dom/server 静态渲染，个别用例在 DOM 垫片下
    //   调 getComputedStyle；
    // - tests/e2e 的 page.evaluate() 回调体是字符串化后送进浏览器执行的，里面用
    //   document / window / innerWidth 完全正确。
    // 只给 node 会把后两类全部误报成 no-undef。
    files: ["tests/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
        // lib.dom 里的 TS 类型名，运行期不存在值，但会出现在参数标注位置上
        // （如 `init?: RequestInit`）。globals.browser 只收运行期全局，不含它们，
        // 不补会被 no-undef 当成未定义变量误报。
        RequestInfo: "readonly",
        RequestInit: "readonly",
      },
    },
    rules: {
      // 与 src 段逐条对齐：同样的规则、同样的档位。
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          args: "after-used",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrors: "none",
          // 解构省略惯用法：`const { 要丢弃的字段, ...其余 } = obj`。
          // 被解构出来的那个名字本来就不打算使用，报未使用是误报。
          // 只在本段（tests）打开；src 段保持原样，不在本票范围内。
          ignoreRestSiblings: true,
        },
      ],
      "max-lines": ["error", { max: 1200, skipBlankLines: true, skipComments: false }],
      "no-irregular-whitespace": "off",
      "no-useless-escape": "warn",
      "no-extra-boolean-cast": "warn",
      "no-constant-binary-expression": "warn",
      // 测试目录没有类型检查兜底（tests 的 tsc 覆盖是独立票，本轮不做），
      // 而 tseslint.configs.recommended 默认把 no-undef 关掉、理由是「TS 会查」。
      // 这条前提在测试目录不成立：不打开它，测试里的未定义变量在门禁阶段无人发现。
      // 因此这里显式打开，作为本轮唯一真正新增的静态检查。
      "no-undef": "error",
    },
  },
  {
    // tests/unit 的 .tsx 用 react-dom/server 静态渲染组件，会间接调用 React 的 hooks；
    // 与 src 一样接上 react-hooks，让测试里的 hooks 误用同样能被发现。
    files: ["tests/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    // 测试脚手架 .mjs（如 tests/inventory-fixture.mjs）：Node ESM，用 node 全局变量。
    // 与 src 段不同，这里不接 tseslint——纯 .mjs 没有类型标注可用，
    // 用 js.configs.recommended 覆盖未定义变量与死导入即可。
    files: ["tests/**/*.mjs"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  {
    // 服务端 .mjs：Node ESM，用 node 全局变量。
    // 本段存在的理由是票 #03 的那个缺陷——「调用未导入函数」存活 8 天而门禁全绿。
    // 之前服务端不在任何静态检查范围内：check-size.mjs 只查行数、
    // check-boundaries.mjs 只管 import 方向，两者都不检查未定义标识符。
    //
    // 不接 tseslint：纯 .mjs 没有类型标注可用，类型那一路由 tsconfig.server.json
    // （npm run typecheck:server）独立负责，两者分工不重叠。
    files: ["server.mjs", "server/**/*.mjs", "shared/**/*.mjs"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      // recommended 默认就把 no-undef 设为 error；这里显式写出来，
      // 是因为它是本段存在的核心目的，不该依赖预设的隐含档位。
      "no-undef": "error",
      // 死导入 / 未使用变量：与 src、tests 两段同档位（warn），不阻塞门禁。
      "no-unused-vars": [
        "warn",
        {
          args: "after-used",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrors: "none",
          // 解构省略惯用法：`const { 要丢弃的字段, ...其余 } = obj`。
          // 被解构出来的名字本来就不打算使用，报未使用是误报。
          ignoreRestSiblings: true,
        },
      ],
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
