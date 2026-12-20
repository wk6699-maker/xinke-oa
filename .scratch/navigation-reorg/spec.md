# 侧栏导航重组：发票、借款、退款、公司费用四处的归属与合并

Type: spec
Status: ready-for-agent
Blocked by: none

> **后续变化（2026-12-19 起，票 01–07 之后）**：本规格描述侧栏导航重组（已在 2026-12-17 前后实施完毕）。其中的**资金相关流程已被取代**：文中所有「登记后进入资金核实的待核实队列」「从资金核实页点来源编号」「待核实付款明细」「资金核实页」均指旧流程——2026-12-19 起 8 类来源登记保存即入账，不再有资金核实页签，也没有核实 / 驳回 / 撤销核实动作；来源跳转改在「资金账户管理 → 账户流水」页点来源编号（`FundsLedger` 的 `onOpenSource` → `openFundsBusiness`）。另：票 01–07 之后侧栏还有两处变化——「公司费用付款管理」重新出现在财务管理组（日常费用登记付款 + 工资登记付款两页签），「供应商采购结算」在财务管理组，原「客户零星付款管理」入口已下线（手工成本并入供应商采购结算）。本文其余导航落点与页签结构仍有效，以 `docs/current-state.md` 与 `GLOSSARY.md` 为准。

## Problem Statement

侧栏现在有两条二级线：财务管理六个入口、公司台账管理四个入口。这两条线的划分已经和业务事实对不上，四处具体的错位各自造成一种麻烦。

**发票台账挂在财务管理下，但它不碰钱。** 发票台账管的是收票与开票的凭证，登记一张发票不改变任何资金账户余额，要等付款或收款走资金核实才动钱。它被放在财务管理里，是因为当初建这个板块时财务组先有了位置。结果是财务组里混着一个纯凭证页，而真正该放凭证的台账组里没有它。

**借款还款挂在公司台账下，但它是纯粹的现金进出。** 借出、收回、借入、归还四个动作全部走资金核实、全部改变资金账户余额，与工资、日常费用那种「先记一笔费用、再谈付款」的性质不同。它现在在台账组里，财务人员核对资金进出时要跨到台账组去找。

**客户退款与供应商退款是同一件事的两面，却被拆成两个平级入口。** 两个页面各自挂在财务管理下，一个叫「客户退款管理」、一个叫「供应商退款管理」。想看清「这个月一共退出去多少」，得在两个入口之间来回切。更麻烦的是两者的准入条件不对称：客户退款只要一个权限键，供应商退款要三个键同时齐备，所以同一个板块对同一个账号可能只露出半边，用户在侧栏看不出这是「一回事的两面」，只看到两个名字相近的项。

**工资与日常费用现在有三个入口，能力被切散在三处。** 「工资管理」是完整的工资面板——登记、编辑、导入、导出、打印工资条全在里面，但它不含付款汇总；「日常费用管理」只负责录和改日常费用；而「公司费用付款管理」已经有了日常费用页签与工资记录页签，前者复用日常费用面板，后者只有六列汇总与登记付款。同一件事被切成三个入口，录工资要去一个、看这个月发了多少要去另一个、给工资登记付款要去第三个。财务在三个页面之间对着数，没有一处能一次看完「这个月公司花了多少、发了多少、还有多少没付」。

**想让台账组再挂子板块，现在没有机制。** 台账组是四个平级的一级页面（工资管理、借款还款、日常费用、公司信息），点父级按钮只展开子菜单、不跳转。财务管理那边有「一个一级页面 + 二级子视图」的机制，台账组没有。更要紧的是 `companyExpenses` 这个一级视图值现在是个僵尸：`src/App.tsx:1713` 的父级按钮只 `setCompanyExpensesExpanded` 做展开切换、不设置它；`src/services/appBootstrap.ts:592-597` 把旧存储里的 `active === "companyExpenses"` 改写成 `financial + companyExpensePayments`；全仓搜 `setActive('companyExpenses')` 无任何命中。类型里有它、`src/services/pageTitles.ts` 给它配了「公司台账管理」的标题，但没有任何活路径会进入它。

## Solution

把四条需求做完之后，侧栏是两条对称的二级线，每条线内部都是「一个一级页面 + 若干二级子视图」，与财务管理现有的机制同构。

**财务管理（5 项）**：资金账户管理、退款管理、借款还款管理、供应商采购结算、客户零星付款管理

**公司台账管理（3 项）**：发票台账管理、公司费用管理、公司信息管理

**删掉两个入口**：工资管理、日常费用管理。前者的完整能力并入「公司费用管理」的「工资管理」页签，后者的能力并入同板块的「日常费用」页签。

