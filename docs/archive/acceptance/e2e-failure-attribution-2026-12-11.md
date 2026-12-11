# 232 全量 E2E 16 条失败归因

## 背景

2026-12-11 在 232 的 `/tmp/e2e-1211`（树 `1d1843f`）跑全量 Playwright，耗时 28.2 分钟，结果
**157 tests / 104 passed / 16 failed / 13 skipped / 24 did not run**。

产物留在 232 的 `/tmp/e2e-1211/test-results/`，16 个失败目录各含 `error-context.md`（多数带
`trace.zip`）。本文只做归因，不改代码。

**行号口径**：文中 `spec.ts:N` 一律指 Playwright 报告的 test 起始行（与失败日志对得上），
括号里的「断言 :M」是实际失败的那一行代码/断言。

24 条 `did not run` 全部来自 serial 传播：`funds-accounts.spec.ts` 20 个、`invoice-allocation.spec.ts`
18 个、`payroll-payments.spec.ts` 2 个是 serial，前序失败即跳过后续。它们不是独立失败，先修前序即可。

## 归因分组

16 条按根因分五组。**5 条是真缺陷（C 组 2 条窄屏布局 + D 组 3 条交互），11 条是用例落后于实现。**

### A 组：侧栏导航与文案漂移（5 条，2 个根因）

`src/components/AppSidebar.tsx` 里「客户收款提醒」(:52)、「客户利润分析」(:53)、「供应商往来统计」
(:54) 三项都在**总览**组（:50 的 `总览` 按钮 + `overviewExpanded` 的 `sub-nav`）下。「客户管理」组
（`clientsExpanded`）只渲染 `clientGroups` 与「暂无客户」。

| 用例 | 找什么 | 实际在哪 | 结论 |
| --- | --- | --- | --- |
| `cost-payments.spec.ts:251`（断言 :283） | 点「客户管理」后找「客户利润分析」 | 总览组 :53 | 兜底点错组，永远打不开 |
| `customer-returns.spec.ts:24`（断言 :45） | 点「财务管理」后找「客户收款提醒」 | 总览组 :52 | 找错组 |

第二个根因是「商品出库」这个名称。`src/services/inventoryNavigation.ts:8` 是
`['dispatch', '商品出库']`，而 `客户出库` 这个词在 `src/`、`server/`、`shared/` 中**一次都没出现过**
（只有 `tests/unit/dispatchPrint.spec.ts:8` 的 describe 名和三条 e2e 还在用它）。

| 用例 | 期望按钮名 |
| --- | --- |
| `purchaseProductPicker.spec.ts:22`（断言 :35） | `客户出库` |
| `purchaseProductPicker.spec.ts:121`（断言 :220） | `客户出库` |
| `purchaseSources.spec.ts:37`（断言 :48） | `客户出库` |

两个根因都早于本批：`git log -S"overviewExpanded" -- src/components/AppSidebar.tsx` 只命中
`d28df91`（2026-11-29，仓库首次全量跟踪）；232 上的基线树 `/tmp/base-684c15e` 的
`inventoryNavigation.ts:8` 已经是 `商品出库`。

**处置：改用例，不改实现。** 侧栏三项归属总览组是产品决定（总览页的入口），不是回归。

### B 组：用例与实现的口径不一致（3 条，各自独立）

**1. `cost-payments.spec.ts:680` —— 用例自身数字矛盾。**
`seed(prefix)`（:593-601）建三条成本 `[20, 30, 40]`，同 client 同 supplier，outstanding 恒为 90。
用例付款 `amount: 100`，`server/cost-payments.mjs:50` 判 `requested > outstanding` →
400「付款金额必须大于0且不能超过未付款金额」。用例期望 `[200, 409]`，实得 `[400, 400]`。

`git log -S` 溯源：`amount: 100` 是 `73ca4e3`（零风险优化与财务/台账 UI 统一批）引入的，
同一提交把 `splits: [{ amountMinor: 5000 }]` 改成了 `amountMinor: 10000`，但 `[20, 30, 40]` 的
seed 从 `d28df91` 起没动过。**73ca4e3 单方面改了用例、没同步 fixture。**

