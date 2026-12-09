<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-3b357fc8-5989254 -->
<!-- DSH-CREATED: 2026-12-09T00:33:57.727Z -->
# 09: inventory-actual-funds 两条退款用例的字段名与 UI 契约漂移，在 232 上稳定失败

**What to build:** 先判定 `:8` 客户退款路径到底该不该有「确认资金收付」这一步——该有就是产品缺环节，本票转为产品改动；不该有则把用例断言对象改对（去掉等待 `InventoryActualFunds` 的部分，改断言退款明细真的落库）。`:157` 供应商退款是纯字段名对齐：`本次付款金额`/`付款日期`/`付款方式` → `金额`/`日期`/`退款方式`，按钮「登记」不变。两条修完在 232 上 `npx playwright test tests/e2e/inventory-actual-funds.spec.ts` 4 passed。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## 目的

`tests/e2e/inventory-actual-funds.spec.ts` 的两条退款用例与当前 UI 契约不符，在 232 上稳定失败。它们是既有欠账，与工资笔级付款改造无关，但会持续污染 e2e 全量结果，需要单独修复。

## 现象

在 232 上跑 `tests/e2e/inventory-actual-funds.spec.ts`，稳定 2 passed / 2 failed：

```
✗ :8   customer refund resumes the same payment and mirrored receipt after refresh
✗ :157 supplier refund confirms accounts and resumes exactly once after lost response and refresh
2 failed / 2 passed (5.3m)
```

## 根因（两条各不相同）

### `:8` 客户退款 —— 被附件必填拦下，弹窗根本不会出现

用例在「客户退款明细」弹窗填完金额、日期、方式后直接点「保存退款」，然后等「确认资金收付」弹窗。实际被 `src/components/CustomerRefundManagement.tsx:154` 的 `if (!form.attachments.length) { setError('请上传退款附件'); return; }` 拦下，`refund.save` 从未发出，`[role="alert"]` 输出「请上传退款附件」。

而且该路径压根不渲染 `InventoryActualFunds` —— 全仓 `grep "确认资金收付" src/` 只命中 `src/components/InventoryActualFunds.tsx:90`，其唯一使用点是 `src/components/DailyExpensePayment.tsx:72`（`scope="dailyExpense.pay"`）。客户退款走的是另一套组件，弹窗永远不会出现。

失败截图实证：`test-results/inventory-actual-funds-cus-.../test-failed-1.png`，页面停在「客户退款明细」弹窗，红条「请上传退款附件」，无任何「确认资金收付」。

### `:157` 供应商退款 —— 字段名与当前组件不符

用例定位的是 `本次付款金额` / `付款日期` / `付款方式`，`src/components/InventoryPanel.tsx:865` 实际渲染的是 `金额` / `日期` / `退款方式` / `备注`（按钮叫「登记」）。失败形态：

```
Error: locator.fill: Test timeout of 120000ms exceeded.
Call log:
  - waiting for getByRole('dialog', { name: '登记供应商退款到账', exact: true }).getByLabel('本次付款金额', { exact: true })
    at tests/e2e/inventory-actual-funds.spec.ts:188:52
```

DOM 快照 `ariaLabels` 为 `["关闭","金额","日期","退款方式","备注","退款附件"]`，`本次付款金额` / `付款日期` / `付款方式` 一个都不存在。

## 已排除：不是本批改造引入的

三条证据：

1. **代码未变** —— `git diff 7e91c17..0fac4cf -- tests/e2e/inventory-actual-funds.spec.ts` 只有三个 hunk，全在 `@@ -225` 之后的 salary 用例内。`:8` 与 `:157` 两条用例源码逐字节未变。
2. **组件早于改造** —— 两个组件最后一次改动是 `73ca4e3`（2026-12-06 04:47），`git merge-base --is-ancestor 73ca4e3 7e91c17` 返回 YES，即早于工资改造起点 `7e91c17`（2026-12-08 23:33）。
3. **改造前在 232 上同样失败** —— 2026-12-09 把 `7e91c17` 用 `git archive` 导出到 232 的 `/tmp/base-e2e`，同机同浏览器跑同两条用例，结果**同样 2 failed**，失败点与文案一字不差。这是最硬的一条：同机器、同浏览器版本、只换代码版本。

三级对照全部 2 failed：`0ddad5d` 基线（本机）、`7e91c17` 改造前（本机 + 232）、`0fac4cf` 改造后（232）。

## 修复方向

两条都要动，但性质不同，需要分别判断：

- `:8` —— 要么给用例补一个附件（`api.request('/api/uploads', ...)` 后 `setInputFiles`），要么这条用例守的语义在客户退款路径上根本不存在，应改写或删除。**先确认客户退款到底该不该有「确认资金收付」这一步**：如果该走，那是产品缺了资金收付环节（比用例问题严重）；如果不该走，用例的断言对象就错了。
- `:157` —— 纯字段名对齐，把 `本次付款金额`/`付款日期`/`付款方式` 改成 `金额`/`日期`/`退款方式`，按钮「登记」保持不变。

## 验收

- 在 232 上 `npx playwright test tests/e2e/inventory-actual-funds.spec.ts` 4 passed，`npm run gate` 全绿。
- 若判定 `:8` 是产品缺环节，则本票转为产品改动并重新评估范围，不要只改用例了事。

## 备注

本条从票 07「已知遗留二」转出。票 07 当时写了「已单独开票跟踪」，但实际未建票，现补上。

## 进度