四条需求各自的落点：

| 需求 | 现状 | 目标 |
| --- | --- | --- |
| ① 发票台账 | `active='financial'` + `financialView='invoices'` | `active='companyExpenses'` + `companyExpenseView='invoices'` |
| ② 借款还款 | `active='borrowing'`（平级一级页面） | `active='financial'` + `financialView='borrowing'` |
| ③ 退款 | `financialView='customerRefunds'` 与 `financialView='supplierReturns'` 两个平级项 | `active='financial'` + `financialView='peerRefunds'`，页内两个页签（供应商退款管理、客户退款管理） |
| ④ 公司费用 | `financialView='companyExpensePayments'`，两页签 | `active='companyExpenses'` + `companyExpenseView='companyExpensePayments'`，三页签（日常费用、工资管理、工资记录） |

**地基：台账组引入 `companyExpenseView` 子视图。** 复用 `companyExpenses` 这个僵尸一级值当容器，新增 `companyExpenseView` 二级状态，取值与财务组的 `financialView` 完全对称。① 与 ④ 都挂在这一个机制上：① 挂 `invoices`、④ 挂 `companyExpensePayments`、公司信息挂 `companyInfo`。这样一处机制解两个需求，顺带把僵尸值救活，台账组也从「四个平级页面」变成与财务组同构的形状。

**页签外壳统一复用资金账户管理。** ③ 与 ④ 都要求「页面风格参考资金账户管理」。资金账户管理的外壳是 `.inventory-page` → `.financial-record-panel` → `.supplier-accounting-header`（`h3` 标题 + 工具栏）→ `.funds-tabs-row`（页签行 + 右侧动作区）→ 内容区，页签是 `role="tablist"` 包一组 `role="tab"` 按钮、每个页签一个 `role="tabpanel"`。这套外壳与页签机制原样复用，不新造。③ 的两个页面外壳本来就已经是这一套（`src/components/CustomerRefundManagement.tsx:125-128`、`SupplierSettlementDetails` 的 `standalone` 模式），缺的只是一层页签行。

**退款的两个页签各自判权限、只渲染有权限的那个。** 客户退款与供应商退款的准入条件不同，不能用一个布尔决定整块板块的可见性。做法照资金账户管理：`src/components/FundsAccounts.tsx:50` 的 `fundsSections.filter(...)` 按各自权限键过滤出可见页签，只渲染过滤后的结果。退款板块的可见性是两个条件的并集，页签列表是两条权限各自判定后的并集。

**公司费用管理的可见性必须显式包含「查看本人工资条」。** 这是本次改动最容易漏的一处功能回退：`payrollOwn` 是普通员工看自己工资条的唯一入口，勾选它时 `src/services/permissions.ts:64` 只补 `companyExpenses` 与 `payrollKeys`。走这条路删掉「工资管理」入口后，如果板块可见性仍只认 `companyExpenses` 一个键，普通员工就再也看不到自己的工资条。

## User Stories

### 侧栏形状

- US1. 作为财务人员，我在侧栏看到「财务管理」下是资金账户管理、退款管理、借款还款管理、供应商采购结算、客户零星付款管理五项，与「钱怎么进出」这条线对应，不需要在财务组和台账组之间来回跳。
- US2. 作为财务人员，我在侧栏看到「公司台账管理」下是发票台账管理、公司费用管理、公司信息管理三项，与「凭证与内部费用」这条线对应。
- US3. 作为财务人员，我在侧栏看不到「工资管理」与「日常费用管理」两个独立入口，它们的能力在「公司费用管理」里能找到，不会以为功能被删了。
- US4. 作为只有部分财务权限的账号，侧栏里财务组与台账组只显示我有权限的项，父级按钮的展开状态与我的权限集合一致，不会展开出空组。

### ① 发票台账

- US5. 作为财务人员，我从「公司台账管理」点进「发票台账管理」，看到的是和以前一样的发票列表、同样的工具栏与登记按钮，只是入口换了位置。
- US6. 作为财务人员，我在发票台账里点某条发票的客户名或来源单据，仍然能跳到对应的客户页或来源记录，跳转行为与搬家前一致。
- US7. 作为只有发票权限的财务人员，我打开系统时落在「公司台账管理」的发票子视图上，不会落到财务组或空白页（旧持久值 `financialView='invoices'` 读回时迁到容器）。实测更正：资金核实目前不产生发票来源条目——`src/services/fundsHistoryPresentation.ts:7-16` 的 `fundsSourceLabels` 只有 8 种来源（客户收款/客户退款/供应商付款/供应商退款/客户零星付款/工资发放/日常费用付款/借款），`openFundsBusiness` 也没有 invoice 分支，因此「从资金核实点发票来源编号」这条路径在当前系统不存在，本规格不新增该入口；发票台账内部的来源跳转仍由 US6 覆盖。

