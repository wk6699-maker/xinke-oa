# src/App.tsx 结构与页面分工地图

**用途**：记录当前 `src/App.tsx` 的职责边界、页面与弹窗的落点、以及行号重查方法。这是一张结构地图，不是拆分计划。

> **2026-11-30 版整份作废。** 上一版测绘的是 7,443 行的 `src/App.tsx`，给出「可拆 45 块、约 3,480 行」的方案与逐块行号。此后页面 JSX 已搬进 `src/components/pages/`、根级弹窗搬进 `src/components/modals/`，现在 `src/App.tsx` 只有 1,780 行，旧行号不再对应任何现有代码。旧计划原文保留在文末「历史附录」，仅供追溯，不得当作开工依据。

## 读取基线（2026-12-13 快照）

| 项 | 值 |
| --- | --- |
| 采样时刻 | `2026-12-13T19:53:40+08:00`（`date -Iseconds`） |
| 文件 | `src/App.tsx` |
| 行数 | `1,780`（`wc -l src/App.tsx`） |
| SHA-256 | `f4341df9ecfc3f91ebe1d2e42f714abc7e5878894ab1db5c5ab1ec9723a1c559`（`shasum -a 256`） |
| 分支 / 提交 | `ticket/08-app-jsx-map` @ `1a6442a` |
| 采样时工作区 | `git status` 干净 |

**上一版基线（2026-11-30 08:41，`src/App.tsx` 7,443 行）已作废。** 那一版主 `return (` 在 4255 行、JSX 体 4256–7440；现在主 `return (` 在 1677 行。本文正文所有行号只对上面这个 1,780 行版本有效；旧版行号只出现在历史附录里，不可用于定位。

文件一变（加/删任何一行）本文行号即失效，先重新采样（`wc -l` + `shasum -a 256` + `date -Iseconds`），再按「行号重查锚点」重新定位。

## 现状：三层分工

| 层 | 文件 | 行数（实测） | 承担 |
| --- | --- | --- | --- |
| 装配外壳 | `src/App.tsx` | 1,780 | 状态与域 hooks 编排、权限派生、导航快照、登录页、页面装配上下文、应用外壳 JSX、6 条页内视图分支、Toast |
| 页面分发 | `src/components/PageAssembly.tsx` | 36 | 按 `active`（及 `financialView`）分发 9 条页面条件，末尾挂根级弹窗宿主；页面插槽在 `src/App.tsx:1734` 的 `{pages}` |
| 页面上下文 | `src/components/pages/PageViewContext.ts` | 17 | `PageAssemblyContext`：页面公共字段 + `[key: string]: any` |
| 跳转回调工厂 | `src/components/pages/pageHandlers.ts` | 279 | `createFundsHandlers`(111) / `createInvoiceHandlers`(161) / `createInventoryHandlers`(213) / `createPaymentsHandlers`(242) |
| 页面视图 | `src/components/pages/*View.tsx` | 15 个文件、717 行 | 每个 `active` / 二级视图的渲染主体 |
| 根级弹窗宿主 | `src/components/modals/RootModals.tsx` | 391 | 从 `ctx` 取字段，拼 21 个弹窗/分支组件的 props |
| 顶栏 | `src/components/AppTopBar.tsx` | 140 | 标题、返回/前进、移动菜单、库存工具槽、账户菜单 |

`src/components/pages/` 合计 1,013 行 = 15 个 View（717）+ `pageHandlers.ts`（279）+ `PageViewContext.ts`（17）；`src/components/modals/` 4 个文件合计 823 行 = `RootModals.tsx`（391）+ `CostEditModal.tsx`（261）+ `CustomerInfoEditor.tsx`（131）+ `PaymentInvoiceSourcePicker.tsx`（40）。其余弹窗组件仍在 `src/components/` 顶层（`PaymentModal.tsx`、`RecordModal.tsx`、`UserModal.tsx` 等），由 `RootModals` 直接引用。

页面壳与表格行组件在 `src/components/ModulePages.tsx`（`ClientManagementPage`、`FeeDetailPage`、`ClientListToolbar`、`RecentClientsPanel`、`CostRecordRow` 等）；客户详情四个 tab 在 `CustomerFeeTab.tsx` / `CustomerPaymentTab.tsx` / `CustomerCostTab.tsx` / `CustomerInfoTab.tsx`，由 `ClientsView` 引用。

**页面渲染在两处分发。** `PageAssembly` 分发 9 条：dashboard、borrowing、payroll、companyInfo、dailyExpenses、financial+profit、financial+companyExpensePayments、clients、users。资金域另 5 个二级视图（funds、invoices、reminders、customerRefunds、customerPayments）与库存（`inventory`，含 `financial` 下的供应商三视图）仍由 `src/App.tsx` 主 `return` 直接渲染（1736–1768），权限守卫写在调用处。

## src/App.tsx 里还剩什么

| 区段（当前行号） | 内容 |
| --- | --- |
| 1–118 | 文件头注释与全部 import：41 条 `./hooks/*` 导入、7 个 lucide 图标（Check / CircleDollarSign / ExternalLink / FileText / ShieldCheck / Eye / EyeOff）、6 个页面 View、`pageHandlers` 四个工厂、`AppTopBar`、`AppSidebar`、`usePageAssembly`、`readNavigationState` |
| 119–121 | `App()` 只做 `NavigationHistoryProvider` 包装 |
| 123–1422 | `AppContent()` 编排主体：`useNavigationHistory`（124）、`readNavigationState`（125）、登录会话 `useLoginSessionState`（126–132）、集合状态 `useAppState`（133–157）、40 余个域与 UI hooks、41 处 `useEffect`（导航快照 1304–1310、权限 body class 1329–1358、会话超时、服务端同步等）、业务命令与回调 |
| 1423–1500 | `usePageAssembly({...})`：把 9 个页面与根级弹窗要用的数据、setter、跳转回调逐项汇成 `ctx`（78 行） |
| 1502–1618 | 认证中短路（1502）；登录页（1504–1618）：`className="login-page"`（1506）、`POST /api/auth/login`、成功后重置导航与折叠态 |
| 1620–1675 | 四个内联渲染辅助（见下） |
| 1677–1779 | 应用外壳：`div className={"app-shell " + ...}`（1678）、移动菜单遮罩（1680）、`AppSidebar`（1685–1717）、`main`（1718–1770）、`AppTopBar`（1719–1733）、`{pages}`（1734）、6 条页内视图分支（1736–1768）、Toast（1771–1776） |

四个仍在 App 里的内联渲染辅助：

