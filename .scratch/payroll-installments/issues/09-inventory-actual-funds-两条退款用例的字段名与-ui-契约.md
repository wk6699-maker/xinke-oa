<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: bug, ready-for-agent -->
<!-- DSH-IDEMPOTENCY-KEY: deck-3b357fc8-5989254 -->
<!-- DSH-CREATED: 2026-12-09T00:33:57.727Z -->
# 09: inventory-actual-funds 两条退款用例的字段名与 UI 契约漂移，在 232 上稳定失败

**What to build:** `:8` 客户退款**不该有**「确认资金收付」这一步（判定见下节，六条证据），用例的断言对象要改对：补上传附件越过必填校验，把「等弹窗」换成断言退款真的落库（`payments` 里出现 `inventoryRefund` 镜像、`refunds` 里出现该笔、弹窗不出现）。`:157` 供应商退款是**两处**偏差，不是一处：字段名 `本次付款金额`/`付款日期`/`付款方式` → `金额`/`日期`/`退款方式`（`方式` 那一格是自定义组件，不适用短名，见下），外加整条用例守的「确认资金收付 + 断线重试」语义在供应商退款路径上同样不存在，需一并改写。两条修完在 232 上 `npx playwright test tests/e2e/inventory-actual-funds.spec.ts` 4 passed。

**Blocked by:** None (can start immediately)

**Status:** resolved

## 目的

`tests/e2e/inventory-actual-funds.spec.ts` 的两条退款用例与当前 UI 契约不符，在 232 上稳定失败。它们是既有欠账，与工资笔级付款改造无关，但会持续污染 e2e 全量结果，需要单独修复。

## 现象

在 232 上跑 `tests/e2e/inventory-actual-funds.spec.ts`，稳定 2 passed / 2 failed：

```
✗ :8   customer refund resumes the same payment and mirrored receipt after refresh
✗ :157 supplier refund confirms accounts and resumes exactly once after lost response and refresh
2 failed / 2 passed (5.3m)
```

## 判定：`:8` 是**用例写错**，不是产品缺环节

票面原先要求「先判定该不该有这一步，该有就是产品缺环节、本票转产品改动」。判定结果：**不该有**。六条证据，按强度排列。

1. **UI 层从未挂载过该组件。** `git log -S"InventoryActualFunds" -- src/components/InventoryPanel.tsx` **零命中**；`git log -S"InventoryActualFunds" -- src/components/CustomerRefundManagement.tsx` 同样零命中。全仓 `InventoryActualFunds` 只有三处：定义 `src/components/InventoryActualFunds.tsx:20`、import `src/components/DailyExpensePayment.tsx:11`、唯一使用点 `src/components/DailyExpensePayment.tsx:72`（`scope="dailyExpense.pay"`）。退款路径自始未挂过。
2. **`InventoryActualFunds` 自己的 scope 类型里根本没有退款之外的暗示。** `src/services/inventoryActualRecovery.ts:8` 的 `ActualFundsTarget['type']` 虽含 `'refund.save' | 'supplierRefund.save'`，但 `readActualRecovery`/`writeActualRecovery`/`clearActualRecovery` 的**全部调用点**都在 `src/components/InventoryActualFunds.tsx`（第 37/67/76/81 行）——退款那两种 scope 只是类型上预留，没有任何 UI 走进去。
3. **前端退款命令从不携带 `funds`。** `src/components/InventoryPanel.tsx:865` 与 `src/components/CustomerRefundManagement.tsx:154` 的 `command(...)` 调用只传 `{ ...form, accountId }`，全 `src/` 里构造 `funds: { version, splits }` 的地方只有 `SupplierPaymentFunds.tsx:86`、`InventoryActualFunds.tsx:66`、`useCostDomain.ts:345` 三处，**退款不在其中**。
4. **后端明确把「不带 funds」当作合法主路径。** `server/inventory-funds-command.mjs:47` 的分流条件 `['refund.save','refund.edit'].includes(type) && Object.hasOwn(data,'accountId') && !financeWorkflow.enabled` 命中后，只校验账户 kind/method 一致与 `refund.date >= account.openingDate`、写 `executed.result.accountId`，**不 post 资金事件**。这是设计好的「非审批模式：登记退款 + 记账户归属，不即时入账」，不是漏写。
5. **`fundsPosted` 恒 false 是这套设计的正常态，不是缺陷。** `server/inventory.mjs:57` 的 `fundsPosted` 只认 `funds.events` 里 `sourceType === 'customerRefund' && sourceId === 'refund:' + id` 的事件；该事件只由资金入账写入。所以客户退款登记后显示「已退款·待核实」正是预期文案——**待核实**三个字就是留给「资金核实」入口的。
6. **事后入账路径是通的。** `server/funds-history.mjs:114` 为客户退款生成 `customerRefund` 待核实证据（`key = ["customerRefund","refund:<id>"]`），`mirrors` 由 `server/inventory.mjs:1109` 在 `refund.save` 时**自动写入**（`next.payments.push({ id: result.id, sourceId: result.id, inventoryRefund: true, ... })`），所以证据不会因 `refundMirrorInconsistent` 被拒；用户到「资金核实历史」页（`src/components/FundsHistory.tsx`）手动核实并入账即可。钱不丢，只是不在登记当刻入账。