### ② 借款还款

- US8. 作为财务人员，我从「财务管理」点进「借款还款管理」，看到的是和以前一样的借款还款列表、筛选与借还人名册，只是入口换了位置。
- US9. 作为财务人员，我在借款还款页登记一笔借出或收回，保存后这笔记录进入资金核实的待核实队列，与搬家前一致。（**旧流程**：现行借款登记保存即入账，不再有待核实队列。）
- US10. 作为财务人员，我从资金核实页点一条借款来源编号，仍然落到借款还款页并带上定位关键字，落地后的侧栏高亮在「财务管理」组下。（**旧流程**：现行在账户流水页点来源编号，落点不变。）
- US11. 作为权限管理员，我在权限组里勾选「借款还款管理」时，被自动补上的父级是财务管理而不是公司台账管理，权限树与侧栏的实际位置一致。

### ③ 退款

- US12. 作为财务人员，我从「财务管理」点进「退款管理」，页面顶部是页签行，两个页签是「供应商退款管理」与「客户退款管理」，点页签在两者之间切换，不离开当前板块。
- US13. 作为财务人员，我在「供应商退款管理」页签里看到供应商退款明细、工具栏与导出，在「客户退款管理」页签里看到客户退款记录与工具栏，两个页签的外壳与资金账户管理一致。
- US14. 作为只有客户退款权限的账号，我进「退款管理」只看到「客户退款管理」一个页签，看不到供应商退款页签，也不会看到一个点不动的空页签。
- US15. 作为只有供应商退款权限（进销存 + 库存成本 + 供应商退款三键齐备）的账号，我进「退款管理」只看到「供应商退款管理」一个页签。
- US16. 作为两套权限都有的账号，我进「退款管理」看到两个页签，切换时各自的数据与筛选状态互不干扰。
- US17. 作为财务人员，我从资金核实页点一条供应商退款来源编号，落到「退款管理」并自动切到「供应商退款管理」页签、定位到那一条；点一条客户退款来源编号，落到同一板块并切到「客户退款管理」页签。（**旧流程**：现行在账户流水页点来源编号，落点不变。）
- US18. 作为财务人员，我在「退款管理」里切页签后刷新页面，回到的是同一个页签，不是每次都跳回第一个。

### ④ 公司费用

- US19. 作为财务人员，我从「公司台账管理」点进「公司费用管理」，页面顶部是页签行，三个页签是「日常费用」「工资管理」「工资记录」，点页签在三者之间切换。
- US20. 作为财务人员，我在「日常费用」页签里录入一条日常费用，可以选择付款状态（未付款／已付款），选已付款时在同一弹窗里填付款账户与凭证，保存后费用与待核实付款明细一起落地——与票 04 已实现的行为一致。（**旧流程**：现行录入与付款分离，日常费用录入不再选付款状态与账户，付款统一在公司费用付款管理「日常费用登记付款」页签登记、保存即入账。）
- US21. 作为财务人员，我在「工资管理」页签里登记工资、修改工资、导入工资、下载模板、导出与打印工资条——这些能力在搬家前只在独立的「工资管理」入口里有，搬家后必须在这里完整可用。
- US22. 作为财务人员，我在「工资记录」页签里按月区间、状态与员工筛选工资记录，看到工资费用与已发放工资的汇总，并给某条工资登记付款——与票 04 已实现的行为一致。
- US23. 作为普通员工（只有「查看本人工资条」权限），我仍然能看到「公司台账管理」下的「公司费用管理」并进到「工资管理」页签，看到的是我自己的工资条，不是空白页。
- US24. 作为财务人员，我从资金核实页点一条工资付款来源编号，落到「公司费用管理」并自动切到「工资记录」页签、定位到那一条；点一条日常费用付款来源编号，落到同一板块并切到「日常费用」页签。（**旧流程**：现行工资 / 日常费用付款来源编号落到「公司费用付款管理」对应页签，不再落公司费用管理。）
- US25. 作为财务人员，我在「公司费用管理」里切页签后刷新页面，回到的是同一个页签。

### 导航状态与兼容

- US26. 作为老用户，我升级前停在「公司费用付款管理」页，升级后打开系统，落在「公司台账管理」下的「公司费用管理」，不是被弹回总览。
- US27. 作为老用户，我升级前停在「发票台账管理」或「工资管理」或「日常费用管理」或「借款还款管理」，升级后打开系统，分别落在它们的新位置，不是被弹回总览。
- US28. 作为使用者，我在四个板块之间来回点，用浏览器的前进后退能回到上一个停留的页面，侧栏高亮跟着走。
- US29. 作为使用窄屏的用户，我打开移动端菜单，看到的二级项与桌面端一致（财务管理五项、公司台账管理三项），点开分组能看到完整子项。