| 辅助 | 行号 | 说明 |
| --- | --- | --- |
| `auditPagination` | 1370–1379 | `DashboardPagination` 的审计分页 props 拼装，随后作为 `ctx` 字段交给 `UsersView` |
| `regionDirectoryPanel` | 1381–1421 | 客户目录面板：组件已是 `CustomerDirectoryPanel`，App 只拼 props |
| `renderClientGroup` | 1635–1653 | 侧栏客户分组树：组件 `ClientGroupTree`，App 拼 props |
| `renderCostRows` | 1654–1674 | 客户成本 tab 的行渲染：`CostRecordRow` / `CostRecordGroup` + 累计成本 + 来源跳转 |

### 哪些已经不在这里

| 已不在 App.tsx 的东西 | 现在在哪 |
| --- | --- |
| 顶栏整体布局与 `.topbar h2` 的 `document.querySelector` 文本覆写 | `src/components/AppTopBar.tsx` 按 props 渲染；`document.querySelector` 与 `"topbar h2"` 在 App.tsx 已 0 命中 |
| 根级弹窗的条件渲染 | `src/components/modals/RootModals.tsx`（App.tsx 里只剩 `ctx` 传入） |
| 各页面渲染主体 | `src/components/pages/*View.tsx`（经 `PageAssembly` 或 App 主 return 调用） |
| 页面公共跳转逻辑 | `src/components/pages/pageHandlers.ts` 四个工厂 |
| 客户目录/最近客户/详情 tab 的渲染 | `ModulePages.tsx` 与 4 个 `Customer*Tab.tsx`，经 `ClientsView` 调用 |
| 旧 `renderCompanyExpenseAnalysisPanel` | 已 0 命中；「费用统计」页随票 04 退场（`src/App.tsx:189` 注释：旧存储 `active === "companyExpenses"` 已由 `readNavigationState` 迁移），该位置现在是 `pages/CompanyExpenseView.tsx` 的公司费用付款看板 |
| 旧 `renderRegionDirectory` | 已 0 命中，换成 `regionDirectoryPanel` 拼 `CustomerDirectoryPanel` |
| 旧 `renderAuditRows` | 已 0 命中，换成 `UsersView` 里的 `AuditLogPanel`（`src/components/AuditLogPanel.tsx`）+ `auditPagination` |
| 旧的 `referenceTags` / `regionTagOptions` 派生 | 已 0 命中，随视图迁出 |

## 页面与弹窗落点

| active / 二级视图 | 文件（行数） | 渲染位置 |
| --- | --- | --- |
| dashboard | `pages/DashboardView.tsx`（89） | PageAssembly |
| borrowing | `pages/BorrowingView.tsx`（14） | PageAssembly |
| payroll | `pages/PayrollView.tsx`（26） | PageAssembly |
| companyInfo | `pages/CompanyInfoView.tsx`（40） | PageAssembly |
| dailyExpenses | `pages/DailyExpensesView.tsx`（72） | PageAssembly |
| financial + profit | `pages/ProfitView.tsx`（52） | PageAssembly |
| financial + companyExpensePayments | `pages/CompanyExpenseView.tsx`（51） | PageAssembly |
| clients | `pages/ClientsView.tsx`（162） | PageAssembly |
| users | `pages/UsersView.tsx`（56） | PageAssembly |
| financial + funds | `pages/FundsLedgerView.tsx`（22，懒加载 `FundsAccounts`） | App 主 return 1736 |
| financial + invoices | `pages/InvoiceLedgerView.tsx`（24，懒加载 `InvoiceLedger`） | App 主 return 1737 |
| financial + reminders | `pages/RemindersView.tsx`（22） | App 主 return 1738 |
| inventory / financial 供应商三视图 | `pages/InventoryView.tsx`（32，懒加载 `InventoryPanel`） | App 主 return 1752 |
| financial + customerRefunds | `pages/CustomerRefundsView.tsx`（8） | App 主 return 1753 |
| financial + customerPayments | `pages/CustomerPaymentsView.tsx`（47） | App 主 return 1754–1768 |

根级弹窗宿主 `RootModals` 引 21 个组件：`ClientFormModal`、`ClientTypeManagerModal`、`FeeTypeManagerModal`、`EmployeeManagerModal`、`SupplierManagerModal`、`CostTypeManagerModal`、`RecordModal`、`DailyExpenseTypeManagerModal`、`ReimburserManagerModal`、`DailyExpenseModal`、`PaymentModal`、`CompanyInfoEditModal`、`BusinessInvoiceDetails`、`UnpaidCostsPanel`、`CostEditModal`、`CustomerInfoEditor`、`PaymentInvoiceSourcePicker`、`PermissionGroupModal`、`PermissionSaveConfirmModal`、`UserModal`、`PasswordModal`。

## 对照旧 45 块计划：现状落点

| 旧计划区块 | 现状 |
| --- | --- |
| 顶栏 | `src/components/AppTopBar.tsx`（140 行） |
| 概览 / 财务汇总 | `pages/DashboardView.tsx` + 既有 `DashboardOperatingSummary` / `DashboardFinanceSummary` |
| 公司台账 · 费用统计面板 | 「费用统计」页已随票 04 退场，该位置现在是 `pages/CompanyExpenseView.tsx` 的公司费用付款看板（旧 `renderCompanyExpenseAnalysisPanel` 不存在） |
| 公司信息 | `pages/CompanyInfoView.tsx` + `CompanyInfoEditModal` |
| 日常费用 | `pages/DailyExpensesView.tsx` + `DailyExpensesPage`（`src/components/` 顶层） |
| 资金 5 个二级视图 | 5 个 View（见上表），跳转回调由 `pageHandlers` 提供 |
| 库存 | `pages/InventoryView.tsx` → `InventoryPanel` |
| 客户目录 / 最近客户 / 详情 4 tab | `pages/ClientsView.tsx` + `CustomerDirectoryPanel` + 4 个 tab 组件 |
| 权限 / 定时邮件 / 审计（同一 `users` 页） | `pages/UsersView.tsx` |
| 18 个弹窗 + 发票明细三件套 | `modals/RootModals.tsx` + 各 `src/components/*Modal.tsx` |

**旧表的「建议文件」列整列作废。** 实测：旧概览表第 32–78 行提出 37 个建议路径，**37 个全部不存在**；其中 8 个以同名或近似名存在于 `src/components/` 顶层（`DailyExpensesPage`、`ReimburserManagerModal`、`DailyExpenseModal`、`PaymentModal`、`PermissionGroupModal`、`UserModal`、`PasswordModal`、`AppTopBar`），其余名字没有对应文件。特例：旧表写 `src/components/pages/AppTopbar.tsx`（实测该路径不存在），实际文件是 `src/components/AppTopBar.tsx`——只差大小写与目录，且它正是现行顶栏，不要因此再新建一个 `AppTopbar.tsx`。

旧表另有 8 个「不搬 / 并入」行（`reloadServerSnapshot` 保留、`expandedGroups`+`toggleGroup` 留在 App、`moduleTabs`+`activeModuleTab` 并入等），同样按现状为准：这些正是今天仍在 `src/App.tsx` 里的部分。

## 行号重查锚点（仅对 2026-12-13 / 1,780 行快照有效）

