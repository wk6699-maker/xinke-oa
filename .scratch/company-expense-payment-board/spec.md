<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-TITLE: 公司费用付款管理：财务管理下的付款板块与录入/付款分工 -->
<!-- DSH-STATUS: closed -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-IDEMPOTENCY-KEY: deck-d4bb9e44-5991221 -->
<!-- DSH-CREATED: 2026-12-15T20:27:57.788Z -->

## Problem Statement

**录入与付款仍然搅在同一个入口里。** 导航重组（票 01–06 已合入 main）之后，日常费用与工资的「录入管理」都在公司台账组的「公司费用管理」里，但「登记付款」也还在那里：日常费用列表的每行带着「登记付款」按钮，录入弹窗里还有付款状态与付款账户选择；「工资记录」页签也在台账组里，只有它带登记工资付款。结果是同一个页签既管账又管钱，台账人员看到的界面里塞着付款操作，财务人员要登记付款得进台账组的页面，而「公司费用付款管理」这个名字在导航重组之后已经不再出现在侧栏。

**财务组缺少一个专门登记付款的板块。** 财务管理组现在有五项：资金账户管理、退款管理、借款还款管理、供应商采购结算、客户零星付款管理。日常费用与工资的付款没有落点，资金核实点「来源编号」时也只能跳回台账组。

**日常费用保存被付款权限绑住。** `server/daily-expense-payments.mjs:41-43` 保存日常费用要求 `dailyExpenses + dailyExpenseCreate/Edit + dailyExpensePay` 三个键全部具备。录入归台账、付款归财务之后，只有台账权限的人无法保存费用，分工在服务端就被权限卡死。

**日常费用录入界面带着付款与附件负担。** 添加日常费用弹窗有「付款状态」下拉（已付款还要选付款账户）和附件上传；列表有附件列。附件功能界面整体下掉、历史附件保留不迁移不删除，录入界面才能只关心费用本身。

## Solution

在财务管理组新增二级板块「公司费用付款管理」，专门承接日常费用与工资的登记付款；公司台账组的「公司费用管理」只负责录入与管理。

**财务组顺序（六项）**：退款管理、资金账户管理、借款还款管理、供应商采购结算、客户零星付款管理、公司费用付款管理。只做两处调整：资金账户管理与退款管理互换位置，新板块排在客户零星付款管理之后。

**新板块形态**：照资金账户管理 / 退款管理的外壳与页签行，下放两个页签「日常费用登记付款」「工资登记付款」，默认停在有权限的第一个。入口对拥有 `dailyExpensePay` 或 `payrollPay` 任一权限键的账号可见，两个页签分别按 `dailyExpensePay` / `payrollPay` 显示；不新增权限键，权限树与存量授权不动。

**分工**：

| 板块 | 页签 | 负责 | 操作 |
| --- | --- | --- | --- |
| 公司费用管理（台账组） | 日常费用、工资管理 | 录入与管理 | 新建、编辑、删除、导入、费用类型、报销人；**不再有登记付款** |
| 公司费用付款管理（财务组） | 日常费用登记付款 | 登记日常费用付款 | 只保留「登记付款」；显示全部日常费用与现有筛选 |
| 公司费用付款管理（财务组） | 工资登记付款 | 登记工资付款 | 原「工资记录」页签整体搬迁，口径不变 |

**日常费用保存与付款权限解耦**：`saveDailyExpenseForReview` 不再要求 `dailyExpensePay`（只留 `dailyExpenses + dailyExpenseCreate/Edit`）；登记付款仍要求 `dailyExpenses + dailyExpensePay`。前端日常费用弹窗去掉付款状态与付款账户、附件上传，保存时新建一律 `payment: null`；编辑时保持原有付款状态与账户（已有明细带原账户与方式），不再产生新的首笔付款。

**日常费用列表去附件列**；附件界面整体下掉，历史附件数据保留不迁移不删除。

**工资记录页签搬迁**：台账组「公司费用管理」删除「工资记录」页签，只保留「日常费用」「工资管理」两个页签；`CompanyPayrollSummary` 原样搬进新板块「工资登记付款」页签，组件、口径、来源筛选与清除都不改。