## Implementation Decisions

### 台账组引入 `companyExpenseView`，复用 `companyExpenses` 这个僵尸值

不新造一级视图值。`companyExpenses` 已经在类型联合里、已有「公司台账管理」的标题、已有旧值迁移逻辑，只是没有活路径进入它。把它扶正为台账组的容器一级值，新增二级状态 `companyExpenseView`，与 `financialView` 同构：

- `src/App.tsx` 新增 `companyExpenseView` 状态，类型联合 `'invoices' | 'companyExpensePayments' | 'companyInfo'`
- `src/components/PageAssembly.tsx` 增加 `ctx.active === 'companyExpenses'` 分支，按 `ctx.companyExpenseView` 分发三个子视图
- 侧栏台账组父级按钮的 `onClick` 从「只 toggle」改成「设置 `active='companyExpenses'` + 展开子菜单」
- 四个旧的平级 active 中，`payroll` 与 `dailyExpenses` 删除（能力并入板块），`borrowing` 删除（移到财务），`companyInfo` 迁入容器

为什么不新造一个 `ledger` 之类的值：`companyExpenses` 的语义（公司台账）正好就是容器要表达的意思，另造一个值会让类型里同时存在两个语义相同的值，而旧值迁移逻辑还得再改一次。扶正它是净减少一个概念。

`companyInfo` 从独立一级页面迁入容器，是为了让台账组与财务组完全对称——两组都是「一个一级页面 + 二级子视图」，装配层只需要一种分发模式。它不依赖 `active` 的值，迁入只是换一个入口路径，内部功能不动。

### 两个组的外壳与页签机制统一复用资金账户管理

资金账户管理的外壳与页签已经是本仓的标准做法，`docs/ui-constraints.md:9` 把页签的尺寸与配色定死（`padding: 7px 10px`、1px 边框、圆角 5px、字号 13px、选中 `#08755b`、未选中 `#254b3c`）。③ 与 ④ 直接套这一套，不新写 CSS 规则、不新造页签组件。

- ③ 的两个页面外壳已经是 `.inventory-page` + `.financial-record-panel` + `.supplier-accounting-header`，加一层 `.funds-tabs-row` 包 `role="tablist"` 即可，页面主体不动
- ④ 的 `src/components/CompanyExpensePage.tsx` 已有 `role="tablist" aria-label="公司费用付款管理页签"` 与 `ExpenseTab = "daily" | "payroll"`，把 `ExpenseTab` 扩成三值、页签行换成与资金账户管理同款，页面主体（日常费用面板、工资面板、工资记录汇总）各自嵌入

页签状态走 `useNavigationSnapshot` 的内存快照，不改 URL——这与财务二级视图的现状一致（`yunqiao-financial-view` 存 localStorage，页签状态不进 URL）。

### 权限键全部沿用，只改父子联动与准入判定

不新开任何权限键。板块可见性、页面准入、按钮显隐继续用现有键。但有三处联动必须跟着改向，否则权限树会与侧栏的实际位置自相矛盾：

1. **借款还款的父级从台账改到财务。** `src/services/permissions.ts:194-197` 现在勾 `borrowingView`/`borrowingEdit` 时补的是 `companyExpenses`，改为补 `financial`。
2. **发票台账的父级从财务改到台账。** `src/services/permissions.ts:162-169` 的 `invoiceLedgerView` 分支现在补 `financial`，改为补 `companyExpenses`。
3. **公司费用的准入要含「查看本人工资条」。** `src/hooks/usePermissionModule.ts:49` 的 `canViewCompanyExpenses` 只认 `companyExpenses` 一个键。板块可见性改成 `canAccess('companyExpenses') || canAccess('payroll') || canAccess('payrollOwn') || canAccess('dailyExpenses')`，与 `src/components/pages/pageHandlers.ts:127` 现有的准入条件（`canViewCompanyExpenses && (canAccess('payroll') || canAccess('payrollOwn'))`）对齐。

`src/components/PermissionGroupModal.tsx:43-44` 的父子树同样要改：`borrowingView` 挂到 `financial` 下、`invoiceLedgerView` 挂到 `companyExpenses` 下。

### 退款的可见性是两条权限的并集，页签各自判

客户退款的准入是单个键 `customerRefunds`，供应商退款的准入是 `inventory` + `inventoryCost` + `supplierReturnView` 三键齐备。所以：