每条给「命令 + 期望命中行」。文件版本一变就重跑，命中值与期望不符即说明快照已过期，整张地图的行号都要重采。

```text
# 格式：名称｜命令（在仓库根执行）｜期望（grep -nH 输出中任一行须含该 file:line，多命中时取含它的那一行）
应用入口｜grep -nH -F "export default function App()" src/App.tsx｜src/App.tsx:119
应用主体｜grep -nH -F "function AppContent()" src/App.tsx｜src/App.tsx:123
导航读取｜grep -nH -F "const navigation = readNavigationState()" src/App.tsx｜src/App.tsx:125
登录会话 hooks 收尾｜grep -nH -F "} = useLoginSessionState();" src/App.tsx｜src/App.tsx:132
权限 body class｜grep -nH -F 'classList.add("no-permission-dashboard")' src/App.tsx｜src/App.tsx:1344
审计分页辅助｜grep -nH -F "const auditPagination" src/App.tsx｜src/App.tsx:1370
客户目录面板辅助｜grep -nH -F "const regionDirectoryPanel" src/App.tsx｜src/App.tsx:1381
资金跳转工厂｜grep -nH -F "const fundsHandlers = createFundsHandlers(" src/App.tsx｜src/App.tsx:1419
装配上下文｜grep -nH -F "const pages = usePageAssembly(" src/App.tsx｜src/App.tsx:1423
认证中短路｜grep -nH -F "if (authChecking) return null" src/App.tsx｜src/App.tsx:1502
登录页入口｜grep -nH -F 'className="login-page"' src/App.tsx｜src/App.tsx:1506
客户分组树辅助｜grep -nH -F "const renderClientGroup" src/App.tsx｜src/App.tsx:1635
成本行渲染辅助｜grep -nH -F "function renderCostRows" src/App.tsx｜src/App.tsx:1654
主 return 起始｜grep -nH -F "  return (" src/App.tsx｜src/App.tsx:1677
应用外壳｜grep -nH -F "app-shell" src/App.tsx｜src/App.tsx:1678
移动菜单遮罩｜grep -nH -F "mobile-nav-backdrop" src/App.tsx｜src/App.tsx:1680
侧栏挂载｜grep -nH -F "<AppSidebar" src/App.tsx｜src/App.tsx:1685
顶栏挂载｜grep -nH -F "<AppTopBar" src/App.tsx｜src/App.tsx:1719
页面插槽｜grep -nH -F "{pages}" src/App.tsx｜src/App.tsx:1734
资金二级视图分支｜grep -nH -F "<FundsLedgerView" src/App.tsx｜src/App.tsx:1736
库存分支｜grep -nH -F "<InventoryView" src/App.tsx｜src/App.tsx:1752
Toast｜grep -nH -F 'className="toast"' src/App.tsx｜src/App.tsx:1772
费用统计旧存储迁移｜grep -nH -F "旧存储把「费用统计」记成" src/App.tsx｜src/App.tsx:189
发票二级视图分支｜grep -nH -F "<InvoiceLedgerView" src/App.tsx｜src/App.tsx:1737
客户退款二级视图分支｜grep -nH -F "<CustomerRefundsView" src/App.tsx｜src/App.tsx:1753
页面分发与弹窗宿主挂载｜grep -nH -F "<RootModals ctx={ctx} />" src/components/PageAssembly.tsx｜src/components/PageAssembly.tsx:33
弹窗宿主实现｜grep -nH -F "export function RootModals(" src/components/modals/RootModals.tsx｜src/components/modals/RootModals.tsx:25
顶栏实现｜grep -nH -F "export default function AppTopBar({" src/components/AppTopBar.tsx｜src/components/AppTopBar.tsx:8
```

## 维护规则

- 改 `src/App.tsx` 后：重采样（`wc -l`、`shasum -a 256`、`date -Iseconds`），更新「读取基线」表，并逐条重跑上面的锚点。
- 新增页面或弹窗：同时更新「页面与弹窗落点」与「src/App.tsx 里还剩什么」两节，不要只改代码。
- 复核旧表「建议文件」是否真的不存在：先把旧文存成 `/tmp/old-app-jsx-map.md`，再跑下面这条（当前输出应为空，即 0 行）：