**资金核实来源跳转改落点**：`payrollPayment` → 财务组「公司费用付款管理」的「工资登记付款」页签；`dailyExpensePayment` → 同板块「日常费用登记付款」页签。保留来源筛选与清除，台账组不再接收付款来源。

## User Stories

### 侧栏与导航
1. 有 `dailyExpensePay` 或 `payrollPay` 任一权限的账号，在财务管理组看到「公司费用付款管理」，排在「客户零星付款管理」之后。
2. 财务管理组二级顺序是：退款管理、资金账户管理、借款还款管理、供应商采购结算、客户零星付款管理、公司费用付款管理。
3. 两个付款权限都没有的账号看不到新板块，也看不到财务管理组（如果它没有其他财务权限）。
4. 点「公司费用付款管理」进入板块，看到「日常费用登记付款」「工资登记付款」两个页签；只拥有其中一个付款权限时只看到对应页签，并默认停在它上面。
5. 刷新页面、前进后退后仍停在新板块与原来的页签；旧持久化值（含旧 `companyExpenseTab='payrollRecords'`）升级后落到确定的位置，不白屏。
6. 页面标题显示「公司费用付款管理」。

### 日常费用登记付款页签
7. 页签显示全部日常费用（未付款、部分付款、已付清），复用现有日期范围、费用类型、报销人筛选与搜索。
8. 列表保留付款三列（已付金额、待付金额、付款状态）；已付清行不显示「登记付款」按钮。
9. 只有「登记付款」操作；没有新建、编辑、删除、导入、费用类型管理、报销人管理入口。
10. 登记付款弹窗与流程与现在一致；保存后刷新列表。

### 工资登记付款页签
11. 显示原「工资记录」页签的全部内容：两张卡（工资费用、已发放工资）、六列表格、月份区间与状态筛选、来源筛选与清除。
12. 可登记工资付款，弹窗形态与口径不变。
13. 台账组「公司费用管理」不再有「工资记录」页签。

### 公司费用管理（台账组）
14. 日常费用页签仍显示全部记录，但不再有「登记付款」按钮；新建、编辑、删除、导入、费用类型、报销人管理保持原样。
15. 添加日常费用弹窗没有「付款状态」下拉与「日常费用付款账户」选择，也没有附件上传；保存后的费用无付款明细。
16. 编辑日常费用不改变原有付款状态；已登记付款的费用仍按既有守卫拒绝直接修改。
17. 日常费用列表没有附件列。

### 权限与保存
18. 只有 `dailyExpenses + dailyExpenseCreate/Edit`、没有 `dailyExpensePay` 的账号可以保存日常费用。
19. 登记日常费用付款仍要求 `dailyExpenses + dailyExpensePay`；登记工资付款仍要求 `payroll + payrollPay`。
20. 不新增权限键，权限树与存量授权不变。

### 来源跳转
21. 从资金核实点工资付款来源编号，落到财务组「公司费用付款管理」的「工资登记付款」页签，并只显示该条来源。
22. 从资金核实点日常费用付款来源编号，落到同板块「日常费用登记付款」页签，保留搜索/筛选清空与来源筛选。
23. 两个来源跳转都保留清除来源的入口；无对应付款权限时拒绝跳转并提示。

## Implementation Decisions

### 新板块的导航值
- 新增 `FinancialView` 值 `expensePayments`（不叫 `companyExpensePayments`：该值是旧持久值的迁移来源，已被台账组 `companyExpenseView` 占用，复用会与旧值迁移冲突）。
- `App` 增加 `expensePaymentTab: 'daily' | 'payroll'` 状态，默认由权限决定：有 `dailyExpensePay` 用 `daily`，否则 `payroll`；写入导航快照，读回时收敛到白名单。
- `pageAccess.ts`：`canStayOnFinancialView('expensePayments')` 判 `canAccess('dailyExpensePay') || canAccess('payrollPay')`；`preferredPage` / `resolvePageFallback` 在有付款权限且没有其他更高优先落点时落 `financial + expensePayments`；回退目标带页签。
- `App.tsx` 的 `canViewFinancial` 加上付款权限并集，否则只有付款键的账号看不到财务组。
- `pageTitles.ts` 增加「公司费用付款管理」标题分支。
- `appBootstrap.ts`：旧快照 `companyExpenseTab === 'payrollRecords'` 迁到新板块 `expensePayments` 的工资页签（无权限时走正常回退）；新板块页签写入快照。