- 板块可见性：`canAccess('customerRefunds') || (canAccess('inventory') && canAccess('inventoryCost') && canAccess('supplierReturnView'))`
- 页签列表：两个页签各自按自己的条件判定，过滤掉不可见的，只渲染剩下的
- 只显示一个页签时，页签行照常显示（不是藏起来），用户能看出这个板块还有另一面、只是自己没权限

照 `src/components/FundsAccounts.tsx:50` 的 `fundsSections.filter(...)` 做，不新造过滤机制。

### 公司费用管理的三个页签与工资能力的补齐

票 04 的「工资记录」页签只有六列汇总与登记付款，**没有登记、编辑、导入、导出、打印工资条**——这些能力全在 `src/components/PayrollPanel.tsx` 里（`src/components/PayrollPanel.tsx:140` 起：月份筛选、员工搜索、状态筛选、工具栏的「导入」「下载模板」「登记工资」、`payrollExport` 控制的导出、九列表格、导入预览弹窗）。删掉独立的「工资管理」入口而不把这块搬进板块，就是功能回退。

所以「公司费用管理」是三个页签：

1. **日常费用**：复用 `DailyExpensesPanel`，行为与票 04 一致
2. **工资管理**：复用 `PayrollPanel`，完整能力，这是补上的那部分
3. **工资记录**：复用 `CompanyPayrollSummary` 与登记付款，行为与票 04 一致

三个页签的默认落在「日常费用」，与票 04 一致。`src/components/pages/PayrollView.tsx` 现有的准入条件（`canAccess('payroll') || canAccess('payrollOwn')`）搬进页签判定，`PayrollPanel` 的 `readOnly={session.role === '查看者'}` 与 `canAccess` 传参原样保留。

「工资管理」与「工资记录」并存不重复：前者是录入与编辑的场所（含完整的行内操作），后者是汇总与付款的场所（含登记付款与来源定位）。票 04 的规格已经把「付款职责」从工资面板剥离，两者职责不重叠。

### 旧导航值迁移

`src/services/appBootstrap.ts:570` 的 `readNavigationState` 是导航持久化的唯一入口，四处旧值在这里改写：

- `active === 'companyExpenses'` 的旧存储（历史上曾指向费用统计页）→ `active='companyExpenses'` + `companyExpenseView='companyExpensePayments'`。现在的逻辑是改写成 `financial + companyExpensePayments`，方向反过来。
- `financialView === 'invoices'` → `active='companyExpenses'` + `companyExpenseView='invoices'`
- `financialView === 'companyExpensePayments'` → `active='companyExpenses'` + `companyExpenseView='companyExpensePayments'`
- `financialView === 'customerRefunds'` 与 `'supplierReturns'` → `financialView='peerRefunds'`，并记住应该落在哪个页签（客户→客户页签、供应商→供应商页签）
- `active === 'payroll'` → `active='companyExpenses'` + `companyExpenseView='companyExpensePayments'` + 工资管理页签
- `active === 'dailyExpenses'` → `active='companyExpenses'` + `companyExpenseView='companyExpensePayments'` + 日常费用页签
- `active === 'borrowing'` → `active='financial'` + `financialView='borrowing'`

`src/services/pageAccess.ts` 的回退逻辑有三处要改，不止一处：

1. **`src/services/pageAccess.ts:120-122` 的反向改写要拆掉。** 现在 `preferred === "companyExpenses"` 时返回 `{ page: "financial", financialView: "companyExpensePayments" }`，注释写着「公司台账权限的落位是『公司费用付款管理』，它现在挂在财务管理之下」。走 A 之后台账组就是自己的容器，这个改写要拆掉，直接返回 `{ page: "companyExpenses", companyExpenseView: "companyExpensePayments" }`。
2. **`src/services/pageAccess.ts:111-117` 的客户退款落位改成新板块。** 现在返回 `financial + customerRefunds`，改成 `financial + peerRefunds` 并落在客户页签。
3. **`src/services/pageAccess.ts:126-133` 的 `preferredPage` 四个台账值要合并。** 现在依次判 `companyExpenses` / `dailyExpenses` / `companyInfo` / `payroll` 四个落点，合并成一个 `companyExpenses` 容器后，四个判断并成一个，落点由 `companyExpenseView` 区分（有 `payroll` 或 `payrollOwn` 落工资管理页签、只有 `companyInfo` 落公司信息、只有 `dailyExpenses` 落日常费用）。