**结论**：`:8` 守的语义（登记退款 → 弹资金收付 → 选账户 → 断线重试 → 只入账一次）是 `dailyExpense.pay` 那条链路的语义，被误抄到了客户退款上。**不是产品缺环节，不许转产品改动。**

### `:157` 供应商退款：两处偏差

- **字段名**：用例用 `本次付款金额`/`付款日期`/`付款方式`，`src/components/InventoryPanel.tsx:865` 实际渲染 `金额`/`日期`/`退款方式`/`备注`。**同一张表单里三种命名并存，规则不是「统一短名」**：
  - `金额`、`日期`、`备注` 走 `field(label, <input/>)`，`field`（`src/components/InventoryPanel.tsx:568`）的定义是
    ```ts
    const field = (label: string, content: React.ReactNode) => <label key={label}>{label}{React.isValidElement(content) ? React.cloneElement(content as React.ReactElement<{ 'aria-label'?: string }>, { 'aria-label': label }) : content}</label>;
    ```
    `cloneElement` 把 `aria-label` 盖成 `label`，原生 `<input>` 接收该属性，可访问名 = 短名。
  - **`方式` 那一格装的是自定义组件 `<PaymentAccountSelect label="退款方式" …/>`，可访问名是 `退款方式` 不是 `方式`。** 原因：`src/components/PaymentAccountSelect.tsx:10-13` 的 props 解构里**根本没有 `aria-label`**，它只认自己的 `label`，第 34 行渲染 `<select required aria-label={label}>`。`cloneElement` 塞进去的 `aria-label` 被组件丢弃。
  - **结论：`:157` 的字段名应改为 `金额` / `日期` / `退款方式`。** 票面首版写「改成 `退款方式`」是对的；本票 2026-12-09 曾一度被改成「`方式`」，依据是误把 `field()` 的 `cloneElement` 当成对所有子节点生效，忽略自定义组件会覆盖 props。实测 `getByLabel('方式')` 超时，已改回。**这是本票唯一一处判定被推翻又改回的地方，留作记录。**
- **语义**：`:157` 整条用例不只要字段名，还要「点登记 → 弹确认资金收付 → 选账户 → 断线重试 → 刷新重试 → `ledger.entries` 恰好 1 条」。但 `InventoryPanel.tsx:865` 的 onSubmit 是 `if (await command(...)) setRefund(null)`，成功只关弹窗，**不弹资金收付**；且 `supplierRefund.save` 在 `inventory-funds-command.mjs:47` 的分流里同样走「不 post 资金事件」分支。所以这条用例改完字段名仍会在等弹窗处超时。

## 已排除：不是本批改造引入的

三条证据：

1. **代码未变** —— `git diff 7e91c17..0fac4cf -- tests/e2e/inventory-actual-funds.spec.ts` 只有三个 hunk，全在 `@@ -225` 之后的 salary 用例内。`:8` 与 `:157` 两条用例源码逐字节未变。
2. **组件早于改造** —— 两个组件最后一次改动是 `73ca4e3`（2026-12-06 04:47），`git merge-base --is-ancestor 73ca4e3 7e91c17` 返回 YES，即早于工资改造起点 `7e91c17`（2026-12-08 23:33）。
3. **改造前在 232 上同样失败** —— 2026-12-09 把 `7e91c17` 用 `git archive` 导出到 232 的 `/tmp/base-e2e`，同机同浏览器跑同两条用例，结果**同样 2 failed**，失败点与文案一字不差。这是最硬的一条：同机器、同浏览器版本、只换代码版本。