### 新板块组件
- 新建 `src/components/CompanyExpensePaymentPage.tsx`（或等价命名），外壳复用 `.funds-tabs-row` / `.funds-page-tabs` 页签行，`role="tablist"` + `role="tab"`，两页签「日常费用登记付款」「工资登记付款」，按权限过滤可见页签。
- 日常费用登记付款页签复用 `DailyExpensesPanel`（或抽出一个只读+付款变体），传入操作开关：`canPay` 按 `dailyExpensePay && role !== '查看者'`，`canCreate/canEdit/canDelete/exportEnabled/canManageExpenseTypes/canManageReimbursers` 全为 false，`hideAttachments` 为 true。
- 工资登记付款页签直接渲染 `CompanyPayrollSummary` + 外层折叠面板，数据来源与现在 `CompanyExpensePage` 的 `payrollRecords` 分支相同。

### 日常费用界面
- `DailyExpenseTable`：附件列按 `hideAttachments`（或直接全局去掉附件列，台账组与新板块都不显示）去掉；操作列按 `permissions.pay/edit/delete` 分别显示，已付清行不显示登记付款。
- `DailyExpenseModal`：去掉「付款状态」下拉与「日常费用付款账户」选择、附件上传区；`dailyExpensePaymentDraft.ts` 新建一律返回 `payment: null`，编辑保持原逻辑（有明细带原账户与方式，无明细 `payment: null`）；相关 props 与 state 清理，`canPay` 不再传入。
- `server/daily-expense-payments.mjs`：`saveDailyExpenseForReview` 权限数组去掉 `dailyExpensePay`；`firstPayment` 保留以兼容旧调用方与历史数据，前端不再走 paid 分支。
- 附件：界面入口（上传、列表列）整体下掉；`attachments` 字段与历史数据保留不迁移不删除；保存时传空数组或原样保留？**新建不传附件；编辑保持原有附件原样**，不删除历史附件。

### 权限与守卫
- 权限树不改：`dailyExpensePay` 仍是 `dailyExpenses` 子权限、`payrollPay` 仍是 `payroll` 子权限。
- 页签可见性只看付款键；服务端登记付款仍校验父键（`dailyExpenses` / `payroll`），权限联动保证拥有付款键的人有父键。
- 来源跳转准入：`payrollPayment` 要求 `canAccess('payroll') && canAccess('payrollPay')`；`dailyExpensePayment` 要求 `canAccess('dailyExpenses') && canAccess('dailyExpensePay')`，且目标费用存在。

### 文档
- `docs/module-boundaries.md` 若涉及新模块层级变化，同提交更新；`docs/current-state.md` 门禁基线按实测数字更新；相关术语表如有「公司费用付款管理」条目一并同步。

## Testing Decisions

### 接缝
- 导航与权限：`pageAccess`、`appBootstrap`、`AppSidebar` 的单元测试；侧栏顺序与可见性用组件测试断言 DOM 顺序。
- 页面：新板块组件渲染测试（页签过滤、默认页签、日常费用页签按钮集合、工资页签内容）。
- 日常费用：`DailyExpenseTable` / `DailyExpenseModal` / `dailyExpensePaymentDraft` 单元测试；服务端 `saveDailyExpenseForReview` 权限测试（无 `dailyExpensePay` 可保存、登记付款仍需该键）。
- 来源跳转：`pageHandlers` 单元测试断言落点变为 `financial + expensePayments` 与对应页签。
- 端到端：232 上跑既有导航、公司费用、日常费用、工资付款用例，必要时更新断言。