另外 `canStayOnPage`（`src/services/pageAccess.ts:49-70`）与 `canStayOnFinancialView`（`:72-94`）的判定也要跟着改：`page === "payroll"` / `"borrowing"` / `"dailyExpenses"` / `"companyInfo"` 四个分支消失，`companyExpenses` 分支按 `companyExpenseView` 逐项判；`financialView === "customerRefunds"` / `"supplierReturns"` / `"invoices"` 三个分支换成 `peerRefunds` 与 `borrowing` 两个新分支。

不改这三处，一个失去权限的账号会被弹到一个已经不存在的页面，或者弹到新容器却不知道该显示哪个子视图。

### 文档同步

`docs/ui-constraints.md` 有两处在本次改动后直接失效，同提交改：

- `:5` 的「财务二级板块」清单要从六个减到五个，去掉发票台账、客户退款、供应商退款，加退款
- `:19` 的「公司台账各页（工资管理 / 借款还款 / 日常费用 / 公司信息）」与「原『费用统计』已并入财务管理下的『公司费用付款管理』」整段失效，改成台账组的三个子视图与公司费用管理的三个页签
- `:20` 的「借款还款页签」描述要跟着 ② 挪到财务管理下

新增一条架构决策记录（`docs/adr/` 下编号 0007），记四件事：为什么台账组引入子视图而不是继续用平级页面、为什么扶正 `companyExpenses` 而不新造值、为什么退款的两个页签各自判权限而不是合并成一个父键、为什么公司费用管理要保留「工资管理」与「工资记录」两个页签。

### 命名与术语

需求原文写的是「往来退款管理」，实施定名为「退款管理」（2026-12-13 用户决定）。定名依据：`GLOSSARY.md:118` 在「借款还款」词条下把「往来」列为 Avoid，`:120` 也把「往来人员」列为 Avoid，而本板块指的是客户退款与供应商退款的合称，用「退款管理」既准确又避开被列为 Avoid 的「往来」。票面、侧栏文案与 `pageTitles` 一律用「退款管理」。

处理方式：在 `GLOSSARY.md` 里给「退款管理」立一个词条，写明它指客户退款与供应商退款的合称，并注明「往来退款管理」为已废弃的旧写法。

「公司费用管理」与既有的「公司台账管理」不同名不同层，不冲突；但两者都以「公司」开头，容易被读混。界面上一律写全称「公司费用管理」，不简写成「费用管理」。

## Testing Decisions

### 什么算好测试

只测外部可观察的行为：给定一组权限与一个导航状态，断言侧栏渲染出哪些项、页面分发到哪个视图、页签渲染哪几个；或起真实服务发 HTTP 请求，断言落库内容。不断言内部函数调用次数、不断言 `companyExpenseView` 这个状态变量本身、不为测试暴露内部结构。

对导航重组这类改动，最有价值的测试是「权限 → 侧栏可见项集合」与「导航状态 → 渲染的页面」这两条映射的断言，因为它们才是改动的实质；「某个回调有没有被调用」这种断言在重构里只会制造噪音。

### 接缝

- **导航状态解析**：`readNavigationState` 是纯函数式入口，直接喂 `localStorage` 值、断言返回的 `active` / `financialView` / `companyExpenseView` 组合。旧值迁移的七条分支每条一个用例。
- **侧栏渲染**：给定一组 `canView*` 布尔与一个 `active` 组合，断言渲染出的二级项文本集合与高亮项。这是 `tests/e2e/mobile-layout.spec.ts` 已在用的做法，单元层可以用 React Testing Library 做同样的事，跑得快、不必起服务。
- **页面分发**：`usePageAssembly` 的输入是一个上下文对象，喂不同的 `active` + 子视图组合，断言渲染出哪个 View。已有 `tests/unit/` 下同类用例可参照。
- **页签权限过滤**：给退款板块两个权限的不同组合（只有客户、只有供应商、两者都有、都没有），断言渲染的页签集合。
- **端到端**：真实点击侧栏、切页签、刷新后回到同一页签。这是唯一能验证「侧栏文案与点击路径」这条链路的层。

### 要重写的既有用例

- `tests/e2e/mobile-layout.spec.ts:114-115` 是**侧栏全集断言**，两行都要重写：财务管理那行去掉发票台账管理、客户退款管理、供应商退款管理，加退款管理；公司台账那行去掉工资管理、日常费用管理，加发票台账管理、公司费用管理。
- `tests/e2e/company-expense-payments.spec.ts` 里所有 `openSub(page, '财务管理', '公司费用付款管理')` 与 `main h2` 的断言都要改成新位置与新标题；`:117` 那个「公司台账管理只展开子菜单」的断言语义变了——父级按钮现在会跳转，断言要改成「点击后落在公司费用管理」。
- 硬编码侧栏文案的测试文件共 24 个（20 个 e2e + 4 个 unit），逐个核对文案是否需要跟着改：
  - e2e：`company-expense-payments`、`cost-payments`、`customer-refund-management`、`customer-returns`、`daily-expense-toolbar`、`forms-mobile`、`funds-accounts`、`funds-role-permissions`、`inventory-actual-funds`、`inventory`、`invoice-allocation`、`invoice-ledger`、`invoice-supplier-costs`、`mobile-layout`、`navigation`、`payroll-payments`、`payroll-submit`、`payroll`、`supplier-payment-funds`、`supplierSettlementTabs`
  - unit：`companyExpensePaymentsPage`、`financeApprovalNavigation`、`overviewNavigation`、`permissionAdmin`