**2. `inventory.spec.ts:8`（断言 :75） —— 删除付款是否回滚已付金额。**
用例流程：采购 5000 挂账 → 付 1200 + 800（累计 2000）→ 删第一笔 → 建退货 5000 → 断言
「已冲抵」= `3000.00`、「供应商待退款」= `2000.00`。

实得 `4200.00`。因为 `server/inventory.mjs:992-994` 的 `supplierPayment.delete` 会把金额从
`supplierPaidAmount` 里扣回去：付 2000 删 1200 后 paid=800，退货 5000 冲抵
`min(5000, 5000-800) = 4200`，待退款 800。

用例按「删除不回滚」写的（3000 = 5000-2000）。**实现的回滚更符合直觉**——删了付款记录，
那笔钱就是没付。这条要用例改。

**3. `invoice-allocation.spec.ts:100`（断言 :118） —— 列序变更后 `.nth(7)` 不再是发票状态列。**
`locator('.invoice-document-table').nth(7)` 期望 `13%专票`，实得 `0`。`InvoiceLedger.tsx` 加过列，
按位置取列的写法失效。

**处置：第 1、2 条改用例；第 3 条改用例（改成按表头定位，不按列序）。**

### C 组：窄屏布局缺陷（2 条）+ 阈值过时（1 条）

两条已用失败截图目视确认是真缺陷，不是断言过严：

| 用例 | 断言 | 实得 | 截图证据 |
| --- | --- | --- | --- |
| `inventory-zoom-buttons.spec.ts:22`（断言 :41） | 按钮四边都在视口内 | false | 800×800 下工具栏只剩「筛选/搜索/全部供应商/全部付款状态/导出」，**「采购入库」主按钮整颗跑出视口** |
| `funds-accounts.spec.ts:540`（断言 :644） | 筛选统计时间 dialog `toBeInViewport` | viewport ratio 0（390×844） | 390×844 下点了「筛选」页面没有任何面板出现 |

两条都不只是「断言比实现严」：一条是主入口在 761–899 宽区间整颗不可见，另一条是筛选面板
整块落在视口下方。用户在那些宽度下确实点不到。

`inventory-zoom-buttons` 的根因是就地渲染的工具栏只有 760px 一个断点。实测（232 上同一元素）：

| 视口宽 | `flex-wrap` | 按钮 `right` | 是否溢出视口 |
| --- | --- | --- | --- |
| 1280 | `nowrap` | 1119 | 否 |
| 900 | `nowrap` | 871 | 否 |
| **800** | **`nowrap`** | **865** | **是（865 > 800）** |
| 760 | `wrap` | 498 | 否 |
| 600 | `wrap` | 488 | 否 |

**溢出区间是 761–899 宽。** 生效的规则是 `src/components/InventoryPanel.css:130`
`.supplier-accounting-header .inventory-toolbar { flex-wrap: nowrap; }`，到 :135 的
`@media (max-width: 760px)` 才切 wrap。

`:102` 的 `#purchase-page-tools .financial-toolbar { flex-wrap: nowrap; gap: 7px; }` 和 :126 的
`@media (max-width: 1100px)` 覆盖**不命中**这个工具栏——实测 `gap` 是 8px（`:130` 未设 gap，
落到 `:62` 的 `var(--ui-space-2)`），不是 :102 的 7px，直接证明 :102 没生效。原因是
`InventoryPanel.tsx:639` 的 `FinancialToolbar` 是 `standalone={false}`，就地渲染在
`.supplier-accounting-header` 内；`FinancialToolbar.tsx` 里只有 `standalone ? document.getElementById(targetId) : null`
才 portal 到 `#purchase-page-tools`。