```bash
sed -n '32,78p' /tmp/old-app-jsx-map.md | awk -F'|' '{print $6}' | sed 's/[`\ ]//g' | xargs -I{} sh -c 'test -e "{}" && echo "EXISTS: {}" || true'
```
- 旧计划只作追溯：要按它开工，先确认「历史附录」里点名的每个文件都存在，再核每段行号。

## 历史附录：2026-11-30 的 45 块计划（整节已作废）

> **以下为旧版原文，自旧文第 18 行起逐字保留。整节失效：** 它基于 2026-11-30 的 7,443 行快照，其中的行号、「建议文件」列、组件名与「可拆 45 块、约 3,480 行」的结论都不再对应现在的代码（`renderCompanyExpenseAnalysisPanel` 等符号已不存在，所列 37 个建议路径一个都没落地）。仅用于追溯当时的判断，不得当作开工依据或现状事实。旧文把 `B4DC9A476C67C96DF96E5960F1384BC21479388442A676002DFB88DEF28F8411` 标为「SHA-1」，该值是 64 位十六进制（SHA-256 长度），按原文保留、不作更正。

**测绘方法**：临时 TS AST 脚本（`C:\Users\wk669\AppData\Local\Temp\jsx-snap.mjs` 与 `dep-scan.cjs`）解析 JSX 边界与每块顶层标识符，人工核对边界与调用点。脚本与结果在临时目录，未进仓库。

## 结论摘要

- 可拆 **45 块**：页面/包装层 27 块 + 根级弹窗 18 块，合计约 **3,480 行**（全文 47%）。
- 其中 **18 个弹窗 1,724 行**、**14 个纯页面 1,589 行**、**2 个大内联渲染函数 434 行**；另有 **2 个死函数 37 行**（`renderRegionDirectory`、`renderAuditRows`）建议直接删除而不是搬。
- 页面壳与行级视图大多已在 `src/components/ModulePages.tsx`（504 行，导出 `FeeDetailPage`/`RecordPanel`/`PaymentRecordRow` 等 23 个视图）；App 里剩下的是**状态编排 + 局部表格 JSX + 每块的条件与跳转回调**。
- 最高风险的块是**客户详情 · 成本记录 tab**（5047–5221，175 行、16 个 setter、跨成本/利润/供应商三域），其次是**顶栏**（有 `document.querySelector(".topbar h2")` 覆写与 7 个库存工具槽 id）和**定时邮件**（`emailSchedule` 持久化状态机）。
- 票面预定切分与代码现实有 7 处不符，见「与票面预定切分的差异」，替代切分即以本表的 45 行为准。

## 概览表

依赖等级：**低**＝纯展示或仅渲染回调（state ≤2）；**中**＝分页/筛选 + 一组回调（回调 ≥6）；**高**＝要导航、权限位或跨域状态，且页面级副作用。可搬行数按块的行区间统计（含同一行的 `{cond && (` 守卫）。

| # | 区块（界面名） | 行号区间 | 等级 | 建议文件 | 可搬行数 |
| --- | --- | --- | --- | --- | --- |
| 1 | 顶栏（页面标题/库存工具槽/账户菜单） | 4297–4401 | 高 | `src/components/pages/AppTopbar.tsx` | 105 |
| 2 | 概览（欢迎卡 + 经营/财务汇总 + 最近客户） | 4403–4480 | 中 | `src/components/pages/DashboardOverview.tsx` | 78 |
| 3 | 公司台账 · 费用统计面板 | 4483（渲染函数 4024–4200） | 高 | `src/components/pages/CompanyExpensesSummary.tsx` | 177 |
| 4 | 工资管理（懒加载包装） | 4485 | 低 | 不搬，已在 `PayrollPanel` | 0 |
| 5 | 公司信息管理 · 列表 | 4487–4518 | 低 | `src/components/pages/CompanyInfoSection.tsx` | 32 |
| 6 | 公司信息管理 · 编辑弹窗 | 4521–4541 | 低 | `src/components/modals/CompanyInfoModal.tsx` | 21 |
| 7 | 日常费用管理 · 列表 | 4544–4615 | 中 | `src/components/pages/DailyExpensesPage.tsx` | 72 |
| 8 | 日常费用 · 单据弹窗（懒加载包装） | 4618 | 低 | 不搬，已在 `DailyExpensePayment` | 0 |
| 9 | 资金管理 · 账户/历史（懒加载包装） | 4619 | 低 | 不搬，已在 `FundsAccounts`/`FundsHistory` | 0 |
| 10 | 资金管理 · 发票台账 | 4620–4649 | 低 | `src/components/pages/InvoiceLedgerBranch.tsx` | 30 |
| 11 | 资金管理 · 客户收款提醒 | 4650–4706 | 低 | `src/components/pages/RemindersPanel.tsx` | 57 |
| 12 | 库存管理（供应商/采购/出库/流水/利润表） | 4707 | 低 | 不搬，已在 `InventoryPanel`（867 行） | 0 |
| 13 | 资金管理 · 客户退款 | 4708 | 低 | 不搬，已在 `CustomerRefundManagement` | 0 |
| 14 | 资金管理 · 客户零星付款 | 4709–4733 | 低 | `src/components/pages/CustomerPaymentsBranch.tsx` | 25 |
| 15 | 资金管理 · 客户利润分析 | 4735–4778 | 中 | `src/components/pages/ProfitAnalysisSection.tsx` | 44 |
| 16 | 客户管理 · 目录页（省市区/客户类型筛选 + 客户卡片） | 3701–3957 | 中 | `src/components/pages/ClientDirectoryPage.tsx` | 257 |
| 17 | 客户管理 · 最近客户面板与工具栏 | 4783–4798 | 低 | 并入 `ClientDirectoryPage` | 16 |
| 18 | 客户详情 · 页头 | 4802–4810 | 低 | `src/components/pages/ClientDetailPage.tsx` | 9 |
| 19 | 客户详情 · 费用记录 tab | 4811–4914 | 高 | `src/components/pages/ClientFeeTab.tsx` | 104 |
| 20 | 客户详情 · 回款记录 tab | 4915–5046 | 高 | `src/components/pages/ClientPaymentTab.tsx` | 132 |
| 21 | 客户详情 · 成本记录 tab | 5047–5221 | 高 | `src/components/pages/ClientCostTab.tsx` | 175 |
| 22 | 客户详情 · 运维资料 tab | 5222–5268 | 中 | `src/components/pages/ClientInfoTab.tsx` | 47 |
| 23 | 客户管理 · 区域/客户分组管理弹窗 | 5272–5293 | 中 | 不搬，已在 `RegionManagerModal` | 0 |
| 24 | 权限管理页 · 成员与权限组 | 5298–5427 | 中 | `src/components/pages/UsersPermissionsSection.tsx` | 130 |
| 25 | 权限管理页 · 定时邮件发送 | 5430–5582 | 中 | `src/components/pages/EmailScheduleSection.tsx` | 153 |
| 26 | 权限管理页 · 系统操作日志 | 5585–5672 | 低 | `src/components/pages/AuditLogSection.tsx` | 88 |
| 27 | Toast 提示 | 5676–5679 | 低 | 留 App（单行触发），或并入布局组件 | 4 |
| 28 | 客户管理 · 新增/编辑弹窗 | 5682–5864 | 低 | `src/components/modals/ClientEditModal.tsx` | 183 |
| 29 | 客户管理 · 客户分组弹窗 | 5867–5939 | 低 | `src/components/modals/ClientGroupModal.tsx` | 73 |
| 30 | 基础资料 · 费用类型管理 | 5942–6003 | 低 | `src/components/modals/FeeTypeModal.tsx` | 62 |
| 31 | 基础资料 · 业务经理管理 | 6006–6069 | 低 | `src/components/modals/EmployeeModal.tsx` | 64 |
| 32 | 基础资料 · 供应商管理 | 6072–6187 | 低 | `src/components/modals/SupplierModal.tsx` | 116 |
| 33 | 基础资料 · 成本类型管理 | 6190–6254 | 低 | `src/components/modals/CostTypeModal.tsx` | 65 |
| 34 | 费用记录弹窗（新增/编辑费用） | 6257–6461 | 低 | `src/components/modals/FeeRecordModal.tsx` | 205 |
| 35 | 基础资料 · 日常费用类型管理 | 6464–6526 | 低 | `src/components/modals/ExpenseTypeManagerModal.tsx` | 63 |
| 36 | 基础资料 · 报销人管理 | 6529–6588 | 低 | `src/components/modals/ReimburserManagerModal.tsx` | 60 |
| 37 | 日常费用弹窗 | 6591–6721 | 低 | `src/components/modals/DailyExpenseModal.tsx` | 131 |
| 38 | 回款弹窗（含拆分收款） | 6724–6877 | 中 | `src/components/modals/PaymentModal.tsx` | 154 |
| 39 | 发票明细三件套（明细 / 来源选择 / 未收尾款列表） | 6879–6901 | 低 | `src/components/pages/InvoiceDetailBranches.tsx` | 22 |
| 40 | 成本弹窗 | 6903–7071 | 中 | `src/components/modals/CostModal.tsx` | 169 |
| 41 | 客户运维资料弹窗 | 7074–7139 | 低 | `src/components/modals/CustomerInfoModal.tsx` | 66 |
| 42 | 权限 · 权限组管理弹窗 | 7142–7260 | 中 | `src/components/modals/PermissionGroupModal.tsx` | 119 |
| 43 | 权限 · 权限保存确认弹窗 | 7263–7298 | 低 | 并入 `PermissionGroupModal` | 36 |
| 44 | 权限 · 用户新增/编辑弹窗 | 7301–7393 | 低 | `src/components/modals/UserModal.tsx` | 93 |
| 45 | 权限 · 修改密码弹窗 | 7396–7438 | 低 | `src/components/modals/PasswordModal.tsx` | 43 |

合计：页面层 27 块 **1,756 行** + 弹窗层 18 块 **1,724 行** = **3,480 行**。另有可直接删除的死代码 37 行（见文末）。

## 页面块明细

### 外壳：侧栏 / 主区 / Toast

- **侧栏包装 4263–4295**（`<AppSidebar>`）：33 行，仅注入 `hasFilteredClients={filteredClients.length > 0}` 与 `renderClientGroup={renderClientGroup}`；组件本体已在 `src/components/AppSidebar.tsx`（94 行）。包装无搬的价值。
- **移动菜单遮罩 4257–4262**：6 行，`button.mobile-nav-backdrop`，只 `setMobileNavOpen(false)`。随顶栏一起处理。
- **主区 `<main>` 4296–5674**：1379 行，页面分支的公共容器（`section.page-shell active-*` + 各分支）。不建议整体搬，只搬其中分支块。
- **Toast 5676–5679**：4 行，`session && toast.message && <div className="toast">`。留在 App 最省事。

### 顶栏（4297–4401，105 行，等级高）

- **内容**：移动端返回/前进（`pageHistory.back/forward`，`active==='clients' && selectedId` 时返回先清 `selectedId`）；汉堡按钮（`setMobileNavOpen`）；`<p class="eyebrow">` 与 `<h2>` 的双重 7 层三元标题（含 `inventoryTabs`、`financialView` 全分支）；7 个库存工具槽 `<div id="product-page-tools" | "supplier-page-tools" | "purchase-page-tools" | "dispatch-page-tools" | "movement-page-tools" | "manage-page-tools" | "profit-loss-page-tools">`；`今天 日期`；账户按钮 + hover 菜单（`session.name/username/role`、"修改密码" → `setPasswordModal`、"退出登录" → `logout`）。
- **依赖**：navigation `pageHistory, active, selectedId, setSelectedId, setActive, financialView, inventoryView, mobileNavOpen, setMobileNavOpen`；session `session, logout, setPasswordModal, setNewPassword, setConfirmPassword`；数据集合 `clients, dailyExpenses, suppliers`（给工具槽计数/条件）；本地函数 `handleAccountMenuEnter/Leave, toggleAccountMenu, closeAccountMenu`；imported `inventoryTabs, ArrowLeft, ArrowRight, Menu, CalendarDays, ShieldCheck, LogOut`。
- **风险**：标题在 JSX 与 effect 2298–2307 里**各写一遍**——effect 用 `document.querySelector(".topbar h2")` 直接改 textContent（客户管理/客户详情/权限管理/公司台账管理/日常费用管理/公司信息管理），会覆盖 JSX 的 title。搬顶栏时必须二选一：保留 `.topbar h2` 选择器，或把 effect 改成组件内 props-driven 并删 selection。工具槽 id 被库存组件按 id 查找/挂载，id 不能丢。
- **建议**：`AppTopbar`，props 值组（`pageTitle` 由容器算好传入最好，直觉上可直接把 7 层三元挪进组件；`mobileNavOpen`、`financialView`、`inventoryView`、`session`、`pageHistory`、7 个工具槽 id 常量）+ 回调组（`onBack/onForward/onToggleMobileNav/onOpenPassword/onLogout/onAccountMenuHover...`）。等级高。

### 概览（4403–4480，78 行，等级中）

- **子块**：欢迎卡 4404–4432（问候语、`dashboardFilterOpen`/`dashboardDateRange`、`updateDashboardStart/End`、清除筛选、`totals`）；`DashboardOperatingSummary` 4434–4438（5 行）；`DashboardFinanceSummary` 4439–4463（25 行，内部直接 `setDashboardSettlementJump/setFinancialView/setActive/setDashboardUnknownCostFilter/setInventoryView/setSelectedId` 跳转）；`RecentClientsPanel` 4464–4479（16 行）。
- **依赖**：`session, dashboardFilterOpen, dashboardDateRange, recentClientsCollapsed, recentClientsPage/Size, updateDashboardStart/End, totals, dashboardDailyExpenses, dashboardCosts, clients, dailyExpenses, costs, recentClientsPageEntries/Count, canViewInventory, canAccess, canViewCostPaymentStatistics, canViewClientProfitAnalysis` + 11 个 setter。
- **建议**：`DashboardOverview`，props 值（`session`、日期区间、`totals/dashboardDailyExpenses/dashboardCosts`、`recentClients` 与分页、3 个权限位）+ 回调（`onUpdateDateRange/onClearFilter/onSettlementJump/onUnknownCostFilter/onOpenFinancial/...`）。子汇总面板已是组件（`DashboardFinanceSummary` 78 行 / `DashboardOperatingSummary` 42 行），不要把卡片拆得更碎。等级中。

### 公司台账 · 费用统计面板（4483 渲染，函数 4024–4200，177 行，等级高）

- **内容**：`<ExpensesPage>{renderCompanyExpenseAnalysisPanel()}</ExpensesPage>`；函数体：折叠头（`companyExpenseCollapsed`）、搜索、日期区间 + 费用类型 + 报销人三筛选、清除、统计（统计费用/笔数）、表头（时间/费用类型/报销人/费用单据/成本费用/备注）、`DashboardPagination`、空态。
- **依赖**：`companyExpenseCollapsed/Search/Filters/DateDescending/Rows/PageEntries/Page/PageSize/PageCount/Total`、`dailyExpenseTypes`、`reimbursers`、`money`、`DashboardPagination`、`ChevronDown/Search/Banknote`。纯派生 + 回调为主。
- **注意**：这个面板**不是** `ExpensesPage` 的义务，它是 `ExpensesPage` 里的 children；搬出去后 `ExpensesPage` 只剩壳。
- **建议**：`CompanyExpensesSummary`，props = 上述派生值 + `onToggleCollapse/onSearchChange/onFilterChange/onClearFilter/onPageChange/onPageSizeChange`。等级高（筛选/分页/权限门在容器里，组件内还有折叠与三筛选状态机）。

### 公司信息管理（4487–4541，列表 32 + 弹窗 21，等级低）

- 列表：`<CompanyInfoPanel>`：`companyInfoEntries/pageEntries/search/pagination/canCreate/canEdit/canDelete/canViewPassword/onAdd/onEdit/onDelete/revealedPasswords/onReveal`，组件本体仅 13 行（`src/components/CompanyInfoPanel.tsx`，含 `CompanyInfoEntryView` 与 `externalUrl` 归一化）。弹窗 4521–4541：`companyInfoModal` 渲染（`CompanyInfoModal` 也建议搬：新增/编辑公司信息记录表单、附件、密码显示）。
- **建议**：列表留 App 一行即可（不值得为 32 行再包一层，除非要统一 `pages/` 风格）；弹窗搬 `CompanyInfoModal`（props 值 `editingCompanyInfo/formCompanyInfo/companyInfoAttachment*` + `onChange/onSave/onClose/onAttach`）。等级低。

### 日常费用管理（4544–4615，72 行，等级中）

- **内容**：筛选栏（`RecordFilter` + 搜索 + `sortTextValues`）、导出（`exportDailyExpenses`）、设置（类型/报销人管理入口）→ `openDailyExpenseTypeManager`/`openReimburserManager`；新增（`openDailyExpenseModal`）；`DailyExpenseTable`；分页；行内操作（编辑 `openDailyExpenseEdit`、状态 `dailyExpensePaymentStatus`、删除 `removeDailyExpense`）。
- **依赖**：`dailyExpenseFilterOpen/Filters/Search/DateDescending/Page/PageSize`、`dailyExpenseRows/PageEntries/PageCount`、`dailyExpenseTypes`、`reimbursers`、`search`、`fundsSourceFocus`、`canCreateDailyExpense` 等。
- **建议**：`DailyExpensesPage`，props 值（筛选/行/分页/权限位）+ 回调（`onFilterChange/onSearch/onExport/onOpenTypeManager/onOpenReimburserManager/onOpenCreate/onRowAction/onPageChange`）。`DailyExpenseTable` 已是组件。等级中。

### 资金管理（4619–4778）

| 分支 | 行号 | 现状 | 建议 |
| --- | --- | --- | --- |
| 账户/历史 | 4619 | 1 行 `DeferredModule` 包 `FundsAccounts`；`onOpenSource` 走 `openFundsBusiness` | 不搬 |
| 发票台账 | 4620–4649 | `DeferredModule` 包 `InvoiceLedger` + 30 行 props（`active, financialView, setInventoryView, setSelectedId, setProfitDetailScope, setFeeRecordSearch, setDetailFeePage, setPendingCostRecordSelection, setPendingCostId, setCostRecordSelection, setInventorySourceAsList, canAccess, setInventorySourceId, clients, setRecordTab, canCreateClient, openClient, setFormClient, inventoryClientCreated/Closed`） | 搬成 `InvoiceLedgerBranch`（值 + 跳转回调），等级低 |
| 客户收款提醒 | 4650–4706 | 57 行：折叠、列表 `reminderRecords`、`paidFor`、分页、空态 | `RemindersPanel`，等级低 |
| 客户退款 | 4708 | 1 行包 `CustomerRefundManagement` | 不搬 |
| 客户零星付款 | 4709–4733 | 25 行包 `UnpaidCostsPanel` + 12 个跳转 setter + `openCostModal` | `CustomerPaymentsBranch`，等级低 |
| 客户利润分析 | 4735–4778 | 44 行包 `ProfitAnalysisPanel` + 利润筛选/分页/图表 props（`profitAnalysisCollapsed/Search/ArrearsOnly/ZeroCostOnly/filters/Page/PageSize`、`profitAnalysisEmployees/Clients/Rows/Summary/PageEntries/PageCount`） | `ProfitAnalysisSection`，等级中 |

资金页**没有** `approvals` 分支 JSX（见差异 1）；供应商三视图在库存分支（差异 2）。

### 库存（4707，1 行，等级低）

`<InventoryPanel incomingSettlementJump={...} onSettlementJumpConsumed={...} onCustomerRefund={...} employees={employees} view={...} onFinancialSettlement={...} onViewChange={...} sourceId={...} sourceAsList={...} onChanged={...} onAddClient={...} onClient={...} />`。组件 867 行，承担 suppliers/supplierPurchases/supplierReturns 全部 UI。**不搬**；但库存内工具槽 id 与顶栏耦合（见顶栏）。

### 客户管理（4781–5295，515 行）

- **最近客户 + 工具栏 4783–4798**（16 行）：`recentClientsCollapsed/Page/Size`、`RecentClientsPanel`、`ClientListToolbar`（排序 `sortClientsByNameLength`、新增 `setClientModal`）。建议并入 `ClientDirectoryPage` 或 `ClientDetailPage` 的容器。
- **目录页（函数 3701–3957，257 行）**：省市区与客户类型筛选（`regionFilters` 与各级 options）、`管理` 按钮（`openRegionManager(level)`/`openGroupManager`，受 `canManageRegionLevel/canManageClientGroups` 控制）、`当前显示 N 位`、客户卡片网格（查看 `setSelectedId+setActive`、编辑 `openClient`、删除 `removeClient`，受 `canEditClient/canDeleteClient && !serverSync.deletingCustomer`）、`clientPage/clientPageSize/clientPageEntries/clientPageCount` 分页。**唯一调用点 4800**。依赖较宽（约 24 个标识符），但全是派生+回调。
  - 建议：`ClientDirectoryPage`，props = `regionCatalog/regionFilters/clientTypes/clientPage*` 值 + `onFilterChange/onOpenRegionManager/onOpenGroupManager/onOpenClient/onRemoveClient/onPageChange`。这是客户域里最大的单块，收益最高之一，等级中。
- **详情壳 4802–5269**（468 行）：`<FeeDetailPage>` 包 `CustomerDetailHeader` + 4 个 tab + 分页。页头 4802–4810（9 行，`company/name/createdAt/phone/email`、返回）。tab 由 `visibleRecordTab` 分支（`canViewFee/canViewPayment/canViewCost/canViewInfo` 决定可见性；实际入口在 `useRecordDomain` 的 hook 与 `RecordTabs` 的 tab 切换）。
  - **费用 tab 4811–4914（104 行，等级高）**：`RecordPanelHeader`（搜索业务经理/费用类型、业务经理管理、费用类型、增加费用）、`RecordSummary`（费用合计/已收/退款/未收/可退）、`ScrollableRecords` + `FeeRecordTableHeader` + `FeeRecordRow`（发票/来源/退货跳转、编辑/加回款/删除/通知）、空态、分页。依赖 `records/filteredDetailFeeRecords/recordSummaries/paidFor/refundedFor/detailFeePage*`，且会 `setRecordTab`、`setInventorySourceId`、`setEditingEmployee/FeeType` 打开三个弹窗。
  - **回款 tab 4915–5046（132 行，等级高）**：`PaymentRecordPanel`（处理未确认回款/添加回款）、欠款单据折叠区（`arrearsCollapsed`、`selectedRecords` 的 `docId/feeType/应收/已收/剩余/预计支付时间` 网格）、回款明细 `PaymentRecordRow`（编辑/删除/发票明细：`findPaymentInvoiceSources` 单条直接 `setBusinessInvoiceSource`、多条 `setPaymentInvoiceSources`）、分页。
  - **成本 tab 5047–5221（175 行，等级最高）**：`RecordPanel`（报销人/供应商管理/费用类型/添加成本）、`cost-record-selector`（`costRecordSelection` 变了同时 `setProfitDetailScope` + `setPendingCostId`）、清除筛选、`RecordSummary`（关联费用/总成本/总利润/未付款，`calculateCostProfit`、`costPaymentSummary`）、`cost-grid` 12 列表头、`detailCostPageEntries`（= `selectedCostRows`，由 `renderCostRows` 生成 `CostRecordGroup/CostRecordRow`）、分页。依赖 16 个 setter，牵动成本/利润/库存三域，是整张图里最难的一块。
  - **运维资料 tab 5222–5268（47 行，等级中）**：`RecordPanel`、添加运维资料、`CustomerInfoRow`（`customerInfoOperator(info, auditLogs, users)`）、分页。
  - 建议：`ClientDetailPage`（壳 + 页头，props 值 `selected/company/...`，回调 `onBack/onTabChange`）+ 每 tab 一个组件 `ClientFeeTab/ClientPaymentTab/ClientCostTab/ClientInfoTab`，props 都是「值 + 回调」，状态仍在容器 hooks。**成本 tab 单独一批、最后做**，因为它同时依赖 `renderCostRows`（App 内 memo）与 `openCostModal`（App 内函数，2504），搬前要先把这两者就近收敛。
- **区域/分组弹窗 5272–5293**：已是 `RegionManagerModal`（135 行），只搬包装（22 行，可不搬）。

### 用户与权限页（5298–5672）

注意：界面上的 active 只有 `users`，**权限管理 + 定时邮件 + 系统操作日志三块同一页**（`active === "users"` 下依次渲染），不是三个独立页面。

- **权限管理 5298–5427（130 行，等级中）**：`PermissionManagementPage` 壳 + 面板头「团队成员 / 管理登录权限与角色范围」+ 新增权限组（`setEditingPermissionGroupId/setPermissionGroupName/setPermissionGroupPermissions/setPermissionGroupModal`）+ 成员列表（`sortedUsers`，编辑 `openUserEdit`、重置密码 `resetUserPassword`、启停 `toggleUserStatus`、删除 `removeUser`）+ `Edit3/Trash2` 图标。建议 `UsersPermissionsSection`，props 值与回调。`PermissionTree`（28 行）已在组件。
- **定时邮件 5430–5582（153 行，等级中）**：`section.email-schedule`，启用开关（非管理员 disabled）、发送频率 每天/每周/每月、每周发送日、收件人 `emailRecipientsInput`、`emailServiceStatus`、保存 `saveEmailSchedule`、预览 `openReminderDraft`。`emailSchedule` 是持久化状态（服务端字段 `email_schedule`，见 `services/`）。建议 `EmailScheduleSection`，props = `emailSchedule, emailRecipientsInput, emailServiceStatus` + `onToggle/onFrequencyChange/onWeeklyDayChange/onRecipientsChange/onSave/onPreview`。等级中（状态机 + 保存副作用）。
- **系统操作日志 5585–5672（88 行，等级低）**：折叠、搜索 `auditSearch`、`ScrollableRecords` 表头（时间/操作人/动作/数据类型/详细说明）、`auditPageEntries.map`（`AuditAction` 映射 新增/修改/删除/安全操作/发送）、空态、分页。建议 `AuditLogSection`，props = 条目 + 分页 + `onSearch/onToggleCollapse/onPageChange`。等级低，**最适合当样板**（无跨域依赖，只有 `auditLogs` 与分页）。

## 弹窗块明细

弹窗统一挂在 `main` 之后的根 div，由布尔 state 或对象 state 守卫；`clientModal`、`recordModal`、`customerInfoModal`、`permConfirm` 等**块内 state 为 0**（值全部来自 props/派生），搬动成本最低，`RecordModal` 的 20 个标识符全部是派生值/函数。

| 组 | 块（行号） | 依赖要点 | 建议 |
| --- | --- | --- | --- |
| 基础资料（低） | 费用类型 5942 / 业务经理 6006 / 供应商 6072（含搜索+分页） / 成本类型 6190 / 日常费用类型 6464 / 报销人 6529 | 每块 2 个表单 state + 3 个 save/remove 回调 + 类型/人员数组；`Modal` + `Check/Plus/Edit3/Trash2` | 各自一个 modal 组件，props = 名称/编辑 id/数据 + `onSave/onRemove/onChange/onClose`。等级低 |
| 客户（低） | 新增/编辑 5682（183 行，0 state）、客户分组 5867 | `formClient/saveClient/clientGroups/regionCatalog/inventoryClientCreated/Closed`；`compareTextLength` | `ClientEditModal`（纯 props，第一个可搬）、`ClientGroupModal` |
| 单据（中） | 费用记录 6257（205 行，0 state）、回款 6724（154 行，4 个拆分收款 state）、成本 6903（169 行，8 state + 附件）、日常费用 6591（131 行，5 state） | `formRecord/formPayment/formCost/formDailyExpense`、附件面板 `AttachmentPanel`、`PaymentAccountSelect`、`InventorySearchPicker`、`money/invoiceTypes` | `FeeRecordModal/Invoice...`：`FeeRecordModal` 低、`DailyExpenseModal` 低、`PaymentModal` 中（`receiptSplits` 数组编辑）、`CostModal` 中（14 派生 + 11 组件 import） |
| 公司信息（低） | 4521 / 7074 | 表单 + 附件 + 密码显隐 | `CompanyInfoModal`、`CustomerInfoModal` |
| 权限（低-中） | 权限组 7142（119 行，5 state）、保存确认 7263、用户 7301、修改密码 7396 | `permissionGroups/permissionHierarchy/PermissionTree`、`userModal/formUser`；`passwordModal/newPassword/confirmPassword` | `PermissionGroupModal`（中）、`UserModal`、`PasswordModal`；确认框并入权限组组件 |
| 发票明细三件套（低） | 6879 明细、6880–6888 来源选择、6889–6901 未收尾款 | `businessInvoiceSource && invoiceLedgerView`、`paymentInvoiceSources`、`directCostPaymentId` | `InvoiceDetailBranches`（三块合计 22 行，其中两个是懒加载包装的 pass-through，只搬条件与 props 拼装） |

## 不建议拆的区块及理由

| 区块 | 行号 | 理由 |
| --- | --- | --- |
| 侧栏包装 `<AppSidebar>` | 4263–4295 | 组件已在 `components/AppSidebar.tsx`；剩下 33 行只是注入 `renderClientGroup` 与 `hasFilteredClients`。抽出后只是把回调再传一层，无收益 |
| 移动菜单遮罩 | 4257–4262 | 6 行、单回调，拆出反而增加 props 面 |
| `<main>` 容器 | 4296–5674 | 页面分支公共布局（page-shell / active-* 类名），拆开会迫使每个分支重复传 5–6 个样式参数；等页面块搬完后再评估 |
| 登录页 | 2388–2501 | 与 auth 状态机（`authChecking/identifier/password/passwordVisible/loginError`、`/api/auth/login`、成功后重置 pageHistory/active/selectedId/展开态）紧耦合；拆出要连带搬登录提交与状态，超出「搬 JSX」范围 |
| 资金页审批分支 | 无 JSX | `approvals` 只有权限位与标题分支；`FinanceApprovals.tsx` 从未挂载且 effect 会强制改回 funds。**没有可拆的块**，别为民用造一个组件 |
| 懒加载包装（工资/账户/库存/退款/日常费用单据） | 4485/4618/4619/4707/4708 | 各 1 行 `DeferredModule` 调度，拆出只增加条件传递；真正的大头在 `InventoryPanel`(867)、`PayrollPanel`(169)、`FundsAccounts`(181) 内部 |
| 区域/分组管理弹窗包装 | 5272–5293 | 已是 `RegionManagerModal`(135 行)，App 只拼 props |
| Toast | 5676–5679 | 4 行、纯渲染，搬到布局组件还会引入反向依赖 |
| 动画/下载/附件等横切逻辑 | — | `document.querySelector(".topbar h2")` 覆写（2298–2307）、`body.classList` 的权限类（2309–2342）不属于页面块，按原逻辑留在容器 effect 里，搬顶栏时只保留选择器或改 ref |

## 与票面预定切分的差异

1. **资金页没有 approvals 的 JSX**：`setFinancialView('approvals')` 会被 2242–2244 的效果立即改回 `'funds'`；`src/components/FinanceApprovals.tsx`（115 行）从未被 import/挂载；`AppSidebar` 也没有「付款审批」入口，只有标题三元里残留 approvals 分支（4399 一带）。票面「资金页分支包含 approvals」在代码上只剩权限位与标题，**没有页面可搬**。
2. **suppliers / supplierPurchases / supplierReturns 不是 App 分支**：全部由 `<InventoryPanel view=...>`（4707）承接，与库存工具槽 id 联动。票面「资金页分支含 suppliers」实际落在库存域，不要到资金分支里找。
3. **审计页、邮件设置不是独立 active 页面**：两者都在 `active === "users"` 下（邮件 5430–5582、审计 5585–5672），与权限管理同屏。若按「独立页面组件」拆，需要连页面壳与 `active` 语义一起改。
4. **客户详情是 4 个 tab**，票面只列了费用/回款/成本，漏了**运维资料**（5222–5268，47 行，依赖 `auditLogs/users/customerInfoOperator`）。
5. **客户目录页未在票面点名**：`renderRegionDirectoryFilters` 3701–3957（257 行）是客户域最大单块之一，比多数票面点名的块都大。
6. **弹窗体量被低估**：18 个弹窗合计 1,724 行，多于票面点名的多数页面块，且大半是 0 状态纯 props（`clientModal`、`recordModal`），应作为**并行第二批**而不是收尾零活。
7. **库存「导航包装」几乎不存在**：只剩 4707 一行的 props 调度，拆分价值为零；真正要拆的是 `InventoryPanel` 内部（867 行，另案）。

**替代切分**：按本表 45 行执行；先零依赖弹窗、再纯展示页面、再客户详情/tab、最后顶栏与邮件。客户详情成本 tab 单独一批。

## 建议拆分批次与风险

| 批次 | 内容 | 预计行数 | 风险 |
| --- | --- | --- | --- |
| 0 | 删死代码 `renderRegionDirectory`（3958–3970，13 行）、`renderAuditRows`（4000–4023，24 行） | −37 | 无（全文件无调用点；`ClientDirectory` 仅在死函数里使用，删除后 import 也一并清） |
| 1 | 纯 props 弹窗：客户编辑、费用记录、公司信息、运维资料、用户、密码、五个基础资料、日常费用弹窗、权限确认 | ~1,100 | 低；注意 props 面大，但都是值/回调 |
| 2 | 低依赖页面：审计日志、收款提醒、发票台账分支、零星付款分支、公司信息列表 | ~230 | 低；分页/筛选回调要齐 |
| 3 | 中依赖页面：概览、日常费用、利润分析、权限管理、客户目录页 | ~600 | 中；跳转套餐（`setActive/setSelectedId/setFinancialView`）要显式回调化 |
| 4 | 高依赖：客户详情 4 tab、定时邮件、顶栏、成本/回款弹窗 | ~950 | 高；成本 tab 牵三域、顶栏有 h2 覆写、回款有拆分收款状态机 |
| 合计 | 45 块 | ~3,480 | — |

**开工前的硬约束**：

- 拆出的文件放 `src/components/pages/` 与 `src/components/modals/`（仍在 components 层=4，不改变层级方向）；按仓库纪律，同提交要更新 `docs/module-boundaries.md` 与 `scripts/check-boundaries.mjs` 里的目录约定，并跑 `npm run gate`。
- 状态仍留在 App 的 hooks（`useRecordDomain`、各领域 hooks）；本图只搬 JSX 与回调，不搬状态归属，否则会和正在进行的 records/payments 搬迁冲突。
- 每个块搬完立刻核对行号（下表锚点），别攒到最后统一改。

## 行号重查锚点

文件一变，用 `grep -nE`（或本仓库的 grep 工具 / PowerShell `Select-String -Pattern`）按区块特征重新定位行号：

```text
顶栏            grep -nE "mobile-nav-backdrop|eyebrow|product-page-tools" src/App.tsx
概览            grep -nE "dashboard-overview|dashboard-filter|DashboardOperatingSummary" src/App.tsx
公司台账面板    grep -nE "renderCompanyExpenseAnalysisPanel|company-expense-analysis" src/App.tsx
公司信息        grep -nE "<CompanyInfoPanel|companyInfoModal" src/App.tsx
日常费用        grep -nE "dailyExpensesCollapsed|DailyExpenseTable|openDailyExpenseModal" src/App.tsx
资金分支        grep -nE "InvoiceLedger|reminderRecords|UnpaidCostsPanel|ProfitAnalysisPanel" src/App.tsx
库存            grep -nE "<InventoryPanel" src/App.tsx
客户目录        grep -nE "renderRegionDirectoryFilters|client-card|当前显示" src/App.tsx
客户详情        grep -nE "<FeeDetailPage|visibleRecordTab|cost-record-selector" src/App.tsx
用户与权限      grep -nE "PermissionManagementPage|email-schedule|audit-log" src/App.tsx
弹窗            grep -nE "clientModal|recordModal|paymentModal|costModal|permissionGroupModal" src/App.tsx
```

死代码复核：`grep -nE "renderRegionDirectory\(" src/App.tsx`、`grep -nE "renderAuditRows" src/App.tsx`——应只剩定义行，没有调用。