- 权限联动的单元用例：现有断言「勾 `borrowingView` 补 `companyExpenses`」的要改成补 `financial`；「勾 `invoiceLedgerView` 补 `financial`」的要改成补 `companyExpenses`。

### 端到端用例

新增一份 `tests/e2e/navigation-reorg.spec.ts`，覆盖五条用户路径，每条都是「从侧栏点进去、看到预期内容」：

1. 发票台账：从台账组进、看到发票列表、点客户名跳到客户页
2. 借款还款：从财务组进、看到借款列表、侧栏高亮在财务组
3. 退款：从财务组进、切两个页签、各看到对应记录；用只有客户退款权限的账号进、只看到一个页签
4. 公司费用：从台账组进、切三个页签、工资管理页签里能登记工资
5. 普通员工账号：能看到公司费用管理、进工资管理页签看到自己的工资条

这五条与「不测什么」划清界线：只测「点了能不能到、到了能不能用」，不测表格排序、不测导出文件内容、不测弹窗内的字段校验——那些是各功能自己的用例覆盖的。

### 不测什么

- 不测 CSS 尺寸与配色（`docs/ui-constraints.md` 的规则由人工对一遍，不做像素断言）
- 不测页签切换的动画与过渡
- 不测 `localStorage` 里的键名（那是实现细节，测的是「刷新后回到同一页签」这个可观察行为）
- 不测已删除入口的「不存在」（删掉的东西不需要测试证明它不存在，需要的是新入口的测试证明能力还在）

## Out of Scope

- **不做三级菜单。** 用户 2026-12-11 已取消「资金四板块拆成财务管理下三级菜单」这件事，本次四条需求也一律用页内页签，不引入侧栏三级项。
- **不改供应商采购结算与客户零星付款管理的位置。** 它们在财务组内不动。③ 的「退款管理」只收退款两类，付款类留在原处——按「退款」而不是「往来」定义边界，是需求讨论时已定的。
- **不改公司信息管理的内部功能。** 它只换入口路径（从独立一级页面迁入容器），面板本身、字段、加解密、权限都不动。
- **不新开权限键。** 全部沿用现有键，只改父子联动与准入判定。新增父键（如「退款管理」父权限）会让现有权限组需要迁移，收益不抵成本。
- **不把页签状态写进 URL。** 现状是财务二级视图与页签都走 localStorage 与内存快照，本次不改这套机制，也不引入深链。
- **不重写工资与日常费用的业务逻辑。** 只搬入口、改装配；`PayrollPanel`、`DailyExpensesPanel`、`CompanyPayrollSummary` 的内部行为一行不动。
- **不改「总览」下的三个子项**（客户收款提醒、客户利润分析、供应商往来统计）。

## Further Notes

### 本规格推翻票 04 规格的一句话

`.scratch/company-expense-payments/spec.md` 的 User Story 33 写着「公司台账管理下面仍然是工资管理、借款还款管理、日常费用管理、公司信息管理四项，这样这次改动不打乱别的入口」。④ 走 A 之后这句不再成立：工资管理、日常费用管理两个入口被删，借款还款管理移出，台账组换成另外三项。

本规格显式 supersedes 那句话，不视为对票 04 的回退——票 04 定的是「付款职责归拢」，本次定的是「板块归属」。票 04 的实现（付款弹窗、三态派生、撤销回写、来源定位）全部保留，只换容器。读票 04 规格的人应当先读这里。

### 四条需求与票 04 的叠合关系

票 04 已经把 ④ 做了一半：`financial + companyExpensePayments` 的两页签板块已在 main 上（`src/components/CompanyExpensePage.tsx`）。所以 ④ 不是「新建板块」，而是「整体挪位 + 改名 + 补工资录入能力 + 改可见性」。这决定了 ④ 的工作量比需求字面看起来小，但也意味着它必须与 ① 共用同一个地基（`companyExpenseView`），不能单独先做。

### 引用面统计（2026-12-14 实测）