对照其余页：`#product-page-tools`/`#supplier-page-tools`/`#dispatch-page-tools`/`#movement-page-tools`
等都有各自的 wrap 规则，唯独 purchase 的就地工具栏只有 760 一个断点，中间的 761–899 是空档。

`funds-accounts` 的根因在 `src/components/RecordFilter.css:14`：≤600px 时
`.dashboard-filter-wrap.record-filter { position: static; }`，下拉的 `position: absolute`
失去定位锚点，包含块退化成 initial containing block，`top: calc(100% + 8px)` 里的 `100%`
解析成**视口高度**。

实测（232 上 `getComputedStyle` + `getBoundingClientRect`，同一元素同一面板）：

| 视口 | `.dashboard-filter-wrap` 的 position | 下拉 `top` | 下拉 `rect.y` | 视口高 |
| --- | --- | --- | --- | --- |
| 1280×844 | `relative` | `48px` | 137 | 844 |
| 390×844 | `static` | `852px`（= 844 + 8） | **852** | 844 |

852 > 844，整个面板落在视口下方，所以 `toBeInViewport` 的 ratio 是 0——不是断言苛刻，
是面板真的在屏幕外。

**处置：这两条建票修布局（低）。** 不是「元素位置有争议」，是用户在那个宽度下确实点不到。

第三条 `cost-payments.spec.ts:755`（断言 :786；标题与工具栏间距 `< 120`，实得 144）不同：144 是标题行变长后
工具栏换行造成的，两元素并未重叠，**处置：改用例放宽阈值**，阈值 120 本身是拍出来的经验值。

### D 组：交互与错误路径（4 条，3 条要建票）

**1. `customer-returns.spec.ts:79`（断言 :97） —— 用例假设了一个不存在的「确认资金收付」步骤。**
`getByRole('dialog', { name: '确认资金收付' }).getByLabel('收付账户1')` 超时。

`InventoryActualFunds` 全仓唯一挂载点是 `src/components/DailyExpensePayment.tsx:72`
（`scope="dailyExpense.pay"`），客户退款路径确实不挂它。**但客户退款不需要它**：
`src/components/CustomerRefundManagement.tsx:154` 的 `refund.save` 提交时就把账户一起带上——
`command(form.id ? 'refund.edit' : 'refund.save', { ...form, accountId: paymentAccountId, … })`，
表单里的「退款方式」是 `PaymentAccountSelect`（:159），选完即得到 `accountId`。供应商退货同理
（`src/components/InventoryPanel.tsx:865` 先校验 `if (!refundAccountId) { setError('请选择退款账户'); }`
再提交 `accountId`）。

即退款在保存那一刻就已经记账，没有「保存后再确认收付」这一步。用例 `postRefund()`（:95-102）
是在等一个从未存在过的弹窗。**处置：改用例，删掉 `postRefund` 这一步。**

**2. `customer-refund-management.spec.ts:26`（断言 :96） —— 退款明细打不开，页面残留 `Invalid JSON`。**
期望 `待退款：90.00`，`getByRole('dialog', { name: '客户退款明细' })` 元素不存在；
页面快照末尾有裸文本 `Invalid JSON`。

`server/handlers/customer-receipts.mjs:50` 是
`respond().catch(() => send(res, 400, { error: 'Invalid JSON' }));`。`respond` 内部已有 catch 会把
普通错误转成 `{error: error.message}`，能走到这个兜底的只有「catch 之后再抛」的情形。真正的问题
是这个兜底把**任何**异常都伪装成「JSON 格式错误」，用户看到的 `Invalid JSON` 与真实原因无关，
排查时会被带偏。**要建票：把兜底改成记录真实异常并返回可诊断的错误码。**

**3. `customer-payment-editor.spec.ts:47`（断言 :88） —— 带附件保存未确认回款后弹窗不关。**
传 `receipt.txt` → 断言 link 可见（通过）→ 点「保存回款」→ `expect(modal).toHaveCount(0)` 失败，
`.payment-editor` 仍有 1 个元素，等满 5000ms。

