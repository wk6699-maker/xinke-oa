# 04: 测试目录纳入 lint

Type: work
Status: resolved
Blocked by: none
Close reason: tests/ 已从 IGNORES 移除并新增 TS/TSX 与 MJS 两个配置段，测试目录 0 error / 0 warning；反向验证真做（探针文件报 no-undef，exit 1），探针已删；E2E 执行时机与门禁构成未变。已知遗留：①测试目录的类型检查仍未接入，161 个既有类型错误需先补声明文件再逐目录开严格项，另立票；②`tests` 段与 `src` 段的 `ignoreRestSiblings` 刻意不对称（`tests` 放过、`src` 报 error），将来 `src` 出现真·解构省略时两者行为会分叉，对齐需另立票，不要在本票成果上打补丁。

## What to build

测试代码同样被 ESLint 忽略列表排除，且没有任何注释解释原因。把测试目录纳入 lint 覆盖，让测试里的未定义变量、未使用导入在门禁阶段被发现。

本轮只做静态检查覆盖。类型检查对测试目录的接入属独立工作量（161 个类型错误的收敛需要先补声明文件、再逐目录开严格项），另立票处理。

**不动 E2E 的执行时机**——既有裁决为「发布前必跑、不进门禁」，本票不翻案。

## Acceptance criteria

- [x] 测试目录从 ESLint 忽略列表中移除
- [x] 新增覆盖测试目录 TS/TSX 文件的配置段，规则与前端对齐
- [x] 新增覆盖测试目录 MJS 文件的配置段，配 node 全局变量
- [x] 实测的 2 条既有告警清零，测试目录从第一天起就是 0 error / 0 warning
- [x] 反向验证：在某个测试文件里写一个未定义变量，lint 必须报 `no-undef`
- [x] E2E 的执行时机与门禁构成未改变
- [x] 门禁全绿

## Comments

### captain — 2026-12-08

**改动（3 个文件）**：`eslint.config.mjs`（+79/−1）、`tests/e2e/funds-accounts.spec.ts`（−1）、`tests/unit/rejectedPaymentDelete.spec.ts`（+1/−1）。

`eslint.config.mjs` 三处新增：
1. `IGNORES` 去掉 `"tests/**"` 并补注释说明以前排除与现在纳入的理由；
2. 新增 `tests/**/*.{ts,tsx}` 段，规则与 `src` 对齐，另配独立 `react-hooks` 段；
3. 新增 `tests/**/*.mjs` 段，配 `globals.node` 与 ESM 源类型。

`src` 段（42–78 行）**零改动**——`git diff` 中无 hunk 覆盖该区间。

**两条既有告警的清除方式（都是真死代码，不是压制规则）**：

```diff
--- a/tests/e2e/funds-accounts.spec.ts
+++ b/tests/e2e/funds-accounts.spec.ts
@@ -849,7 +849,6 @@
   await page.getByLabel('查看账户流水', { exact: true }).selectOption(from.id);
-  const ledger = page.getByRole('tabpanel', { name: '账户流水', exact: true });
   const summary = (label: string) => page.locator(...)
```

```diff
--- a/tests/unit/rejectedPaymentDelete.spec.ts
+++ b/tests/unit/rejectedPaymentDelete.spec.ts
@@ -1,6 +1,6 @@
-import { reconcileFundsHistory, fundsHistoryView, previewFundsHistory } from '../../server/funds-history.mjs';
+import { fundsHistoryView, previewFundsHistory } from '../../server/funds-history.mjs';
```

**反向验证（在 232 上真做，探针已删）**：

```
tests/unit/__lintprobe-gatedev.mjs
  2:10  error  'anotherUndefinedInProbe' is not defined  no-undef
tests/unit/__lintprobe-gatedev.spec.ts
  5:17  error  'undefinedVariableInProbe' is not defined  no-undef

✖ 2 problems (2 errors, 0 warnings)   [RED exit: 1]
```

删掉探针后复跑恢复零输出。

**E2E 执行时机未变的证据**：`npm run gate` 的实际脚本串为
```
eslint . && tsc -b && vitest run tests/unit --pool=threads --maxWorkers=2 && check-size && check-boundaries && check-ui
```
`/playwright/i.test(gate) === false`；`git diff --stat` 中无 `package.json`，本票未改门禁构成。

**门禁**：232 上 `npm run gate` 退出码 0 —— 167 文件 / 925 项通过 + 1 跳过 / check-size 329 / check-boundaries 308 / check-ui 通过；本机同样 exit 0。

### 决策记录：`ignoreRestSiblings` 的刻意不对称

`no-unused-vars` 的最终生效值：

| 段 | `args` | `argsIgnorePattern` | `varsIgnorePattern` | `caughtErrors` | `ignoreRestSiblings` |
|---|---|---|---|---|---|
| `src` | `after-used` | `^_` | `^_` | `none` | **未开启** |
| `tests` | `after-used` | `^_` | `^_` | `none` | **`true`** |

**为什么只给 tests 开**：tests 里有 6 条告警来自「解构取剩余」的惯用法——`const { 某个字段, ...其余 } = obj`，被摘出的字段只为排除、本就不使用。这是测试里表达「去掉这个字段再看」的标准写法，开 `ignoreRestSiblings` 是让规则理解这个意图，不是压制告警。涉及位置：

- `tests/unit/customerRefunds.spec.ts:49` `const { expectedPaymentDate, ...legacyLine } = data.lines[0];`
- `tests/unit/inventoryRegression.spec.ts:124` `const { supplierPaymentStatus, ...withoutStatus } = edited;`
- `tests/unit/purchasePaymentAccount.spec.ts:129` 与 `:136`（各摘 1 个）

**为什么 src 不开**：本票不扩范围。

**但必须写明这个不对称的代价**：`src/` 里现有 3 处解构省略，全都因为变量被真的使用而没触发——`src/App.tsx:669` 的 `password`（`:671` `if (password)` 使用）、`src/components/FundsAccounts.tsx:36` 的 `openingBalanceMinor`（`:37` `fundsMinorToDecimal(openingBalanceMinor)` 使用）、`src/hooks/usePermissionAdminDomain.ts:199` 的 `password`（`:202`、`:221` 使用）。**所以 src 段只是「恰好」没有触发，不是「设计上不会」遇到。**

将来 `src` 里一旦出现真·解构省略，`src` 段会报 error 而 `tests` 段静默放过——这是刻意的不对称，理由是「不在本票范围内」。**若后续要对齐，需另立票**，不要在本票的成果上打补丁。