三级对照全部 2 failed：`0ddad5d` 基线（本机）、`7e91c17` 改造前（本机 + 232）、`0fac4cf` 改造后（232）。

## 修复方向

- **`:8` 客户退款** —— 改断言对象，不改产品：
  1. 补附件越过 `CustomerRefundManagement.tsx:154` 的 `if (!form.attachments.length)` 必填校验（照 `tests/e2e/inventory.spec.ts:345` 的 `refund.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer })` 写法）。
  2. 删掉等 `确认资金收付` 弹窗、选 `收付账户1`、点 `确认收付`、断线重试、刷新重试的整段，替换为**正向断言退款真的落库**：`(await api.request('/api/state')).body.payload.payments` 中存在 `id === refund.id && inventoryRefund` 且 `amount === -<退款额>` 的镜像（对齐 `inventory.spec.ts:350` 的写法），以及 `payload.inventory.refunds` 中存在该笔。
  3. 断言弹窗**不出现**（`toHaveCount(0)`），与 `tests/e2e/inventory.spec.ts:348` 保持同一契约。
- **`:157` 供应商退款** —— 同性质改写：
  1. 字段名 `本次付款金额` → `金额`、`付款日期` → `日期`、`付款方式` → `退款方式`（`selectOption` 的对象不变）。
  2. 删掉 `确认资金收付` 弹窗相关的整段（选账户、金额回填、三个视口截图、断线重试、刷新重试、`requests` 长度断言、`ledger.entries` 断言），改为断言退款记录落库、`refunds` 中该笔存在、账户归属 `accountId` 正确。
  3. 若仍要保留「断线重试只入账一次」的幂等覆盖，**应移到 `dailyExpense.pay` 或 `supplierPayment` 那条确实走资金收付的链路上**，不要挂在不弹窗的退款路径上。
- **两条共同**：修完必须能在 232 上跑通，且不得为了变绿而放宽任何 `expect` 的强度——「断言退款落库」比「断言弹窗出现」弱，这是**语义纠正**不是放水，需在 close reason 里写清。

## 验收

- 在 232 上 `npx playwright test tests/e2e/inventory-actual-funds.spec.ts` 4 passed，`npm run gate` 全绿。
- `tests/e2e/inventory.spec.ts` 的 `:348`（客户退款不弹窗）与 `:86`（供应商付款弹窗）两条既有断言**不得改动**——它们与本次判定一致，是判定的旁证。
- 若实施中发现 `:8` 或 `:157` 的改写导致某条真实缺陷被掩盖，立即停下重新判定，不要继续改。

## 备注

本条从票 07「已知遗留二」转出。票 07 当时写了「已单独开票跟踪」，但实际未建票，现补上。

判定完成于 2026-12-09，证据见「判定」与「已排除」两节。

**判定修订记录（2026-12-09，实施阶段）**：票面曾把 `:157` 的字段名判为「改成 `方式`」，依据是 `field()` 的 `cloneElement` 会覆盖 `aria-label`。该判定**有误**：`field` 只对能接收 `aria-label` 的原生节点生效，`PaymentAccountSelect` 的 props 解构不含 `aria-label`，`cloneElement` 传入的值被丢弃，可访问名仍是它自己的 `label="退款方式"`。实施者按 `退款方式` 写并通过 232 实测后，票面已改回。教训：`cloneElement` 的 props 覆盖不是普适的，遇到自定义组件要读它的解构签名，不能只看外层包装。

## Comments

### local — 2026-12-09T02:28:39.263Z
实现完成并合入 main（merge commit `b7e29da`，含 `c04d2e3` 用例改写 + `515cf8e` 票面判定）。