`grep -rn <关键词> src/ tests/ docs/ shared/` 的命中计数，按目录分开列，因为两边的处理方式不同：`src/` 是必须改的实现，`tests/` 是必须核对的断言。

| 关键词 | src/ | tests/ | 合计 |
| --- | --- | --- | --- |
| 财务管理 | 7 处 / 4 文件 | 81 处 / 22 文件 | 107 处 / 36 文件 |
| 公司费用付款管理 | 17 处 / 12 文件 | 34 处 / 8 文件 | 64 处 / 25 文件 |
| 公司台账管理 | 3 处 / 3 文件 | 21 处 / 10 文件 | 27 处 / 16 文件 |
| 发票台账管理 | — | — | 42 处 / 15 文件 |
| 借款还款管理 | — | — | 13 处 / 10 文件 |
| 客户退款管理 | — | — | 15 处 / 12 文件 |
| 供应商退款管理 | — | — | 16 处 / 8 文件 |
| 工资管理 | — | — | 42 处 / 23 文件 |
| 日常费用管理 | — | — | 20 处 / 12 文件 |

含「财务管理」或「公司台账管理」字样的测试文件共 24 个（20 个 e2e + 4 个 unit），逐个列在「要重写的既有用例」一节。`src/` 的命中集中在侧栏、装配层、标题映射与权限联动四处，改完这四处基本就清了。

### 实施票（已拆成 6 张实施 issue）

本规格已拆成 6 张票，全部挂在父票 00 之下，票面在 `.scratch/navigation-reorg/issues/`：

| 编号 | 票 | Blocked by |
| --- | --- | --- |
| 01 | 台账组引入 `companyExpenseView` 子视图机制（含公司信息迁入） | 无 |
| 02 | 借款还款移入财务管理 | 无 |
| 03 | 发票台账移入公司台账管理 | 01 |
| 04 | 退款管理合并板块 | 无 |
| 05 | 公司费用板块补齐「工资管理」页签 | 无 |
| 06 | 公司费用容器化并删两个旧入口 | 01, 03, 05 |

编号顺序即建议施工顺序：01 → 02 → 03 → 04 → 05 → 06。02、04、05 的依赖虽是「无」，但六张票都要改 `src/components/AppSidebar.tsx` 与 `src/App.tsx` 的装配层，并行会互相覆盖，所以按编号串行。

05 与 06 是 expand–contract 一对：05 先把工资录入能力补进现有板块并保留两个旧入口，06 再删入口。合并成一张票会让「删入口」与「补能力」之间出现功能回退窗口，因此不合并。

### 实施顺序建议

1. **地基**：台账组引入 `companyExpenseView` 子视图、`PageAssembly` 分发、侧栏父级按钮改跳转、旧值迁移（① 与 ④ 都依赖）
2. **②**：最独立，只涉及财务组的 `financialView` 扩一个值 + 权限联动改向，可以拿来验证地基之外的改动链路
3. **①**：纯位置移动，跟着地基走，风险最低
4. **③**：独立板块，权限双判 + 页签过滤，与地基无关，可并行
5. **④**：最后做，要同时删两个入口 + 补工资录入 + 改两份既有用例 + 改文档两处

①②③④ 之间的唯一共享文件是 `src/components/AppSidebar.tsx` 与 `src/App.tsx` 的装配层。若并行施工，这两个文件的修改权应归一张票（建议归地基那张），其余票只改自己的视图文件与测试。

### 需要人工确认的两点

1. **命名**（已定）：「退款管理」（2026-12-13 用户决定，原需求写的「往来退款管理」不再使用）。`GLOSSARY.md` 把「往来」列为 Avoid，定名据此避开；改名只影响侧栏文案与 `pageTitles`，不影响实现决策。
2. **`companyInfo` 是否迁入容器**：本规格选迁入（让两组对称），代价是 `readNavigationState` 多一条迁移分支。若认为「公司信息管理」保持独立一级页面更稳，也可保留，装配层多一个分支而已。

### 本规格未覆盖的遗留

- `src/components/AppSidebar.tsx` 里 `onFinancial` 的参数类型联合与 `src/services/pageAccess.ts` 的 `FinancialView` 是两处重复声明，本次新增 `peerRefunds` 与 `borrowing` 两个值要同时改两处。这个重复本身该收敛成一处，但那是独立的重构，不在本规格范围。
- 票 04 规格里「工资管理页彻底只读」的表述在 ④ 之后需要重新审视：搬到「公司费用管理」的「工资管理」页签后，这个面板是否仍应只读、还是恢复部分编辑能力，取决于「工资记录」页签与它的分工是否清晰。建议在 ④ 施工时实测一遍两条路径，若发现重复入口，再单开一张票收口。