弹窗不关说明 `closePaymentModal()` 没被调用，即 `savePayment` 走了 catch 分支。该用例的
`error-context.md` 没有页面快照段，看不到当时有没有 `role="alert"` 的错误文案。**要建票，
票面写明需要复现时抓 `paymentError` 的内容。**

**4. `cost-payments.spec.ts:410`（断言 :465） —— 同屏两个「修改付款记录」按钮。**
`strict mode violation: … resolved to 2 elements`（FK202612110001 ¥8、FK202612110002 ¥12）。

对用户来说这是真的困惑点：两行都在编辑态时，屏幕上并排两个同名按钮。**要建票，
但先定方向**——是限制同时只允许一行进入编辑态，还是给按钮加上单据号做区分。

### E 组：选择器过时（1 条）

`supplierSettlementTabs.spec.ts:326`（断言 :379）断言
`toolbar.locator('input[type="search"] + select').count()` 为 1，实得 0。

`src/components/SupplierSettlementDetails.tsx:90` 把搜索框包进了 `.search-wrap`：

```html
<div className="search-wrap"><Search /><input type="search" aria-label="搜索进销存" … /></div>
<select aria-label="状态筛选" …>
```

`input` 的相邻兄弟节点现在是 `.search-wrap` 的闭合标签位置，不再是 `select`。**处置：改用例。**

## 建票建议

**该建票（5 条）**

| 票 | 严重度 | 理由 |
| --- | --- | --- |
| `customer-receipts.mjs` 兜底把异常伪装成 `Invalid JSON` | 中 | 掩盖真实错误，阻碍排查 |
| 带附件保存未确认回款弹窗不关 | 中 | 用户以为没保存，会重复提交 |
| 800 宽下「采购入库」主按钮跑出视口（C1） | 低 | 用户点不到新建入口 |
| 390 宽下筛选面板落到视口外（C2） | 低 | 用户点了筛选看不到面板 |
| 同屏两个「修改付款记录」 | 低 | 观感问题，先定交互方向 |

**该改用例（11 条）**：A 组 5 条、B 组 3 条、C 组 1 条（`cost-payments:786`）、
D 组 1 条（`customer-returns:97`）、E 组 1 条。

## 与历史基线的对照

| 日期 | 树 | 结果 | 备注 |
| --- | --- | --- | --- |
| 2026-12-09 | `b592d54` | 87 passed / 22 failed / 13 skipped / 35 did not run | `/tmp/merge-verify` |
| 2026-12-09 | `7e91c17`（改造前对照） | 32 passed / 20 failed / 35 did not run | `/tmp/base-main`，失败清单归一化后与上一行 diff 为空 |
| 2026-12-11 | `684c15e`（本批之前 20 个提交） | 16 failed | `/tmp/base-1211-fails.log` |
| 2026-12-11 | `1d1843f` | 104 passed / 16 failed / 13 skipped / 24 did not run | `/tmp/e2e-1211` |

**不能用「全绿」当基线。** 232 上这份套件从 2026-12-09 起就有 20 条左右的既有欠账，
判定「本批有没有引入回归」要看失败清单的 diff，不是看通过率。

**本次失败清单逐条比对过，本批引入 0 条。** 在 `684c15e`（`1d1843f` 的祖先，本批全部改动之前）
上跑同一套全量，收口同样是 **16 failed**，且 16 条标题与本批逐条对应（`/tmp/base-1211-fails.log`
末尾的失败列表即该基线清单）。A、B、C、D、E 五组在本批之前都已存在。

顺带的差别只在 `did not run`：基线那次是 24 条之后的 serial 传播被截在别处，本批同样是 24 条，
说明 serial 链的起点未变。

## 关联

- 三级菜单票 `.scratch/funds-three-level-menu/issues/`（01–05，未开工）会动侧栏结构，
  A 组两条侧栏用例的修正应排在它们之后，避免改两遍。
- `docs/current-state.md` 的 E2E 段记录「发布前必跑」，本次数字需按该段口径补登。