**判定结论**：`:8` 客户退款**不该有**「确认资金收付」，是**用例写错**，不是产品缺环节。六条证据：① `git log -S"InventoryActualFunds"` 对 `InventoryPanel.tsx` 与 `CustomerRefundManagement.tsx` 双双零命中，组件全仓只在 `DailyExpensePayment.tsx:72` 使用（`scope="dailyExpense.pay"`）；② `inventoryActualRecovery.ts:8` 的退款 scope 只是类型预留，全部调用点都在 `InventoryActualFunds.tsx` 内部；③ 两个退款入口的 `command(...)` 只传 `{ ...form, accountId }`，从不带 `funds`；④ `server/inventory-funds-command.mjs:47` 把「不带 funds」当合法主路径，只校验账户一致性与期初日期、写 `accountId`，不 post 资金事件；⑤ `server/inventory.mjs:57` 的 `fundsPosted` 只认 funds events，「已退款·待核实」是设计正常态；⑥ `server/inventory.mjs:1109` 在 `refund.save` 时自动写入 `inventoryRefund` 镜像，`funds-history.mjs:114` 据此生成待核实证据，用户可在 `FundsHistory.tsx` 手动核实入账——钱不丢，只是不在登记当刻入账。

**改动**：仅 `tests/e2e/inventory-actual-funds.spec.ts`（+54/-75）。`:8` 补附件越过 `CustomerRefundManagement.tsx:154` 必填校验，删掉等弹窗/选账户/断线重试整段，改为断言退款落库（`/api/inventory` 的 `refunds` + `/api/state` 的 `inventoryRefund` 镜像）、弹窗 `toHaveCount(0)`、待核实态可删除并清镜像。`:157` 字段名 `本次付款金额`/`付款日期`/`付款方式` → `金额`/`日期`/`退款方式`，同样删掉弹窗整段、改为断言落库与 `received` 累加。

**`refund.delete` 从 400 改 200 的依据**：该分支（`server/inventory.mjs:1075-1083`）全程不产生 funds event；`protectReconciledFundsHistory`（`inventory-funds-command.mjs:82`）只在存在已核实事件时拦截，`funds-history.mjs:501-502` 的 `verified` 在无 `evidenceFingerprint` 时为空直接放行，`:517` 的 400 只在「该行此前可见、现在消失」时抛。用例里的退款是待核实态（`fundsPosted === false`），无 funds event，故 200 是真实契约；断言 400 反而会掩盖它。**这是语义纠正，不是放水**——原断言守的是「已入账不可删」，改写后守的是「待核实可删且删除同步清镜像」，两者都在守真实契约。

**字段名一处误判已订正**：票面曾判为 `方式`，依据是 `field()`（`InventoryPanel.tsx:568`）的 `cloneElement` 会覆盖 `aria-label`。实际 `PaymentAccountSelect.tsx:10-13` 的 props 解构**不含 `aria-label`**，`cloneElement` 传入值被丢弃，可访问名仍是它自己的 `label="退款方式"`。实施者实测 `getByLabel('方式')` 超时后按 `退款方式` 写通，票面已改回并留「判定修订记录」。教训：`cloneElement` 的 props 覆盖不普适，遇到自定义组件要读它的解构签名。

**验收**：
- 232 上 `npx playwright test tests/e2e/inventory-actual-funds.spec.ts` → **4 passed (45.9s)**；合并后对 main 复跑 → **4 passed (1.1m)**（`/tmp/t13-e2e` 与 `/tmp/t13-final`，node v22.13.0 / playwright 1.63.0 / chromium-1243）
- 本机 `npm run gate` EXIT=0：**196 文件 / 1385 通过 / 1 跳过**，check-size 350 文件、check-boundaries 326 文件、check-ui 通过、check-registry 238 用例
- `src/`、`server/`、`tests/e2e/inventory.spec.ts` 零改动

**遗留（另开票）**：`tests/e2e/inventory.spec.ts:348` 断言的是 `CustomerRefundManagement` 路径（`:347` 点 `保存退款`），不能证明 `InventoryPanel` 供应商退款不弹窗；`:86` 等弹窗的供应商付款段与 `:865` 实际行为也不符。属本次判定之外的既有漂移。

## 进度

- 进度：100%（2026-12-09T10:28:39+08:00）：已合入 main（b7e29da）：232 上 4 passed、gate 196/1385/1 全绿；判定与字段名修订已写进票面
- 进度：15%（2026-12-09T09:48:56+08:00）：判定完成：:8 为客户退款用例写错（非产品缺环节），:157 为字段名 + 语义两处偏差；票面已改写，派工 impl-c（t13）
- 进度：90%（2026-12-09T10:24:00+08:00）：impl-c 完成改写并在 232 实测 4 passed（45.9s）、本机 gate 196/1385/1 全绿；票面修正了 :157 字段名的错误判定（应为「退款方式」，因 PaymentAccountSelect 丢弃 cloneElement 传入的 aria-label）