### 要更新的既有用例（按实现时核对）
- `tests/unit/companyExpensePaymentsPage.spec.tsx`（三页签 → 两页签）
- `tests/unit/companyExpensePayrollTab.spec.tsx`（工资记录页签不再在台账组）
- `tests/unit/dailyExpensePaymentMode.spec.tsx`、`dailyExpensePaymentChainApi.spec.ts`、`dailyExpenseFundsApi.spec.ts`、`dailyExpensePaymentView.spec.tsx`
- `tests/unit/fundsSource.spec.ts`、`tests/unit/financeApprovalNavigation.spec.tsx`
- `tests/e2e/navigation-reorg.spec.ts`、`tests/e2e/company-expense-payments.spec.ts`、`tests/e2e/daily-expense-toolbar.spec.ts`、`tests/e2e/payroll-payments.spec.ts`、`tests/e2e/payroll.spec.ts`、`tests/e2e/mobile-layout.spec.ts`
- 权限相关：`tests/unit/fundsSectionPermissions.spec.tsx`

### 不测什么
- 不测历史附件数据的展示（界面已下掉）；不测权限树迁移（未改）。

## Out of Scope

- 工资管理（录入、编辑、导入、导出、打印）不搬迁，仍留台账组。
- 不改付款状态派生逻辑、付款弹窗字段、资金核实与撤销流程。
- 不删除或迁移历史附件数据。
- 不改权限树与存量授权。
- ~~不做日常费用登记付款页签的筛选区重排。~~（2026-12-18 已做：板块工具条提到 `.supplier-accounting-header` 标题行，日常费用与工资登记付款两页签共用同一套工具栏与 `.daily-expense-row` 表格风格，工资页签同时去掉折叠面板；工具条紧邻标题左侧（`justify-content: flex-start`），1020 视口单行，390 宽手机两行；见 `docs/ui-constraints.md` 财务二级板块第 1 条与 `docs/current-state.md`「公司费用付款管理界面统一」段。）

## Further Notes

### 实施票（已拆成 3 张实施 issue）

本规格拆成 3 张票，全部挂在父票 00 之下，票面在 `.scratch/company-expense-payment-board/issues/`：

| 编号 | 票 | Blocked by |
| --- | --- | --- |
| 01 | 财务组新增「公司费用付款管理」板块与侧栏顺序 | 无 |
| 02 | 日常费用登记付款页签、弹窗去付款状态/附件、列表去附件列、保存权限解耦 | 01 |
| 03 | 工资登记付款搬迁、来源跳转改落点、台账组去掉工资记录页签 | 01 |

编号顺序即建议施工顺序：01 → 02 → 03。02 与 03 都要改公司费用与日常费用相关装配，按编号串行避免互相覆盖。

### 关键代码位置（2026-12-16 实测，HEAD ea2aa3e）
- 侧栏财务组顺序：`src/components/AppSidebar.tsx:77-83`；台账组：`:87-96`。
- 新板块装配落点：`src/App.tsx:1742`（`canViewFinancial`）、`:1763`（`onFinancial`）。
- 台账组公司费用管理：`src/components/CompanyExpensePage.tsx:22`（`expenseTabs`）、`:37`、`:106-139`（工资记录分支）；`src/components/pages/CompanyExpenseView.tsx:36-84`。
- 日常费用：`src/components/DailyExpenseTable.tsx:25-29`（表头含附件）、`:43-54`（附件列与操作列）；`src/components/DailyExpenseModal.tsx:138-191`（付款状态、付款账户、附件）；`src/components/pages/DailyExpensesView.tsx:11-64`；`src/services/dailyExpensePaymentDraft.ts:34-57`。
- 权限解耦：`server/daily-expense-payments.mjs:41-43`（保存三键）；`server/payroll-payments.mjs:11`（工资付款 `payroll + payrollPay`）。
- 来源跳转：`src/components/pages/pageHandlers.ts:130-152`。
- 导航准入：`src/services/pageAccess.ts:12-31`（`FinancialView`）、`:140-160`（`canStayOnFinancialView`）、`:166-232`；`src/services/appBootstrap.ts:572-582`（`financialViewValues`）、`:588-737`。
- 标题：`src/services/pageTitles.ts:34-50`。

### 术语
- 「公司费用管理」：台账组二级视图（`companyExpenses` + `companyExpenseView='companyExpensePayments'`），管录入与管理。
- 「公司费用付款管理」：财务组新二级视图（`financial` + `financialView='expensePayments'`），管登记付款。
- 「日常费用登记付款」「工资登记付款」：新板块的两个页签。

## 进度

## Comments

### local — 2026-12-17T01:40:00.000Z
收口核对（3 张实施票已全部关闭，逐张核对其交付是否落在本规格的 Solution 上，2026-12-17 01:40）：

- **01 财务组新增「公司费用付款管理」板块与侧栏顺序**（`558f36b`）：财务组二级顺序改为 退款管理 → 资金账户管理 → 借款还款管理 → 供应商采购结算 → 客户零星付款管理 → 公司费用付款管理；入口只对 `dailyExpensePay || payrollPay` 可见，不新增权限键；新板块 `financial + financialView='expensePayments'`，两页签「日常费用登记付款」「工资登记付款」按权限过滤并默认停在有权限的第一个；`expensePaymentTab` 进导航快照并白名单读回，旧 `companyExpenseTab='payrollRecords'` 迁到新板块工资页签；标题「公司费用付款管理」。满足 User Stories 1–6。
- **02 日常费用登记付款页签、弹窗去付款状态/附件、列表去附件列、保存权限解耦**（`a1ce21a`）：新板块日常费用页签 `DailyExpensesPanel paymentOnly` 显示全部日常费用与现有筛选，保留付款三列，只有「登记付款」操作，已付清行不显示该按钮；台账组日常费用不再有登记付款按钮，新建/编辑/删除/费用类型/报销人保持原样；`DailyExpenseModal` 去掉付款状态/付款账户/附件上传，新建 `payment:null`、`attachments:[]`，编辑保住原付款状态、账户与历史附件；列表全局去掉附件列；服务端 `saveDailyExpenseForReview` 去掉 `dailyExpensePay`（只留 `dailyExpenses + dailyExpenseCreate/Edit`），登记付款仍要 `dailyExpenses + dailyExpensePay`。满足 User Stories 7–10、14–20。
- **03 工资登记付款搬迁、来源跳转改落点、台账组去掉工资记录页签**（`66d735a`）：台账组「公司费用管理」只剩「日常费用」「工资管理」两页签；新板块「工资登记付款」页签由 `ExpensePaymentPayrollView` 承载原 `CompanyPayrollSummary` 全部内容（两张卡、六列表格、月份区间与状态筛选、来源筛选与清除、登记付款弹窗口径不变）；来源跳转 `payrollPayment` → 新板块工资页签（要 `payroll+payrollPay`）、`dailyExpensePayment` → 新板块日常费用页签（要 `dailyExpenses+dailyExpensePay` 且目标费用存在），两支保留清除来源入口、无权限拒绝并提示；旧 `financial + companyExpensePayments` 存储值与历史条目迁到新板块对应页签。另补：付款页签没有编辑/删除权限时 `DailyExpenseTable` 不渲染这两个按钮。满足 User Stories 11–13、21–23。

规格层面的收口判据：3 条 Solution（新板块形态与侧栏顺序、日常费用录入/付款/附件解耦、工资记录页签搬迁与来源跳转改落点）全部有对应实现与验收证据；232 `~/t03` `npm run gate` 退出码 0：220 文件 / 1628 通过 + 1 跳过（共 1629 项），check-size 355、check-boundaries 331、check-ui 通过、check-registry 264（unit 220 / e2e 44）；相关 e2e 通过（`company-expense-payments` + `mobile-layout` + `daily-expense-toolbar` 11 passed，五支付款/导航用例改口径后 13 passed / 1 failed → 修按钮渲染后相关单测与复跑通过）。规格标记完成。
