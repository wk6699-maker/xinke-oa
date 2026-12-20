# 当前状态（唯一真源）

本文件是仓库状态的唯一真源。其他文档里的行数、测试数字、门禁结果若与本文件冲突，以本文件为准。

采集规则：状态数字只能来自命令输出，并注明采集日期；不得复制粘贴旧文档里的数字。每次跑完 `npm run gate` 后更新「基线数字」一节，其他内容只在结构或规则变化时修改。

## 基线数字

**采集日期：2026-12-20（票 05 资金核实页签下线与历史记录迁移，已含票 01–04）。** 下表数字来自 232 上当日 `npm run gate` 的真实输出，退出码 0。采集环境：`ssh xinke-232`，代码在 **`~/t05`**（本机工作树 `.agents/worktrees/t05-history-migration` `rsync` 同步；`node_modules` 软链到 `~/xinke-oa/node_modules`），Node v22.13.0（`export PATH=/home/wangke/.local/node-v22.13.0-linux-x64/bin:$PATH`），`TMPDIR=$HOME/tmp-e2e`。

**本批改动（票 05：资金核实页签下线与历史记录迁移，2026-12-20）**：资金账户管理去掉「资金核实」页签（`shared/funds-permissions.mjs` 的 `fundsSections` 三项，`FundsAccounts` 默认 `ledger`，删 `src/components/FundsHistory.tsx`）；服务端删除 `/api/funds/history`、`reconcileFundsHistory`/`revokeFundsReconciliation`/`rejectSubmittedPayment`/`deleteRejectedPayment` 与 `server/rejected-payment-delete.mjs`，`/api/funds/commands` 对 `funds.reconcile`、`funds.reconcile.revoke`、`funds.payment.reject`、`funds.payment.delete`、`funds.receipt.reject`、`funds.receipt.delete`、`funds.cost.reject` 统一 400「资金核实已下线，收付款登记后直接入账」；`server/funds-history.mjs` 只留 `previewFundsHistory`/`protectReconciledFundsHistory`/`evidenceFingerprint`/`payrollPaymentEvidence`/`activeFundsEvent`。新增 `server/funds-history-migration.mjs`（`migrateLegacyFundsHistory`：已选账户且证据完整的待核实记录自动入账并写 `verified`，未选账户或信息不全的记 `funds.historyBackfill.pending`「待补录」不出分录，已驳回原样保留；幂等 `funds.historyBackfill.version=1`），在 `server.mjs` 启动链 `initDatabase` 之后、`server.listen` 之前执行一次。`server/customer-receipt-funds.mjs` 允许历史未入账回款在来源页修改后重新保存即直接入账（`reviewVersion` 校验 + 写 `verified`）。前端旧核实文案统一改「待补录 / 已入账」（`ModulePages`、`CostEditModal`、`UnpaidCostsPanel`、`BorrowingLedger`、`CustomerRefundManagement`、`FundsLedger`、`fundEntity`、`payrollPayments`、`dailyExpensePayment`、`borrowingQuery`、`fundsHistoryPresentation`）。单测与 e2e 重写去核实环节（删 `tests/unit/rejectedPaymentDelete.spec.ts`，新增 `tests/unit/fundsHistoryMigration.spec.ts` 6 例，`tests/e2e/company-expense-payments.spec.ts` 两个来源跳转改走账户流水，`docs/tests-registry.md` 计数 225 / 46）。232 `npm run gate` 退出码 0：**225 文件 / 1622 通过 + 1 跳过（共 1623 项）**，check-size **357**、check-boundaries **333**、check-ui 通过、check-registry **271**（unit 225 / e2e 46）。差异：工资/日常费用/借款等历史已驳回记录在来源页修改后直接入账的完整改删能力归票 07，本票只做迁移与客户回款重提路径；生产数据迁移上线不执行。

**本批改动（票 04：借款、工资发放、日常费用付款 3 类来源登记保存即入账，2026-12-20）**：服务端 `server/funds-history.mjs` 的 `directPostingSources` 由 5 类扩到 8 类（加 `payrollPayment`、`dailyExpensePayment`、`borrowing`），`rejectSubmittedPayment` / `reconcileFundsHistory` 对这三类按 key 前缀拒止（不再支持核实、驳回或撤销核实）；`server/payroll-funds-command.mjs` 登记工资付款后明细直接 `status:'verified'`、记录状态按已付金额重算、内部以 `payroll-payment:<id>` 入账；`server/inventory-funds-command.mjs` 的 `dailyExpense.save` / `dailyExpense.pay` 首笔登记后内部以 `daily-expense-payment:<id>` 入账；`server/borrowing.mjs` 的 `saveBorrowingRecord` 保存即 `verified` 并入账，方式按账户类型映射；`shared/payment-status.mjs` 状态文案改「已入账」。前端 `src/services/fundEntity.ts` 借款列表状态与筛选/CSV 同口径「已入账」，`payrollPayments.ts` / `dailyExpensePayment.ts` / `borrowingQuery.ts` 状态标签与 `CompanyPayrollSummary` / `DailyExpensePayment` / `PayrollPanel` / `BorrowingLedger` 的统计与文案同步去核实。232 `npm run gate` 退出码 0：**225 文件 / 1626 通过 + 1 跳过（共 1627 项）**，check-size **358**、check-boundaries **334**、check-ui 通过、check-registry **271**（unit 225 / e2e 46）。差异：工资审批模块 `server/finance-approvals.mjs` 已在本票之前删除，`financeWorkflow.enabled` 只剩死分支，验收③「审批前不入账、出纳执行后入账」无真实审批可验，票面如实记录。

**本批改动（票 02：手工成本的新增入口与旧入口下线，2026-12-19）**：手工成本录入只保留两处——供应商采购结算的「添加费用」（`SupplierSettlementDetails` 的 `onAddExpense`）与客户详情「成本明细」页签（`CustomerCostTab`）；新增/编辑弹窗（`src/components/modals/CostEditModal.tsx`）的供应商改为必选下拉（不再预填第一个，`useCostDomain.ts` 的 `supplier: prefill?.supplier ?? ""`），费用类型沿用原选项，去掉「客户费用单据」下拉，改为 `CostDraft.clientId` 归属客户（客户成本页签固定当前客户，供应商入口由用户选客户）；`useCostDomain.saveCost` 校验改为「客户 + 供应商 + 报销人 + 费用类型 + 金额 + 备注」并沿用 `docId` 关联。财务管理侧栏去掉「客户零星付款管理」入口，删 `src/components/pages/CustomerPaymentsView.tsx` 与 `pageHandlers.ts` 的旧跳转分支、`pageAccess.ts` / `pageTitles.ts` / `AppSidebar.tsx` 对应项；进销存管理复用面板不受影响。新增 `tests/e2e/supplier-expense-entry.spec.ts`（两处入口落成同一条供应商费用单据号、旧入口下线）；`tests/e2e/cost-payments.spec.ts` 删掉旧零星付款流程用例，`tests/e2e/mobile-layout.spec.ts` 补选供应商、`tests/e2e/navigation-reorg.spec.ts` 与 `tests/unit/pageAccess.spec.ts` / `companyExpensePaymentBoard.spec.tsx` 同步。232 `npm run gate` 退出码 0：**225 文件 / 1632 通过 + 1 跳过（共 1633 项）**，check-size **358**、check-boundaries **334**、check-ui 通过、check-registry **271**（unit 225 / e2e 46）。

**本批改动（票 01：手工成本以「供应商费用单据」并入供应商采购结算，2026-12-19）**：新增 `src/services/supplierExpenseSettlement.ts` 与 `server` 侧补发供应商费用单据编号/供应商匹配逻辑；供应商采购结算列改名「费用单据」并新增「费用类型」列，汇总统计含手工成本。实现提交与验收记录见 `.scratch/cost-settlement-and-posting/issues/01-手工成本并入供应商采购结算.md`。

**本批改动（票 03：客户收款、客户退款、供应商付款、供应商退款、成本付款 5 类来源登记保存即入账，2026-12-19）**：服务端删除这 5 类的核实/驳回/撤销核实命令与待核实状态流转（`server/funds-history.mjs` 的 `directPostingSources`、`server/handlers/funds-routes.mjs` 的 400 拒止、`costPaymentReviewView`/`receiptReviewView` 对已入账记录合成 `version: 0` 投影）；`server/inventory-actual-funds.mjs` 客户退款、供应商退款与采购/销售已付款行在业务命令内直接 `postFundsEvent`，账户写回业务记录后再算证据指纹；前端 7 个组件/hook/服务/类型文件改按「已入账」投影禁用改删、去掉待核实文案。审批模块仍为 `bd37165` 删除后的状态（`financeWorkflow.enabled` 只留开关与守卫），票面验收③按该现状记录差异。历史待核实迁移与「资金核实」页签下线属票 05，5 类来源可改可删属票 06。

**本批改动（费用明细展开行突出与分页，2026-12-19）**：新增 `src/services/costRecordEntries.ts`（`buildCostRecordEntries(records, costs, expandedRecordIds)` 把「汇总行 + 展开后的子成本行」摊平为条目列表，`costRecordEntryIndex` 按成本 id 找条目下标，`costRecordIdForCost` 找所属单据，排序沿用原 `renderCostRows` 的 createdAt + co 序号口径）。`src/App.tsx` 的 `selectedCostRows` 改为条目列表，`useListPagination` 对条目切片，`renderCostPage` 把当前页的汇总行与紧随的子行装进 `CostRecordGroup`（跨页的子行续在 `.cost-record-group.is-expanded.is-continued` 里，不带汇总行）；展开状态从 `CostRecordGroup` 内部提到 App 的 `expandedCostGroups`（`useCostSelectionState` 新增，登记进 `useNavigationSnapshot` 的 `'app'` 快照），`CostRecordGroup` 改受控（`expanded`/`onToggle`）；`pendingCostId` 定位先展开所属单据并按条目下标翻到所在页，再滚动高亮；`CustomerCostTab` 分页总数改用条目数（外层包 `div.cost-record-pagination`）。`src/ui-ux-overrides.css` 加展开组样式：`.cost-record-group.is-expanded > .cost-record-summary` 用 `--ui-brand-soft` 底 + `inset 4px 0 0 var(--ui-brand)` 左条，子行白底、左缩进 18px、同色左条、虚线分隔。测试：新增 `tests/unit/costRecordEntries.spec.ts`（4 例），`tests/unit/costRecordRow.spec.ts` 加展开态用例，`tests/e2e/cost-payments.spec.ts` 加「展开的成本子行计入每页条数并在超过一页后分页续接」；`docs/tests-registry.md` 登记新文件并改计数（223 / 44）。232 上 e2e：cost-payments 20 例、mobile-layout 6 例，另 invoice-allocation / invoice-supplier-costs / forms-mobile / inventory-permission-entry 共 44 例全过；部署到 `~/xinke-oa`（dist 备份 `~/xinke-oa/dist-backup-20261219-0120`，主 chunk `index-Dcrpc9zO.js` 512340 字节 / gzip 145.54KB，主 CSS `index-tDL-IrgT.css` 191668 字节 / gzip 31.51KB），`systemctl --user restart xinke-oa-232-test` 后 8788 返回 200。


> **本批改动（三板块操作按钮移入页签行右侧并统一主按钮样式，2026-12-18）**：在上一条三层结构（卡片头签行 → 独立页签行 → 内容）基础上，按「操作按钮跟当前页签走、筛选搜索留在头签行」调整。`src/components/boardHeaderToolbar.ts` 新增 `BoardTabActionsSlot = { slot: HTMLDivElement | null }` 与 `boardTabActionsContext`；`CompanyExpensePage.tsx` 在页签行内加 `<div className="board-tab-actions" ref={setActionsSlot} aria-label="公司费用管理操作" />`，按当前页签经 context 把槽位传给内容（无页签行时为 `null`）；`DailyExpensesPage.tsx`（日常费用：费用类型 / 报销人 / 添加日常费用）与 `PayrollPanel.tsx`（工资管理：导入 / 下载模板 / 登记工资）用 `createPortal` 把按钮投到槽位，槽位为空时并回 `.toolbar-actions`；`BorrowingLedger.tsx` 把「登记记录 / 借还人」从 `.borrowing-header` 移进 `.borrowing-tabs-row` 的 `.borrowing-tab-actions`（`margin-left: auto`）；三处按钮类统一为 `primary-btn small`（绿底主按钮、34px 高、不折字）。`src/board-header-toolbar.css` 新增 `.board-tab-actions`（`margin-left:auto`、`gap: var(--ui-space-2)`、`max-width:100%`）与 ≤760px 换行、≤540px 占满整行再换行（修 320 宽巡检里「添加日常费用」越界）；两个付款弹窗的明细表下方「登记付款」入口右对齐：`DailyExpensePayment.tsx` / `DailyExpensePayment.css` 的 `.daily-expense-payment-actions`、`PayrollPaymentDialog.tsx` / `PayrollPanel.css` 的 `.payroll-payment-actions`。232 `npm run gate` 退出码 0：**222 文件 / 1633 通过 + 1 跳过（共 1634 项）**，check-size **357**、check-boundaries **333**、check-ui 通过、check-registry **266**（unit 222 / e2e 44）。232 相关 e2e（`BASE_URL=http://127.0.0.1:8788`、`TEST_EXTERNAL_SERVER=true`、`TMPDIR=$HOME/tmp-e2e`）：`daily-expense-toolbar`、`company-expense-payments`、`funds-accounts`、`navigation-reorg`、`mobile-layout`、`payroll`、`payroll-payments` 七支 **42 passed（3.0m）**（首轮 40 passed / 2 failed：`mobile-layout` 320 宽「添加日常费用」越界已用 ≤540px 规则修复后全过；`payroll-payments:214` 首轮失败、单跑通过，与历史同一条偶发）。`npm run build`：主 chunk **510115 字节 / 510.12KB / gzip 144.75KB（`dist/assets/index-BxZedH2A.js`）**，主 CSS **191030 字节 / 191.03KB / gzip 31.47KB（`dist/assets/index-DvepF11y.css`）**；已部署到 232 常驻服务 `~/xinke-oa`（`dist` 备份 `dist-backup-20261218-1425`），`systemctl --user restart xinke-oa-232-test` 后 `http://127.0.0.1:8788` 返回 200。

> **上一批（历史记录，三层结构 e8b0f34）**：公司台账组「公司费用管理」（日常费用 / 工资管理两页签）、财务组「借款还款管理」、「退款管理」（供应商退款管理 / 客户退款管理两页签）与财务组「公司费用付款管理」统一为资金账户管理式三层：卡片头签行（`.supplier-accounting-header` 左侧板块 `h3` + 右侧 `.board-header-toolbar` 槽位里放筛选、搜索、下拉、导出与操作按钮）→ 独立页签行（`.funds-tabs-row` 只含 `[role="tab"]`）→ 页签内容。新增 `src/components/boardHeaderToolbar.ts`（`BoardHeaderToolbarSlot = { slot: HTMLDivElement | null; embedded: boolean }` 与 `boardHeaderToolbarContext`）；`CompanyExpensePage.tsx`、`RefundManagement.tsx`、`BorrowingLedger.tsx` 在头签行渲染槽位 div 并把 `{ slot, embedded: true }` 经 context 传给内容；`DailyExpensesPage.tsx`、`PayrollPanel.tsx`、`CustomerRefundManagement.tsx`、`SupplierSettlementDetails.tsx` 读 context 用 `createPortal` 把控件投进槽位（非嵌入时保持原内联与标题），`FinancialToolbar.tsx` 增可选 `slot` 属性、`DailyExpensesView.tsx` 优先读本 context、否则沿用 `expensePaymentToolbarContext`；`src/board-header-toolbar.css` 定义槽位布局（`flex:1 1 0`、工具条内部连续排列、按钮/下拉 34px、操作按钮靠右、≤760px 槽位换到标题下方并允许换行），`CompanyExpensePage.css` 去掉卡中卡边框。三个板块此前「工具条嵌进页签行」的中间实现（`tabRowToolbar.ts` 与 `.tab-row-with-toolbar` / `.tab-row-toolbar` 整套规则）已回退删除，借款还款管理「工具条紧跟页签」的配套 CSS 也回退。测试：`tests/unit/refundManagement.spec.tsx` 断言头签行 `h3` 与槽位；e2e `daily-expense-toolbar.spec.ts` 定位 `.company-expense-payments-page .board-header-toolbar`，`customer-refund-management.spec.ts` 断言头签行标题与工具栏、页签行不含工具栏，`navigation-reorg.spec.ts` 断言工资表可见；`tests/e2e/inventory-actual-funds.spec.ts` 的日常费用登记付款入口改到财务组付款板块（票 02 口径）。`docs/ui-constraints.md` 第 2 条同步为三层结构。232 `npm run gate`：**222 文件 / 1633 通过 + 1 跳过（共 1634 项）**，check-size **357**、check-boundaries **333**、check-ui 通过、check-registry **266**（unit 222 / e2e 44）。232 相关 e2e（`BASE_URL=http://127.0.0.1:8788`、`TEST_EXTERNAL_SERVER=true`、`TMPDIR=$HOME/tmp-e2e`）：`daily-expense-toolbar`、`customer-refund-management`、`company-expense-payments`、`navigation-reorg`、`mobile-layout`、`payroll`、`inventory-actual-funds`、`supplierSettlementTabs`、`inventory` 九支共 **52 passed（3.7m）**；随后修正借款工具条按钮折字与操作按钮靠右，再复跑 `funds-accounts`、`daily-expense-toolbar`、`customer-refund-management`、`company-expense-payments`、`mobile-layout`、`navigation-reorg` 六支 **39 passed（3.0m）**。`npm run build`：主 chunk **509507 字节 / 509.51KB / gzip 144.61KB（`dist/assets/index-CGYyUxmN.js`）**，主 CSS **190585 字节 / 190.59KB / gzip 31.38KB（`dist/assets/index-B4hbjyEh.css`）**；已部署到 232 常驻服务 `~/xinke-oa`（`dist` 备份 `dist-backup-20261218-1122`），`systemctl --user restart xinke-oa-232-test` 后 `http://127.0.0.1:8788` 返回 200。

**本批改动（客户利润分析加「已收款」，2026-12-18）**：`src/services/profitAnalysis.ts` 的 `ProfitAnalysisRow` 与 `ProfitAnalysisSummary` 增 `received`，`buildProfitAnalysisRows` 把 `calculateFeeSettlement` 的 `received` 写入行、`summarizeProfitAnalysis` 累加它；`src/components/ProfitAnalysisPanel.tsx` 汇总卡加「已收款」第二格（五格：营收、已收款、欠款、成本、利润），表头与数据行在「营收」后加「已收」（`data-label="已收"`），CSV 表头与导出行同步加「已收」；`src/dashboard-overrides.css` 把 `.profit-summary-grid` 由 4 列改 5 列、`.profit-analysis-row` 由 `repeat(4, .85fr)` 改 `repeat(5, .85fr)`，≤760px 五格改 2/2/1 排列。新增 `tests/unit/profitAnalysis.spec.ts`（3 例：同单据同客户回款合计、异客户/异单据排除、五项汇总、空列表全零）与 `tests/unit/profitAnalysisPanel.spec.tsx`（2 例：统计标签与表头/数据行顺序）。`docs/tests-registry.md` 计数行改 222/44 并登记两个新文件。232 `npm run gate`：**222 文件 / 1633 通过 + 1 跳过（共 1634 项）**，check-size **356**、check-boundaries **332**、check-ui 通过、check-registry **266**（unit 222 / e2e 44）。`npm run build`：主 chunk **508019 字节 / 508.02KB / gzip 144.29KB（`dist/assets/index-BIraqcHW.js`）**，主 CSS **188798 字节 / 188.80KB / gzip 31.12KB（`dist/assets/index-Dj0iADYx.css`）**。

**本批改动（公司费用付款管理界面统一，2026-12-18）**：板块的筛选/搜索/类型下拉/导出从页签内部提到板块标题行右侧（`.supplier-accounting-header` 的 `.daily-expenses-toolbar` 槽位），与资金账户管理的工具条同款；日常费用登记付款与工资登记付款两页签改为共用这一套工具栏与表格风格。新增 `src/components/expensePaymentToolbar.ts`（`ExpensePaymentToolbarSlot = { slot, embedded }` 与 `expensePaymentToolbarContext`），`CompanyExpensePaymentPage.tsx` 在外壳 header 里渲染槽位 div 并把 `{ slot, embedded: true }` 经 context 传给各 tabpanel；`DailyExpensesPage.tsx`（`paymentOnly` 变体）与 `CompanyPayrollSummary.tsx` 用 `createPortal` 把**控件本身**塞进槽位（槽位只塞控件、不再套第二层同名 div，避免两层 flex 把控件挤成多行）。工资页签删掉折叠面板，`ExpensePaymentPayrollView` 直接以 `.daily-expenses-page.payroll-payment-page` 渲染 `CompanyPayrollSummary`；工资表改用 `.daily-expense-row` 六列（月份/员工/应发/扣款/实发/状态 + 操作列），工具栏沿用 `RecordFilter`（月份区间）、`搜索员工姓名`、`全部状态`、`ToolbarClear`、`ToolbarExport`（导出 CSV `工资记录.csv`）。测试：`companyExpensePaymentBoard.spec.tsx` 钉住 `公司费用付款管理工具栏` 槽位与「页签内不再有内联工具条」，`companyExpensePayrollTab.spec.tsx` 改断言 `.daily-expenses-page.payroll-payment-page` 且无折叠面板；e2e 工具条定位改 `[aria-label="公司费用付款管理工具栏"]`，工资面板改 `#expense-payment-panel-payroll` + `.daily-expense-row`。232 `npm run gate`：**220 文件 / 1628 通过 + 1 跳过（共 1629 项）**，check-size **356**、check-boundaries **332**、check-ui 通过、check-registry **264**（unit 220 / e2e 44）；数字与上一批相同，本批只在既有文件里重构，没有增减用例。232 相关 e2e（`BASE_URL=http://127.0.0.1:8788`、`TEST_EXTERNAL_SERVER=true`、`TMPDIR=$HOME/tmp-e2e`）：`company-expense-payments` + `payroll` + `payroll-submit` + `payroll-payments` 共 **9 passed（33.2s）**。`npm run build`：主 chunk **507685 字节 / 507.70KB / gzip 143406 字节（`dist/assets/index-BNmtfOcq.js`）**，主 CSS **187682 字节 / 187.68KB / gzip 31031 字节（`dist/assets/index-CKICjoYZ.css`）**；已部署到 232 常驻服务 `~/xinke-oa`（`dist` 备份 `dist-backup-20261217-190154`），`systemctl --user restart xinke-oa-232-test` 后 `http://127.0.0.1:8788` 返回 200。

**本批改动（公司费用付款管理票 03）**：原台账组「公司费用管理」的「工资记录」页签整体迁入财务组「公司费用付款管理」的「工资登记付款」页签，新组件 `src/components/pages/ExpensePaymentPayrollView.tsx`（折叠面板 + `CompanyPayrollSummary` 两张卡六列汇总 + `PayrollPaymentDialog`，`canPay = canAccess('payrollPay') && role !== '查看者'`，来源筛选沿用 `fundsSourceFocus`），`CompanyExpensePage.tsx` 的 `ExpenseTab` 收为 `'daily' | 'payroll'`、删掉工资记录分支与折叠 props，`App.tsx`/`CompanyExpenseView.tsx` 同步清理 `companyExpenseCollapsed` 相关传递。`pageHandlers.ts` 的 `openFundsBusiness` 两支改落点：`payrollPayment` → `setActive('financial')` + `setFinancialView('expensePayments')` + `setExpensePaymentTab('payroll')`（要 `canAccess('payroll') && canAccess('payrollPay')`），`dailyExpensePayment` → 同板块 `expensePaymentTab='daily'`（要 `canAccess('dailyExpenses') && canAccess('dailyExpensePay')` 且目标费用存在）。`appBootstrap.ts` 与 `useNavigationHistory.tsx` 把旧的 `financial + companyExpensePayments` 存储值与历史条目迁到新板块对应页签（`payroll`/`payrollRecords` → 工资页签，其余 → 日常费用页签），旧台账组 `companyExpenseTab='payrollRecords'` 仍迁到新板块工资页签。`DailyExpenseTable.tsx` 补票 02 的缺口：没有 `permissions.edit`/`permissions.delete`（付款页签）时不渲染编辑/删除按钮，而不是置灰。测试：`tests/unit/companyExpensePaymentsPage.spec.tsx` 改为两页签口径，`companyExpensePaymentBoard.spec.tsx`、`companyExpensePayrollTab.spec.tsx`、`fundsSourceJumpHandlers.spec.ts`、`navigationHistory.spec.ts`、`dailyExpenseTable.spec.ts` 同步；e2e 改 `company-expense-payments.spec.ts`（重写为票 03 口径）、`navigation-reorg.spec.ts`、`payroll.spec.ts`、`payroll-payments.spec.ts`、`payroll-submit.spec.ts` 五支的付款入口/落点。232 上相关 e2e：票 03 第一轮五支 14 条 13 passed / 1 failed（付款页签仍渲染置灰的编辑按钮，改为不渲染后单测与 e2e 同步），第二轮 `company-expense-payments` + `mobile-layout` + `daily-expense-toolbar` 共 11 passed；最终 `npm run gate` 220 文件 / 1628 通过 + 1 跳过（共 1629 项），check-size 355、check-boundaries 331、check-ui 通过、check-registry 264 个用例（unit 220 / e2e 44）。`npm run build`：主 chunk 506.77KB / gzip 143.84KB（`dist/assets/index-9UVtZLTc.js`，506765 字节），主 CSS 187.08KB / gzip 30.85KB（`dist/assets/index-Dz7gxINo.css`，187084 字节）。

**本批改动（公司费用付款管理票 02）**：日常费用「录入」与「登记付款」「附件」解耦。财务组「公司费用付款管理」的日常费用页签（`App.tsx` 传 `dailyContent={<DailyExpensesPanel ctx={pageContext} heading="日常费用登记付款" paymentOnly />}`）显示全部日常费用与现有筛选（日期范围、费用类型、报销人、搜索），保留已付/待付/付款状态三列，只有「登记付款」操作；`DailyExpensesPage` 新增 `paymentOnly` 变体，为真时不渲染「费用类型」「报销人」「添加日常费用」三个按钮，`DailyExpensesPanel` 在该变体下 `canPay = ctx.canAccess("dailyExpensePay")`，并隐藏编辑/删除/新建/管理入口。台账组 `CompanyExpenseView` 的日常费用页签与独立「日常费用管理」页共用 `DailyExpensesPanel`（不传 `paymentOnly`）→ 不再出现「登记付款」按钮，新建/编辑/删除/导出/费用类型/报销人保持原样。`DailyExpenseTable` 全局去掉「附件」列（`ui-ux-overrides.css` 的 `.daily-expense-row` 网格由 12 列改 11 列、删三条 `.daily-expense-attachments` 规则），已付清（`totals.status === 'paid'`，只认已核实明细）的行不再渲染「登记付款」按钮。`DailyExpenseModal` 去掉「付款状态」下拉、「付款账户」选择与 `AttachmentPanel` 上传区及对应 props/state；`DailyExpenseFormDraft` 去掉 `accountId/method/payMode`；`dailyExpenseSaveData({ form, existing })` 新建一律 `{...base, attachments: [], payment: null}`，编辑保住原付款状态与账户（无明细 `payment: null`、有明细带原 accountId/method 不传 payment）并把 `existing.attachments ?? []` 原样带回。`useDailyExpenseDomain` 删附件 refs/state/上传删除函数与付款账户校验，保存不再要求附件；403 文案改「没有日常费用登记权限」，保存成功统一提示「日常费用已保存」；`removeDailyExpense` 仍清理历史附件上传。服务端 `server/daily-expense-payments.mjs` 的 `saveDailyExpenseForReview` 权限循环去掉 `dailyExpensePay`（只认 `dailyExpenses` + `dailyExpenseCreate/Edit`），`dailyExpensePaymentView`/`payDailyExpense` 仍要 `dailyExpensePay`；附件：传非空 `data.attachments` 照旧校验，空数组或缺省时编辑沿用 `existing.attachments`、新建为空数组；`firstPayment` 兼容旧调用方保留。`App.tsx` 把传给 `usePageAssembly` 的上下文提为 `pageContext` 变量以便复用，并清理附件回调与 `attachmentUploadGeneration` 依赖。测试：重写 `tests/unit/dailyExpensePaymentMode.spec.tsx`（15 例）与扩展 `tests/unit/dailyExpenseTable.spec.ts`（10 例，含无附件列、已付清无登记付款按钮、未付清仍有按钮、`paymentOnly` 工具条只留筛选/搜索/导出/登记付款）。单元用例数因此从 **1626 通过 + 1 跳过（共 1627 项）** 变为 **1628 通过 + 1 跳过（共 1629 项）**，文件数 220 持平；`check-size` 354 / `check-boundaries` 330 / `check-registry` 264（unit 220 / e2e 44）持平，均通过。

**本批改动（公司费用付款管理票 01）**：财务组新增二级板块「公司费用付款管理」（`financial + financialView="expensePayments"`，`ExpensePaymentTab = "daily" | "payroll"`），侧栏财务组顺序改为 退款管理 → 资金账户管理 → 借款还款管理 → 供应商采购结算 → 客户零星付款管理 → 公司费用付款管理；入口只对 `dailyExpensePay || payrollPay` 可见（不新增权限键），`usePermissionModule` 的 `financialSectionAccess` 同口径并入这两个键。`pageAccess.ts` 新增 `canViewExpensePayments` / `resolveExpensePaymentTab` / `isExpensePaymentTab`，`canStayOnFinancialView`、`resolvePageFallback`、`preferredPage` 补新板块分支；`pageTitles.ts` 加标题「公司费用付款管理」；`appBootstrap.readNavigationState` 读写 `expensePaymentTab` 白名单，并把旧台账组 `companyExpenseTab === "payrollRecords"` 快照迁到新板块工资页签（`active="financial"`、`financialView="expensePayments"`、`expensePaymentTab="payroll"`）；`useNavigationHistory.migrateLegacyNavigationEntries` 同步迁移旧历史条目。新增外壳组件 `src/components/CompanyExpensePaymentPage.tsx`（`.funds-page-tabs` 两页签按权限过滤，只给占位内容，实质由票 02/03 填）。单元测试：新增 `tests/unit/companyExpensePaymentBoard.spec.tsx`（15 例），`financeApprovalNavigation.spec.tsx` 的退款管理顺序断言按新顺序更新；登记表 unit 219→220、用例 263→264。

**本批改动（相对侧栏导航重组票 05 的提交之后，票 06：公司费用容器化并删两个旧入口）**：「公司费用付款管理」整体挪进公司台账组容器、改名「公司费用管理」，侧栏与 `pageTitles` 同步；「工资管理」「日常费用管理」两个一级入口与 `AppPage` 值 `payroll`、`dailyExpenses` 一并删除，能力留在「公司费用管理」的三个页签里（票 05 补齐后才删入口，无功能回退）。板块从 `financial + financialView='companyExpensePayments'` 改落到 `active='companyExpenses' + companyExpenseView='companyExpensePayments'`；板块可见性显式并入工资权限 `canAccess('companyExpenses') || canAccess('payroll') || canAccess('payrollOwn') || canAccess('dailyExpenses')`，与 `pageHandlers` 准入、`usePermissionModule.canViewCompanyExpenses` 同口径。导航判定同步收口：`canStayOnPage` 删 `payroll`/`dailyExpenses` 两分支、`canStayOnFinancialView` 删 `companyExpensePayments`、`preferredPage` 把四个台账落点合并成一个容器落点、`resolvePageFallback` 去掉 `preferred === 'companyExpenses'` 的反向改写。旧导航值三条（`financialView==='companyExpensePayments'`、`active==='payroll'`、`active==='dailyExpenses'`）都迁到容器 + `companyExpensePayments` 子视图，分别落工资管理、工资管理、日常费用页签。`CompanyExpensePage` 新增 `canViewDaily` 回退：只有 `payrollOwn`、没有 `dailyExpenses` 的账号默认落在「工资管理」页签，不渲染自己进不去的日常费用区（票 05 交接遗留①的另一面，原先受控页签停在 daily 时会渲染空白内容区，另一面「无工资权限时回退日常费用」同时钉住）；`pageHandlers` 的资金核实两支跳转补 `setCompanyExpensesExpanded(true)`，跳进容器时侧栏台账组跟着展开。文档同批：`docs/ui-constraints.md` 三处（财务二级板块清单六个减到五个、台账各页与公司费用三页签、借款还款页签归属财务组）、新增 `docs/adr/0007-company-ledger-container-with-subviews.md`、`docs/README.md` 决策记录 0001–0007。测试：`tests/e2e/mobile-layout.spec.ts:114-115` 侧栏全集断言重写成财务五项 + 台账三项；新增 `tests/e2e/navigation-reorg.spec.ts`（发票、借款、退款、公司费用、`payrollOwn` 普通员工看工资条五条路径）；11 个既有 e2e 文件的侧栏路径从旧入口改走容器（`navigation`、`company-expense-payments`、三条 payroll、`funds-accounts`、`daily-expense-toolbar`、`inventory-actual-funds`、`forms-mobile`）。单元用例数因此从 1599 通过 + 1 跳过（共 1600 项）变为 **1611 通过 + 1 跳过（共 1612 项）**；文件数 219 持平（新例加在既有 spec），`check-size` 353 与 `check-boundaries` 329 持平（本批未新增/删除 `src/` 文件），用例登记 262→**263**（unit 219 / e2e 44，新增的 e2e 文件计入）。本批重测构建：主 chunk **508357 字节 / 508.36KB / gzip 143.27KB**（`dist/assets/index-urrFrTrN.js`），主 CSS **187429 字节 / 187.43KB / gzip 30.93KB**（`dist/assets/index-CUPtMfjh.css`）——上一批记的 502.29KB/174.59KB 沿用票 04 采集值、未重测，票 05 引入 `FundsAccounts.css` 与三页签容器的增量与票 06 的删入口增量在本批一并显现，故两行以本批为准。232 实测 `gate` 退出码 0、`lint` 无输出行；232 全量 e2e 结果见本节末「232 全量 e2e（票 06）」一行。

> 232 全量 e2e（`~/t-nav`，`TEST_PASSWORD=admin123`，`TMPDIR=$HOME/tmp-e2e`）：首轮 135 passed / 2 failed / 13 skipped / 16 did not run（6.7 分钟）；失败项 `dispatch-print.spec.ts:25`（popup 已被关闭，与本次改动无关）与 `invoice-allocation.spec.ts:163`（用例无条件先点「财务管理」、再点已展开的「公司台账管理」把子菜单收起；已新增 `openSidebarGroup(page, name)` helper 按 `aria-expanded` 判定是否点击，替换该文件 12 处）修后复跑：**151 passed / 2 failed / 13 skipped / 0 did not run，7.2 分钟**，两条失败为 `payroll-payments.spec.ts:218`（登记后 `payroll-payment-add` 仍为 1）与 `recordAttachmentRemoval.spec.ts:103`（PUT 里仍带旧附件），单跑 `~/e2e-retry2.log` 均通过（3 passed / 30.4s），判定为 232 并发下的偶发，未改动用例。用例总数 166（151 passed + 2 failed + 13 skipped），比票 05 基线 161 多 5 条，即新增的 `navigation-reorg.spec.ts` 五条。

> **上一批（历史记录，相对 `ae769b8` 之前的票 04 之后，侧栏导航重组票 05：公司费用板块补齐工资管理页签）**：公司费用付款管理从两页签变三页签——`ExpenseTab` 扩为 `'daily' | 'payroll' | 'payrollRecords'`（旧键 `'payroll'` 原指工资记录、改名 `'payrollRecords'`；新 `'payroll'` 只指工资管理），顺序为 日常费用 → 工资管理 → 工资记录，`isExpenseTab` 对旧键与非法值回落日常费用。工资管理页签由 `src/components/pages/CompanyExpenseView.tsx` 懒加载 `PayrollPanel`（`DeferredModule`），接入参数 `payrollManagementProps(ctx)` 逐项与独立工资页 `src/components/pages/PayrollView.tsx` 同口径（`apiFetch`/`canAccess`/`userId`/`readOnly=查看者`/`onChanged=pollNow`），key 随账号与工资权限变化。页签行改用资金账户管理同款 `.funds-page-tabs` 并 import `FundsAccounts.css`，删掉 `CompanyExpensePage.css` 的自建 `.company-expense-tabs` 全部规则；`src/components/pages/pageHandlers.ts` 的资金核实来源落点改 `setCompanyExpenseTab('payrollRecords')`。侧栏、`PayrollPanel`、`PayrollPaymentDialog`、`CompanyPayrollSummary` 零改动（旧入口留给票 06 才删）。单元用例数因此从 1590 通过 + 1 跳过（共 1591 项）变为 **1599 通过 + 1 跳过（共 1600 项）**；文件数 218→**219**，`check-size` 353 与 `check-boundaries` 329 持平（本批未新增 `src/` 文件），用例登记 261→**262**（unit 219 / e2e 43）。232 实测 `gate` 退出码 0。**构建与主 CSS 两行沿用票 04 采集值，本批未重测**（本批只增删页签与样式规则的引用，未改共享样式表内容）。

> **上一批（相对 `4bed937`，侧栏导航重组票 04：退款管理合并板块）**：财务管理组下原「客户退款管理」「供应商退款管理」两项合并为一个「退款管理」二级板块（`financialView` 联合删 `customerRefunds`/`supplierReturns`、增 `peerRefunds`），排在资金账户管理之后。新文件 `src/components/RefundManagement.tsx`（96 行）是页签容器：外壳与页签复用资金账户管理那套（`.supplier-accounting-header` + `.funds-tabs-row` + `role="tablist"`/`"tab"`/`"tabpanel"`），不新增 CSS 文件与类名；两页签是「供应商退款管理」与「客户退款管理」，各承载原页主体（`InventoryView` 的 `financialReturns` 形态与 `CustomerRefundsView`），两面板常驻、非活动 `hidden`，切换不卸载主体，业务面板内部未改。可见性并集抽成 `pageAccess.ts` 的 `canViewRefundManagement`（`canAccess('customerRefunds') || (canViewInventory && canAccess('inventoryCost') && canAccess('supplierReturnView'))`）；页签按各自权限过滤，只剩一个时页签行照常显示，两权限皆无时整块不渲染。页签状态走 `useNavigationSnapshot('refund-management')`，切页签后刷新回到同一页签。旧持久值 `customerRefunds`/`supplierReturns` 迁移到 `peerRefunds` + 对应页签，`migrateLegacyNavigationEntries` 同步改写浏览历史快照。**修掉一处与票 03 同类的旧值迁移缺陷**：早先读回时把单独存的 `yunqiao-financial-view` 与导航快照的 `financialView` 当平级权威，导致「最后停在资金账户管理、localStorage 残留旧退款值」被迁成退款管理、以及快照与旧键矛盾时页签归属出错；现在二级键只认快照，旧键仅在 `active === 'financial'` 且快照二级键缺失时兜底，并把 `financialView` 一并写进 `NAVIGATION_STORAGE_KEY`（此前快照不带二级键，`yunqiao-financial-view` 才是唯一来源，「快照为真源」不成立）。资金核实页来源定位：`supplierRefund` 与带 `inventoryDocumentId` 的 `customerRefund` 改落该板块并切对应页签（不再切进销存视图），不带该字段的普通 `customerRefund` 保留原「打开客户详情」语义。单元用例数因此从 1573 变为 **1590 通过 + 1 跳过（共 1591 项）**；文件数 217→**218**、用例登记 260→**261**（unit 218 / e2e 43）；`check-size` 352→**353**、`check-boundaries` 328→**329**（新增 `RefundManagement.tsx` 与 `refundManagement.spec.tsx`）。232 实测 `gate` 退出码 0。**反向验证**：两条旧值迁移反向用例（快照 `funds` + 旧键 `customerRefunds` 必须仍是 `funds`、页签不被改写；快照 `customerRefunds` + 旧键 `supplierReturns` 必须落客户页签）——修复前实现优先旧键时两条都会变红，修复后成立。

**上一批（相对 `b48c762`，日常费用付款改为登记不入账）**：票 09 修的是「日常费用登记付款当场从账户扣钱，资金核实形同虚设」。根因是 `server/inventory-funds-command.mjs` 有一条闸门要求 `dailyExpense.pay` 必须带 `funds` 资金请求，于是命令落到 `inventoryActualFunds`（`server/inventory-actual-funds.mjs`），后者在 `postFundsEvent` 里当场入账。本批把 `dailyExpense.pay` 从 `actualFundsTypes` 移出（该常量现为 `['refund.save', 'supplierRefund.save']`），删掉那条闸门；带 `funds` 提交现在会被既有的「此操作尚不支持资金分配，请勿提交资金字段」挡下，无法绕过核实直接入账。前端 `DailyExpensePayment.tsx` 去掉 `enabled` 分支、`funding` 状态与叠层「确认资金收付」对话框，按钮文案统一为「保存付款」；服务端视图 `dailyExpensePaymentView` 不再返回 `enabled` 字段。**行为变化**：登记时不再校验账户余额，余额不足要到资金核实那一刻才由 `server/funds-ledger.mjs` 的「账户余额不足」暴露。历史数据无需迁移——`previewFundsHistory` 默认跳过已入账项（`server/funds-history.mjs:57`），旧「登记即入账」的明细不会重复出现在待核实列表。随后删掉了因此失去全部挂载点的 `src/components/InventoryActualFunds.tsx` 与 `src/services/inventoryActualRecovery.ts`，连同 `tests/unit/inventoryActualRecovery.spec.ts`（该模块只剩测试在引用，`refund.save` / `supplierRefund.save` 两个 scope 的前端提交从不带 `funds`，走的是审批路径）。单元用例数因此从 **1548 通过 + 1 跳过（共 1549 项）** 降为 **1539 通过 + 1 跳过（共 1540 项）**，文件数 218→217、`check-size` 354→352、`check-boundaries` 330→328、用例登记 261→260（unit 217 / e2e 43）；减少的 9 项就是被删掉的 `inventoryActualRecovery.spec.ts`。232 实测 `gate` 退出码 0。232 全量 e2e（`TEST_PASSWORD=admin123`，`TMPDIR=$HOME/tmp-e2e`）：**148 passed / 13 skipped / 0 failed，7.0 分钟**，与历史基线同数。删除死代码后重跑：第一次全量 **147 passed / 1 failed / 13 skipped**，失败项是 `tests/e2e/funds-role-permissions.spec.ts:33`（该用例自己起 vite 预览与 api，单跑 **1 passed / 16.8s**，紧接着第二次全量 **148 passed / 13 skipped / 0 failed，6.9 分钟**）；本批没有触碰权限模块与资金账户页，判定为偶发，未改动用例。**反向验证**：把 `dailyExpense.pay` 放回 `actualFundsTypes`，`tests/unit/dailyExpenseFunds.spec.ts` 的「带资金请求必须被拒」一例立即变红；还原后全绿。第二次反向验证去掉 `inventory-funds-command.mjs` 的资金守卫，`tests/unit/dailyExpenseFundsApi.spec.ts` 的伪造请求返回 200 并落了一条 `fundsSubmitted: true` 明细，用例变红——这次验证还顺带暴露了该用例原先用旧指纹、被指纹校验先挡下而没测到守卫本身，已改用登记后最新的指纹。

**上一批（相对 `4d32a0c`，登记表计数行纳入门禁）**：`docs/tests-registry.md` 头部的「单元：N 个文件；E2E：M 个文件。」计数行此前没有任何门禁检查，票 05 之前一直停在 207/42，靠人发现才改正。本批把这条计数行接进 `npm run check:registry`：脚本新增 `parseRegistryCounts` 与 `compareRegistryCounts` 两个导出，判定条件从「没有未登记文件」扩为「没有未登记文件 **且** 计数行与实测文件数一致」，失败时分别打印「未登记：」与「计数不符：」两类原因，提示语补上「并把文件头计数行改成实测数」。新增 `tests/unit/testsRegistryCounts.spec.ts` 8 例钉住比对规则（解析标准写法、取不到计数行时返回 null 而非 0、缺行时报「缺少…计数行」、单元数与 E2E 数各自单独报差异）。同批把计数行改为实测 218/43，并把第 7 行口径说明里会随数字漂的「9 个 / 2 个 / 206」硬编码去掉，改为说明递归计入`tests/unit/telemetry/` 与 `*.test.ts` 命名。单元用例数因此从 1540 变为 **1548 通过 + 1 跳过（共 1549 项）**；文件数 217→**218**、用例登记 260→**261**（unit 218 / e2e 43）；`check-size` 354 与 `check-boundaries` 330 持平（新增文件都不在两者扫描范围内）。232 实测 `gate` 退出码 0，`lint` 无输出行。**反向验证**：把计数行改成 `单元：217 个文件；`（比实测少一个），`npm run check:registry` 立即退出码 1 并输出「计数不符：计数行写单元 217 个，实际 218 个」；还原后文件 md5 与备份一致、门禁恢复 OK。
> **上一批（历史记录，相对 `6873aa1`，票 05 工资管理页只管工资本身）**：工资管理页回到「只管工资」——列表去掉「发放日期」列（列里原来的「共 N 笔」与 FK 单号随之外移），去掉行内「登记付款」按钮；登记与编辑表单去掉「款项状态」下拉与整块付款信息（金额、日期、账户、凭证）；「先落草稿再登记付款」的两步提交与配套的指纹重试、`savedDraft`/`pendingPayment` 两个 ref 整段删除。工资付款统一从「公司费用付款管理」的工资记录页签登记，工资条详情弹窗里的「发放日期」与「付款明细」保留。`PayrollPanel.tsx` 由 348 行减到 208 行（−140 行）；`PayrollPanel.css` 删掉 `.payroll-form-basic` 规则与 640px 断点引用。单元用例数因此从 1541 变为 **1540 通过 + 1 跳过（共 1541 项）**；文件数 217、`check-size` 354、`check-boundaries` 330、用例登记 260 全部持平（本批只重写既有三个 spec，没有新增文件）。232 实测 `gate` 退出码 0，`lint` 无输出行。**反向验证**：把列表表头改回含「发放日期」，`tests/unit/payrollPanelPayments.spec.tsx` 的九列表头用例立即变红；把提交按钮文案改回「保存并登记付款」，`tests/unit/payrollEditorPayment.spec.tsx` 的「确定提交」用例变红；两处还原后 13 例 / 7 例全绿。

> 232 全量 e2e（`~/t05`，`TEST_PASSWORD=admin123`，`TMPDIR=$HOME/tmp-e2e`）：**148 passed / 0 failed / 13 skipped，7.2 分钟**。与票 06 那批同数——本票只改既有三条工资 e2e 的付款入口与断言，没有新增用例。

> **上一批（历史记录，相对 `2668e4d`，票 06 资金来源编号跳转）**：资金核实页上点日常费用付款或工资付款的来源编号，落到「公司费用付款管理」的对应页签并定位到那一条记录，两边都有「清除来源筛选」。`pageHandlers.ts` 的 `openFundsBusiness` 两支改为 `setActive('financial')` + `setFinancialView('companyExpensePayments')` + `setCompanyExpenseTab(...)`，权限改成 `canViewCompanyExpenses` 与原权限键两个都查（工资侧放宽为 `payroll` 或 `payrollOwn`）。页签状态 `companyExpenseTab` 提升到 `App.tsx` 并进导航快照，从资金核实跳过去落在工资记录页签，切走再回来不会跳回日常费用。`CompanyPayrollSummary.tsx` 新增并导出 `payrollRecordsForSource` 与 `filterPayrollRecords`：有来源定位时整段用户筛选（月份区间、状态、员工关键字）短路，只按定位过滤——否则用户此前设过的区间会把目标记录挡在外面，明明定位到了却是空列表；定位变化时回第 1 页。`useDailyExpenseDomain.ts` 的 `fundsSourceFocus` 改按值进依赖、不走 `callbacks`：`callbacks` 由父层 effect 更新，渲染期读到的是上一轮闭包，定位清掉后列表要等一次无关重渲染才恢复。`PayrollView.tsx` 不再把 `fundsSourceFocus` 传给 `PayrollPanel`（其 `sourceId` / `onClearSource` 属性保留给票 05）。单元用例数因此从 1531 变为 **1541 通过 + 1 跳过（共 1542 项）**；文件数 216→**217**、用例登记 259→**260**（unit 217 / e2e 43）；`check-size` 与 `check-boundaries` 分别保持 **354** / **330**（本批未新增 `src/` 文件，新增的 `tests/unit/fundsSourceJumpHandlers.spec.ts` 不在扫描范围内）。232 实测 `gate` 退出码 0，`lint` 无输出行。**反向验证**：删掉 `filterPayrollRecords` 里的 `!!sourceId ||` 短路，`tests/unit/companyExpensePaymentsPage.spec.tsx` 的「有来源定位时用户的排除性筛选不生效」一例立即变红（`expect(...).toEqual(['rec-2'])` 收到 `[]`），还原后 11 例全绿。

> 上一批（票 06）的 232 全量 e2e（`~/t06`，5174 vite，`TMPDIR=$HOME/tmp-e2e`）：**148 passed / 0 failed / 13 skipped，6.9 分钟**，比票 04 那批的 146 passed 正好多 2 条（票 06 新增的两条来源编号用例）。

> **上一批（历史记录，相对 `b523737`，票 04 公司费用付款管理板块）**：财务管理下多了「公司费用付款管理」二级板块（排在资金账户管理之后），原「费用统计」入口消失。页面两个页签：「日常费用」是原日常费用列表的整块搬迁（含票 03 的付款三列与登记付款弹窗），「工资记录」搬入原费用统计页的工资记录部分——两张卡（工资费用、已发放工资）与六列表格原样保留、数字口径不变，并可登记工资付款。`CompanyExpensePage.tsx` 从 279 行的单页改成页签容器，日常费用那一半直接复用 `DailyExpensesView`；删除 `src/hooks/useCompanyExpenseFilters.ts`、`src/hooks/useCompanyExpenseRows.ts`、`src/services/companyExpenses.ts` 三个只为旧费用统计服务的文件。

> 权限与导航：板块准入沿用 `companyExpenses` 权限键、不新开键（`src/services/pageAccess.ts` 把这个板块并进财务管理的准入分支，只有公司台账权限的账号不会被弹走）；`src/services/pageTitles.ts` 与 `src/services/appBootstrap.ts` 认新板块并改写旧存储值，老用户升级后不落回默认页；「公司台账管理」一级按钮改为只展开子菜单、不再跳转（与财务管理、进销存管理一致）。

> 工资侧同批调整：`PayrollPaymentDialog.tsx` 的「登记付款」入口按钮在付款上下文加载期间就渲染、只置禁用（原先 `context` 未到时 `remainingMinor` 兜底为 0，按钮根本不出现，用例与用户都会点空）；保存后表单收起、弹窗留着，不再关窗。配套新增 `tests/unit/companyExpensePaymentsPage.spec.tsx` 与 `tests/e2e/company-expense-payments.spec.ts`，改写 `payrollPaymentDialog.spec.tsx`（补 `loaded` 与加载期禁用一例）、`companyPayrollSummaryRender.spec.tsx`、`navigation.spec.ts`、`mobile-layout.spec.ts`、三条工资 e2e（登记完剩余额度为 0 时入口按钮本应消失）。单元用例数因此从 1518 变为 **1531 通过 + 1 跳过（共 1532 项）**；文件数 215→**216**、用例登记 257→**259**；`check-size` 357→**354**、`check-boundaries` 333→**330**（各 −3，正好对应删除的三个源文件，本批未新增 `src/` 文件）。232 实测 `gate` 退出码 0，`lint` 无输出行。**反向验证**：把 `PayrollPaymentForm` 的 `loaded` 参数去掉、退回 `canRegister = context.remainingMinor > 0`，`payrollPaymentDialog.spec.tsx` 的「加载期入口禁用」一例立即变红，还原后 11 例全绿。

> 232 全量 e2e（`~/xoa-t04`，8791 API + 5180 vite，`TMPDIR=$HOME/tmp-e2e`）：**146 passed / 0 failed / 13 skipped，7.0 分钟**，票 04 未引入 e2e 回归。

> **上一批（历史记录，相对 `b523737`，票 03 日常费用列表付款进度）**：财务在列表上就能看清一条日常费用付了多少、还差多少，不用点进去。`DailyExpenseTable.tsx` 新增「已付金额（元）」「待付金额（元）」「付款状态」三列，数值取 `shared/payment-status.mjs` 的 `dailyExpensePaymentTotals`（与票 01 的服务端视图同一份实现，不各算一遍），被驳回的明细不计已付、有待核实的明细不算已付清；操作列原「日常费用付款」改为「登记付款」，仍按 `permissions.pay` 门控。网格从 9 列改 12 列（`min-width` 1020→1240px），表头第 6/7/8 列居中。
>
> `DailyExpensePayment.tsx` 从五行表单改成三段式：费用汇总行（费用/已付/待付/状态）→ 逐笔明细表（付款日期、金额、方式、备注、附件、经办人、状态，驳回的一笔标红显示「已驳回」）→ 内嵌登记表单（金额、日期、方式、备注、凭证）。没有待付金额时不出现「登记付款」按钮，表单整块不渲染；保存成功后表单收起、弹窗留着、汇总与明细就地刷新，列表刷新由 `onSaved` 触发的轮询完成——不再像旧版那样一提交就关窗。提交前重新拉一次 `/api/daily-expense-payment` 比对 `fingerprint`，费用或明细在填表期间被改动就拒绝并提示刷新。
>
> 配套新建 `src/services/dailyExpensePayment.ts`（三态文案、明细状态文案、金额与日期校验、`operationId` 复用：只有载荷变化才换 id，网络失败重试不会重复登记）与 `src/components/DailyExpensePayment.css`；`src/components/pages/DailyExpensesView.tsx` 改为按 id 从列表取最新的那份费用对象喂给弹窗，避免轮询后弹窗还停在打开那一刻的快照。配套新增 `tests/unit/dailyExpensePaymentView.spec.tsx` 5 例（三段顺序、逐笔字段与驳回标记、无余额无表单、金额边界与必填、`operationId` 复用且账户进载荷），`tests/unit/dailyExpenseTable.spec.ts` 改写为「登记付款」入口并加三态、驳回不计已付、部分付款、入口权限 5 条。单元用例数因此从 1508 变为 **1518 通过 + 1 跳过（共 1519 项）**；文件数 214→**215**、`check-size` 356→**357**、`check-boundaries` 332→**333**（各 +1 来自新增的 `src/services/dailyExpensePayment.ts` 与 `src/components/DailyExpensePayment.css`）、用例登记 256→**257**。232 实测 `gate` 退出码 0。**反向验证**：把 `partial` 的文案改成「未付款」后，列表与弹窗两张 spec 共 3 条断言变红，还原后全绿（日志留在 232 `~/gate-t03/reverse-t03.log`）。

> **上一批（历史记录，相对 `9982c34`，票 02 日常费用录入时说清付没付）**：录入一条日常费用时就能说清这笔钱付没付。录入弹窗加「付款状态」下拉（未付款／已付款），位置与工资登记弹窗的款项状态一致；选未付款时付款账户与凭证整块不渲染，选已付款时展开并由新建的 `src/services/dailyExpensePaymentDraft.ts` 把「状态 + 草稿」翻成载荷，纯函数两次产出逐字节相同以保证幂等签名稳定。`useDailyExpenseDomain.ts` 加了 `payMode`，付款账户的必填校验改为「这次保存会带付款时才必填」——原校验在未付款路径上会拦下保存；未付款的载荷不带任何账户字段。
>
> **同时补正三态口径（真缺陷）**：`dailyExpensePaymentTotals` 原先只看明细金额之和，把「待核实」也算成已付，于是一笔全额待核实的费用显示「已付款」。口径应是两件事的合取——金额够了、而且全部有效明细都核实了，才算已付款；金额够了但还有待核实的，是未付清。现改为：没有有效明细为 `unpaid`；`remainingMinor > 0` 或存在非 `verified` 明细为 `partial`；否则 `paid`（被驳回的明细照旧在 `dailyExpensePayments` 里排除，不进核实判断）。票 02「保存已付款后列表状态是未付清」由此才成立。金额异常（费用为 0 或历史明细超过费用）时只要明细全都核实仍判已付款，拦截仍由服务端视图负责。
>
> 配套新增 `tests/unit/dailyExpensePaymentMode.spec.tsx` 16 例（选未付款时无付款输入框、选已付款时有账户与凭证、无权限时已付款 disabled 且加提示、主按钮在未付款时可用、编辑态不产生意外付款、账户必填只在会带付款时生效、幂等签名逐字节稳定、保存后明细状态是 `partial`），订正按旧口径写下的 8 处断言（`paymentStatus` / `dailyExpenseFirstPayment` / `dailyExpenseReconcileRevoke` / `dailyExpensePaymentMode`），并在 `paymentStatus.spec.ts` 补一条「全部核实才 paid」的说明性用例。单元用例数因此从 1491 变为 **1508 通过 + 1 跳过（共 1509 项）**；文件数 213→**214**、`check-size` 355→**356**、`check-boundaries` 331→**332**（各 +1 来自新增的 `src/services/dailyExpensePaymentDraft.ts`）、用例登记 255→**256**。232 实测 `gate` 退出码 0。**反向验证**：把判据里的 `|| !payments.every(payment => payment.status === 'verified')` 整段去掉（回到只看金额的旧口径），`paymentStatus.spec.ts` 的「仍有待核实即未付清」立即变红，改动随即还原。

> **上一批（历史记录，相对 `8c07b65`，票 01 日常费用付款后端链路）**：一条日常费用从「只记了金额」变成「能记清付了多少、还差多少」。三处关键改动：
>
> 1. **付款状态一律由明细派生**：新建 `shared/payment-status.mjs`，工资记录级状态 `payrollRecordStatus` 与日常费用三态 `dailyExpensePaymentTotals`（`unpaid`/`partial`/`paid`）共用一份实现，服务端与前端不各算一遍；`server/payroll.mjs` 删掉本地实现改为转出，`src/services/payrollPayments.ts` 的 `.filter(status !== 'rejected')` 也改走共享的 `registeredPayments`。被驳回的明细不计入已付。
> 2. **保存费用时可一并登记首笔付款**：`server/daily-expense-payments.mjs` 新增 `firstPayment(...)`，校验顺序为账户存在→方式一致→金额>0→不超费用→日期合法→不早于期初，任一项失败整条不落库、不留幂等记录，不出现「费用已存但付款动作丢了」的中间态。`payment: null` 表示明确不付款（给 #02 铺路），不传 `payment` 沿用旧行为按全额登记。
> 3. **撤销核实补上日常费用分支**：`server/funds-history.mjs` 抽出 `dailyExpensePaymentOf(payload, sourceId)` 解析 `expense:<费用>:<明细>`（两段的旧式空壳 sourceId 一律返回 null，不会被当成可撤销对象），驳回/核实/撤销三处共用；撤销分支与工资分支逐行对称，只打回被撤销的那一笔。核实改为整域深拷贝再写回——`postFundsEvent` 返回的 `dailyExpenses` 与入参同引用，就地改会让调用方的「改动前」快照跟着变，收付保护就比不出差异。
>
> **顺带修掉一条真 bug**：`reconcileFundsHistory` 核实时要求 `command.splits[0].accountId === dailyPayment.accountId`，而原来的 `payDailyExpense` 写的明细**根本没有 accountId 字段**，前端 `DailyExpensePayment.tsx` 提交的 `data` 里也没有——也就是说登记的第二笔及以后**永远核实不了**。现在账户从可信来源取：实际付款路径由 `inventoryActualFunds` 注入 `fundsAccountId`（`command.funds.splits[0].accountId`，已在 `postFundsEvent` 里校验过登记权限），审批流路径回退到费用保存时选定的 `context.accountId`。
>
> 配套新增 19 例单测（`paymentStatus.spec.ts` 7、`dailyExpenseFirstPayment.spec.ts` 7、`dailyExpenseReconcileRevoke.spec.ts` 4、`dailyExpensePaymentChainApi.spec.ts` 1 条真实 HTTP 夹具链路：录 100 元登记首笔 60 → 余额未动 → 核实后只减 60 → 再登记 30 → 撤销第一笔 → 余额回滚、反向分录留痕、状态按剩余明细重算）。单元用例数因此从 1472 变为 **1491 通过 + 1 跳过（共 1492 项）**；文件数 209→**213**、`check-size` 354→**355**、`check-boundaries` 330→**331**（各 +1 来自新增的 `shared/payment-status.mjs` 与 `shared/payment-status.d.mts`）、用例登记 251→**255**。232 实测 `gate` 退出码 0。**反向验证**：去掉驳回过滤、移除撤销回写分支、把 accountId 退回 `data.accountId` 旧写法，三种改法分别让 1 / 1 / 3 条用例变红，改动随即还原。

> **上一批（历史记录，相对 `2ae402d`）**：资金核实的筛选下拉从「问题清单」改为「类型字段」。原控件 `aria-label="问题类型"`，选项来自 `fundsIssueLabels`（12 条长句，如「请在客户回款明细选择收款账户并保存」），筛选时按 `item.issues.includes(...)` 匹配——232 上 34 条核实项里旧取值域只剩 `methodEvidenceMissing: 5`，绝大多数选项选不出任何行。现在改为 `aria-label="类型"`，选项来自 `fundsSourceLabels`（8 个类型：客户收款/客户退款/供应商付款/供应商退款/客户零星付款/工资发放/日常费用付款/借款），首项「全部类型」，按 `sourceType` 精确匹配。为此在 `src/services/fundsHistoryPresentation.ts` 新增 `sourceTypeOptions()` 与 `filterBySourceType()`，组件里 `issueFilter`→`typeFilter`、`FundsAccounts.css` 的 92px 定宽改为 `width: auto; min-width: 92px`。配套新增 `tests/unit/fundsHistoryTypeFilter.spec.ts` 4 例（选项与类型字段一一对应且不含任何问题键、按类型保留同类型全部行、空串不筛、旧问题键不再能选中行），并改写 `tests/e2e/funds-accounts.spec.ts` 的工具栏用例（切到 `customerReceipt` 应 1 行、切到 `payrollPayment` 应 0 行，同时证明是按类型而非按问题筛）。单元用例数因此从 1468 变为 **1472 通过 + 1 跳过（共 1473 项）**；文件数 208→**209**、用例登记 250→**251**、`check-size` 354 与 `check-boundaries` 330 未变（本批未增删源文件）。232 实测：下拉 9 个选项、逐类型行数与接口分布逐项吻合（供应商退款 8 / 借款 9 / 供应商付款 5 / 客户退款 2 / 工资发放 7 / 日常费用付款 3 / 客户零星付款 0）、「清除筛选」后回到 34 条。**跑之前先确认 232 上跑的就是要采的那个提交**——232 不是 git 仓库，靠 `git archive` 导出或 `scp`/`rsync` 同步，两边不一致时数字不可外推（核对方式见本节末尾「采集环境核对」）。

> **上一批（历史记录，相对 `e8927ac`，已由 `b7b37c2` 入库）**：`cleanCustomerFiles` 加队列短路——`server/customer-lifecycle.mjs` 新增纯函数 `cleanupEarliestDueAt`（返回「时钟最早何时可能让某个任务到期」，空队列为 `Infinity`），`server.mjs` 的 5 秒扫描在「时钟未到最早到期时刻 **且** state version 未变」时跳过整包读，省掉 `SELECT ... FOR UPDATE` 与 `JSON.parse`；两条判据缺一不可，只看 version 会让退避中的任务永不重试。配套 `tests/unit/customerCleanupSweep.spec.ts` 7 例，其中一条把整个短路判据（时钟到期 OR 版本变化）逐字钉住。另新增 `infra/xinke-oa-gzip.conf`（nginx 响应压缩，不进 gate 计数）。前端代码零改动，故构建产物数字与上一轮持平。

> **上一批采数时的代码状态（历史记录，`13ddb73`~`f88e8e8` 那一轮）**：数字是在**工作树**上跑的，基点为 `7f590bb` 加该批改动（4 处服务端/前端缺陷修复 + 11 个 e2e 用例改写 + 资金流水表按钮样式 + 零风险清理），采集当时未提交。该批改动随后拆成四个提交入库（`13ddb73` 零风险清理、`9c5f07d` 三处缺陷修复、`fae005f` e2e fixture 端口与探活、`f88e8e8` 挂载时序与 TMPDIR），**代码内容未再变动**；提交后在 232 的 `/home/wangke/xoa-e2e` 上复跑 `npm run gate`，结果与下表逐项一致（206 文件 / 1451 项通过 + 1 跳过、check-size 353、check-boundaries 329、check-ui 通过、`REAL_EXIT=0`），可作为该提交状态的基线。零风险清理删除了 `src/hooks/useHooksState.ts` 整文件与 5 处死导出、87 条死 CSS 规则（283 条声明，涉及 33 个 class；另有 9 条规则只从选择器列表里摘掉了 12 个已死选择器，规则本身保留），故 `check-size` 从 354 降到 **353**、`check-boundaries` 从 330 降到 **329**，正好对应删除的 1 个文件；单元测试文件数（206）与用例登记数（248）未变，用例数因 `tests/unit/confirmedPayment.spec.ts` 新增 2 例（服务端自有字段不参与回款比对、缺省附件列表等价于空列表）而变为 **1451 通过 + 1 跳过（共 1452 项）**。

> **本批改动（相对 `b7b37c2`）**：工资历史补号——`server/record-numbering.mjs` 原先只给新增行与借款补号，历史工资与付款明细永远补不上号（生产 72 条工资因此缺单号）。现在 `scope === 'payroll'` 与 `scope.startsWith('payrollPayment:')` 也走补号，并把补号日期改成该记录**自己的创建日**（`payrollDay()` 先取 `createdAt`、退回 `month` 补 `01`；付款明细取 `shanghaiDay(createdAt)`），而不是记成补号当天——否则 72 条历史工资会全部挤在同一天的流水号里，单号就失去了对账意义。`server/funds-history.mjs` 同步让核实项与流水的 `documentNumber` / `sourceNumber` 回退到补出的单号。单号不进证据指纹（`payrollPaymentEvidence` 只收 recordId/paymentId/amount/date/method/accountId/note/attachments），故补号不会让已入账事件被判成篡改。配套 `tests/unit/recordNumbering.spec.ts` 2 例（历史工资与分期按各自创建日补号、补出的号在后续写入中保持稳定）、`tests/unit/fundsHistory.spec.ts` 1 例。单元用例数因此从 1458 变为 **1461 通过 + 1 跳过（共 1462 项）**；文件数、`check-size` 353、`check-boundaries` 329、用例登记 249 均未变。

> **本批改动（相对 `105fc49`，`a5ff614`）**：旧版记录级资金事件的来源编号回退。`105fc49` 已给历史工资补出单号，但 `server/funds-source.mjs` 只在索引里登记「记录 + 明细」两级键（`payroll:<记录>:<明细>` / `expense:<记录>:<明细>`），而旧版资金事件写入时只有记录级 `sourceId`（`payroll:<记录>` / `expense:<记录>`），两边永不相等，账户流水页这些分录的来源编号仍为空白。现在单笔明细时额外登记一个记录级键让旧事件无歧义对上；多笔明细下记录级身份指向不明，**不登记，宁可留空也不张冠李戴**。配套 `tests/unit/fundsSource.spec.ts` 3 例（旧格式单笔能解析、多笔不猜、日常费用同样回退）。单元用例数因此从 1461 变为 **1464 通过 + 1 跳过（共 1465 项）**；文件数、`check-size` 353、`check-boundaries` 329、用例登记 249 均未变。232 实测：修复前 21 条分录中 8 条有编号，修复后工资两条旧格式分录（`FK202612100001` / `FK202612100002`）补上编号；`funds-accounts` / `funds-revoke` / `inventory-actual-funds` 三个 e2e 文件 28 例全过。

> **本批改动（相对 `f1fc2c9`）**：工资页显示付款明细单号。核实页与流水页都能看到 `FK-…` 单号，但工资页只有「日期 · 共 N 笔」，无法把两边的记录对上。现在新建 `src/components/PayrollPaymentList.tsx` 提供两处展示：列表的「发放日期」列下方逐行列出每一笔的单号（多笔全列，`title` 带日期/金额/状态），工资条弹窗在「发放日期」之后加「付款明细」表（单号、日期、金额、状态），与打印版 `payrollPayslipHtml` 的「付款批次」表同口径。为此把批次排序从 `payrollPaymentBatches(record)` 里抽成 `sortPayrollPayments(payments)`，两处共用一套顺序（日期新→登记时间新→id 兜底）。配套 `tests/unit/payrollPaymentNumbers.spec.tsx` 4 例（单笔列出、多笔全列、无明细不出单号、工资条表逐笔带金额与状态）。单元用例数因此从 1464 变为 **1468 通过 + 1 跳过（共 1469 项）**；文件数 207→208、`check-size` 353→**354**、`check-boundaries` 329→**330**、用例登记 249→**250**。

> **本次采集的环境**：在 232 的 **`/tmp/xoa-backfill`** 上跑：本机 `rsync` 同步当前工作树的完整树（含 `tests/`），`node_modules` 软链到 `~/xinke-oa` 的现成依赖。文件数与用例数是硬数字，耗时不外推。**注意 `git archive HEAD <路径>` 只导出点名的路径**，导出子集跑出的文件数不可与全树相比；采数必须导出全树（`git archive HEAD | gzip` 或 `rsync` 全量）。本轮 232 与本机都是 207 文件 / 1461 项通过 + 1 跳过。

> **更早的采集（同日，清理之前，历史记录）**：代码在 `/tmp/xoa-20261212`，为 206 文件 / 1449 项通过 + 1 跳过、check-size 354、check-boundaries 330、主 chunk 498.42KB / gzip 140.81KB、主 CSS 178.27KB / gzip 29.80KB。

> **AppleDouble 陷阱（每次都要做）**：从 macOS 同步或打包到 232 后，先 `find . -name "._*" -not -path "./node_modules/*" -delete` 再跑 gate。2026-12-09 首次在 `/tmp/int-e2e` 跑 gate 时因 793 个 `._*` 报出 **550 个 `Parsing error: Invalid character`**，与代码质量无关；即使源头用 `git archive` 打包，字节中途经过 macOS 文件系统仍可能生成。

> **历史采集（工资分支合入前）**：2026-12-09 早些时候在 `0fac4cf`（工资分支顶点）上采集为 **177 文件 / 1053 通过 + 1 跳过**、check-size 331、check-boundaries 310；再早一次在 `5095f17` 上为 176 / 1042 / 1。runtime-diagnostics 十一票收口时在 `0a228d9` 上为 **189 文件 / 1316 通过 + 1 跳过**、check-size 344、check-boundaries 321。三次都是真实输出，差别只在提交号。
这张表只记「跑这条命令会看到什么」。凡是命令输出里看不到的东西，不进这张表（见下方「为什么这两行只记判定」）。

**历史采集记录（2026-12-08，质量门禁加固之前）**：当时 gate 采集为 ESLint 0 error / 0 warning、`tsc -b` 0 error、166 文件 917 项通过 / 1 跳过、check-size 329、check-boundaries 308、check-ui 通过（232 实测，退出码 0）；**同日变更**：修复 `#01` 管理员重置密码缺陷——`server/handlers/auth.mjs` 调用 `requireAnyPermission` 却未导入，ReferenceError 被 catch 吞成 400，重置密码 100% 失败（缺陷由 1578c9a 外提 handler 时引入，存活 8 天且门禁拦不住，因 `tsc -b` 只覆盖 `src/`、ESLint 忽略服务端）；补上 import，并把 `passwordHash`/`verifyPassword`/`validPassword` 从 `server.mjs` 抽到 `server/passwords.mjs`，使测试与路由共用真实 scrypt 实现而非复刻语义；新增 `tests/unit/passwordReset.spec.ts`（真实 HTTP + `createRouter`，覆盖「管理员登录 → 重置他人密码 → 新密码登录成功 / 旧密码失败」与「无 users 权限者被 403 拒绝」，修复前 2 项全红、修复后全绿）；`server.mjs` 766→735 行（**这是当日数字，现已过时**：质量门禁加固后实测 731 行，以「基线数字」节为准；本节所有历史数字同理，只代表记录当天）；**同日变更**：`gate` 的类型检查由 `tsc --noEmit` 换成 `tsc -b`，并新增 `npm run typecheck`。原因是 `tsc --noEmit` 只走 `tsconfig.json` 的 `include: ["src"]`，不编译 `tsconfig.node.json`，导致 `vite.config.ts` 引入 `vitest/config` 后触发的 `TS18028` 只会在 `npm run build` 里才暴露；`tsc -b` 沿 `references` 同时检查两个项目，232 实测耗时 22.9s vs `tsc --noEmit` 23.3s，且能抓到 `src/App.tsx` 的类型错误（退出码 1）。2026-12-07 采集：ESLint 0 error / 0 warning、tsc 0 error、165 文件 915 项通过 / 1 跳过 49.13s、check-size 328、check-boundaries 307、check-ui 通过（以上为 232 实测，退出码 0）；**已修复**：`.agents/worktrees/` 的副本曾让 ESLint 报 466 个 tsconfigRootDir 解析错误、并让 Vitest 重复执行 worktree 内的旧用例；现已在 `eslint.config.mjs` 的 IGNORES 与 `vite.config.ts` 的 `test.exclude` 中排除该目录，并写入 `.gitignore`，本机 `npm run gate` 直接全绿；同日完成 P2-6a 页面装配拆分（`PageAssembly.tsx` 912→52 行，新建 9 个页面视图 + `RootModals` + `PageViewContext`，提交 `046d10b`）与 P2-6b 六视图迁移（App.tsx main 六块迁入 `src/components/pages/` 的 `FundsLedgerView`/`InvoiceLedgerView`/`RemindersView`/`InventoryView`/`CustomerRefundsView`/`CustomerPaymentsView`，App.tsx 1894 行）；同日完成角色权限管理修复（财务组补资金/发票/借款/工资 16 项、管理员组补全、新增角色默认「总览」、父节点部分选中改 indeterminate、删除正在编辑角色后重开编辑态）、App.tsx P0 抽取（`src/services/pageAccess.ts` 承接导航停留判定与回退）、P1 弹窗外提（`CostEditModal`/`CustomerInfoEditor`/`PaymentInvoiceSourcePicker`）与 P2 首刀（利润分析计算抽为 `src/services/profitAnalysis.ts` + `src/hooks/useProfitAnalysis.ts`，App.tsx 2990→2706 行）、P2 第二刀（仪表盘统计与客户目录过滤的纯计算下沉到 `src/services/dashboardSummary.ts`/`src/services/clientDirectory.ts` 及 `useDashboardSummary`/`useClientDirectoryFilters`，App.tsx 2706→2665 行）、P2 第三刀（费用统计行过滤/排序/合计下沉到 `src/services/companyExpenses.ts` 与 `useCompanyExpenseRows`，审计日志搜索下沉到 `src/services/auditSearch.ts` 与 `useAuditSearch`，App.tsx 2665→2606 行；审计搜索遇到缺省字段用 `undefined.toLocaleLowerCase()` 会崩溃，已改 `String(value ?? "")` 兜底并补 5 项单测）、P2 第四刀（把 `<main>` 页面装配整体迁移到 `src/components/PageAssembly.tsx` 的 `usePageAssembly`，App.tsx 2606→2231 行；修复登录前 session 为 null 时 hook 直接访问 `ctx.session.*` 的白屏，以及 ctx 漏传 `companyExpenseRows` 导致公司台账页 undefined 崩溃）、P2 第五刀（根级弹窗区整体迁入 `PageAssembly`，App.tsx 2231→1884 行；232 验收覆盖新增客户、客户详情、角色权限、供应商管理、修改密码、添加成员六个入口）；同日完成 P2-7 页面状态 hooks 下沉（6 处折叠状态改用 useCollapsibleList、审计搜索接入 useDebouncedValue 防抖，App.tsx 1897 行；新增 useListPagination/useCollapsibleList/useHooksState/useDebouncedValue 四个 hooks 模块）；同日完成 P2-7b 分页组统一接入 useListPagination（detail×4/recent/reminders/companyExpense/client/audit 共 9 组，内建页码收敛并移除 6 处 clamp effect）；同日完成 P2-8 页面回调下沉（`src/components/pages/pageHandlers.ts` 工厂承接资金/发票/库存/付款四个视图的长回调，App.tsx 1897→1735 行）；同日把 pageHandlers 的依赖从宽松 Record 收紧为四组类型化接口（字段缺失/多余在 tsc 编译期拦截）；同日完成 P2-8c 页面状态 hooks 化（公司信息弹窗/收款账户/UI 菜单三组共 16 个 useState 移入 useCompanyInfoModalState/useReceiptAccountState/useUiMenuState，App.tsx 1743 行）；同日完成 P2-8d 分页状态组 hooks 化（新建 `usePaginationState`/`useDetailPagination`，audit、利润分析、最近客户、提醒、公司费用、公司信息与明细四表共 10 组 20 个 useState 移入，App.tsx 1734 行、useState 40 个）；同日完成 P2-8e 状态组 hooks 化（登录会话、客户目录折叠、公司费用筛选、成本选择、库存来源五组共 18 个 useState 移入 `useLoginSessionState`/`useDirectoryCollapseState`/`useCompanyExpenseFilters`/`useCostSelectionState`/`useInventorySourceState`，客户目录展开、利润筛选、仪表盘日期筛选三组移入 `useClientDirectoryUI`/`useProfitFilters`/`useDashboardFilters`；App.tsx 1736 行、裸 useState 18 个）；2026-12-05 晚采集：ESLint 0 error / 0 warning、tsc 0 error、162 文件 898 项 61.41s、check-size 269、check-boundaries 253、check-ui 通过；同日完成两轮零风险治理：第一批删除 5 个死文件（`ClientDirectory.tsx`/`FundsPermissionGroup.tsx`/`ProductScan.tsx`/`useModuleSync.ts`/`moduleState.ts`，纯函数迁至 `src/services/fundsPermissions.ts`）、ESLint 139 条警告清零、`index.html` theme-color 改 `#176b64`；第二批把字体 `@import` 改为 `index.html` 的 link 预加载（DM Sans / Space Grotesk / Plus Jakarta Sans，并加两个 preconnect）、删除 2 个未引用 logo 图片（`xinke-logo.png`/`xinke-logo-full.png`，保留 `xinke-logo-transparent.png`）、纯图标按钮 aria-label 全站核验无缺口；同日全站导出按钮统一到「选择标签/清除筛选」之后：工资页 `ToolbarExport` 移到 `ToolbarClear` 后、日常费用页导出移到标题行末尾并压缩筛选下拉 132→124px；历史记录：2026-12-04 gate 采集：ESLint 0 error / 139 warning、tsc 0 error、161 文件 892 项 79.99s 起、同日新增 `src/services/fundEntity.ts` 统一单据实体投影（编号回退、状态文案、金额格式），借款列表与资金核实表的编号/状态/导出状态都改走它；本轮末次采集 162 文件 898 项 56.67s、check-size 272、check-boundaries 256、check-ui 通过；同日账户流水与资金核实的「来源编号」列移到「实际日期」之后、资金核实表支持删除已驳回的借款记录（复用 `funds.payment.delete`），同行补充「编辑」按钮，已驳回借款可回填字段后再保存并回到待核实；同日借款记录缺单号时会在下一次写入自动补发 JK/HS 单号（`server/record-numbering.mjs` 只对 `borrowing` 范围放行补号）；同日资金账户页工具行单行化、账户管理补齐清除筛选与非现金抵账统计、新增 `src/services/uuid.ts` 兼容非安全上下文、撤销核实弹窗去掉技术 ID 与失效文案指针、`protectReconciledFundsHistory` 修正撤销自拦截与历史数据不一致误报；此前批 4 前端治理：`ui/InputNumber` 统一金额输入、资金账户「效验」导出、剩余导出迁移到 `ToolbarExport`；`tests/inventory-fixture.mjs` 种子回退后 gate 全绿；构建为同日 `npm run build` 输出；批 5 资金域新增「账目审计」视图：按账户/期间展示期初、收支、内部转账、期末余额与分类汇总、异常清单，支持 CSV 与打印/PDF 导出；`shared/funds-permissions.mjs` 增第五板块 `fundsAuditView`，服务端新增 `/api/funds/audit` 复用账户流水报表；232 验收见「已知未完成」末条；**2026-12-04 已整体移除**（页签、`fundsAuditView` 权限、`/api/funds/audit` 路由与两组测试一并删除，能力并入「账户流水」的时间筛选与导出）。

| 项目 | 数值 | 命令 |
| --- | --- | --- |
| `src/App.tsx` | 在上限内（`PER_FILE_LIMITS` 硬上限 3000） | `npm run check:size` |
| `server.mjs` | 在上限内（全局上限 1200；#20 后路由表与业务 handler 全部外提，密码原语迁至 `server/passwords.mjs`，已低于上限、不再豁免） | 同上 |
| ESLint | 0 error / **0 warning**（票 07 遗留的 `src/services/telemetry/install.ts:40` 未使用导入已由 `473691b` 清掉，2026-12-09 232 实测 `LINT_EXIT=0` 且无任何输出行） | `npm run lint` |
| `tsc -b` | 0 error（同时覆盖 `src/` 与 `tsconfig.node.json` 的 `vite.config.ts`） | `npm run gate` |
| `typecheck:server` | 0 error（`tsc -p tsconfig.server.json`，非严格） | `npm run gate` |
| 单元测试 | 225 文件 / 1622 项通过 + 1 跳过（共 1623 项，2026-12-20 票 05 采集）；耗时未采集（随负载波动，**文件数与用例数是硬数字，耗时不是**） | `npm run test:unit` |
| 规模检查 | 扫描 357 个文件，豁免 0 个（2026-12-20 票 05） | `npm run check:size` |
| import 边界 | 扫描 333 个文件，src 根仅 App/main（2026-12-20 票 05） | `npm run check:boundaries` |
| UI 样式 | 通过（令牌、公共组件、列表类、按钮白名单） | `npm run check:ui` |
| 用例登记 | 271 个用例（单元 225 / E2E 46）全部已登记，计数行与实测一致（2026-12-20 票 05） | `npm run check:registry` |
| 构建 | 主 chunk 512340 字节 / gzip 145.54KB（`dist/assets/index-Dcrpc9zO.js`，2026-12-19 费用明细分页改动后采集） | `npm run build` |
| 主 CSS | 191668 字节 / gzip 31.51KB（`dist/assets/index-tDL-IrgT.css`，2026-12-19） | `npm run build` |
| HTTP 快照 | 34 例新旧 server 对比 0 diff（`#20` 验收） | 见票 `#20` |

`npm run audit:hi` 的六项指标不在这张表里——它们的口径与 `gate` 各项完全不同，单列在下一节「审计指标口径」，具体数值见每次的运行报告。

已知 warning：**0 条**（2026-12-09 232 实测）。此前唯一的一条 `src/services/telemetry/install.ts:40` 未使用导入（`HEARTBEAT_STORAGE_KEYS`，票 07 心跳接线引入）已由提交 `473691b chore(telemetry): 清掉 install.ts 未使用的 HEARTBEAT_STORAGE_KEYS 导入` 清除，本轮 `npm run lint` 在 232 上无任何输出行、退出码 0。（历史：2026-12-05 晚曾把 139 条 `exhaustive-deps`/`no-unused-vars` 全部清理，此后服务端解锁时短暂出现 8 条，已由票 `#03` 同票清除。）

**为什么这两行只记判定、不记单文件行数。** `check-size` 的通过输出只报扫描总数与上限（`check-size: OK（扫描 N 个文件，豁免 0 个，单文件上限 1200 行，App.tsx 目标上限 3000 行）`），**不报任何单文件的行数**；它的错误输出也只在超限时才会带出某个文件的行数。所以「命令列写 `npm run check:size`、数值列写某个文件的行数」这种组合是复现不出来的——读者照命令跑一遍，永远看不到那个数字。

这里原先记过具体行数，并且踩到了更深一层的问题：**同一张表里两种口径混用而都没标注**。实测历史提交可以确认——`d10c707` 记 1894、`ded9778` 记 1897、`f4a5554` 记 3000，对应的是 `check-size` 的总行数口径；而 `7364e11` 记 1735、`d64d781` 记 1743、`40f6eca` 记 1734、`09ea655` 记 1736，对应的是**非空行数**（当时各提交的总行分别是 1779 / 1786 / 1777 / 1779）。两组数字都各自准确，但混在一处就成了「同一列里 1735 与 1894 不可比」。

结论：**单文件行数不属于这张表**。它随每次重构变化，且有两种合理口径（总行 / 非空行），把它钉进「唯一真源」只会制造不可比的数字。要查时直接量，并说明用的哪种口径：

```bash
wc -l src/App.tsx server.mjs                  # 总行，与 check-size 的 countLines() 同口径
grep -cv '^[[:space:]]*$' src/App.tsx         # 非空行，另一种常见口径；两种不可混比
```

### 采集环境核对

**232 不是 git 仓库，代码是推上去的，所以「232 上跑绿了」不等于「提交的东西是绿的」。** 采集数字前必须确认 232 上跑的就是要采的那个提交，否则会采到只存在于 232 的残留文件、或别的批次的代码造成的数字。两种同步方式的核对义务不同，见下「两种同步方式与各自的核对义务」；无论哪种，**`find . -name "._*" -delete` 都不能省**。

#### 2026-12-10 本轮采集（提交 `f1e5e40`，本轮所用）

本次**不用常驻副本**：`~/xinke-oa` 里混着他人未提交的 3 个 dashboard 单测，在上面采会得到 203 文件 / 1423 项，那不是提交 `f1e5e40` 的数字。改从提交本身导出到 232 的临时目录采：

```bash
git worktree add /tmp/xoa-baseline f1e5e40
rsync -az --delete --exclude node_modules --exclude .git --exclude data \
  --exclude .env --exclude dist --exclude .agents --exclude playwright-report \
  /tmp/xoa-baseline/ xinke-232:/tmp/xoa-baseline/
ssh xinke-232 'cd /tmp/xoa-baseline && ln -sfn ~/xinke-oa/node_modules node_modules \
  && find . -name "._*" -not -path "./node_modules/*" -delete && npm run gate && npm run build'
```

`node_modules` 软链到常驻副本的现成依赖（232 上不重装）。`/tmp/xoa-baseline` 的字节就是提交本身，不存在混入他人未提交改动的可能；`find` 之后 gate 输出 200/1413/1、`check-size 352`、`check-boundaries 328`、`check-registry 242`、退出码 0，build 主 chunk 496.92KB / gzip 140.40KB，与本机逐项一致。采完 `git worktree remove /tmp/xoa-baseline`。

#### 2026-12-10 上一轮采集（提交 `73d9c71`）

> 那一轮是在常驻副本 `~/xinke-oa` 上跑的，当时里面还没有他人的未提交文件，所以数字有效；本轮起常驻副本不再干净，采数一律走 `git worktree` 导出。

当时不走 `git archive`，直接在常驻副本 `~/xinke-oa` 上用 `rsync` 同步后跑（`--exclude .env`，故 232 上的 `.env` 保持 12-08 补过 `COMPANY_INFO_ENCRYPTION_KEY` 的那份）：

```bash
rsync -az --delete --exclude node_modules --exclude .git --exclude data \
  --exclude test-results --exclude .env --exclude '._*' ./ xinke-232:~/xinke-oa/
ssh xinke-232 'cd ~/xinke-oa && find . -name "._*" -not -path "./node_modules/*" -delete && npm run gate'
```

**这一轮没有做逐文件哈希比对**，只做了内容抽查（`grep -c` 本票新改动：`payroll-form-basic` 在 `src/components/PayrollPanel.tsx` 命中 1 次、在 `src/components/PayrollPanel.css` 命中 2 次（桌面 3 列 + 640px 断点 2 列），`<label className="secondary-btn attachment-upload-btn"` 在 `PayrollPanel.tsx` 命中 1 次，`工资付款方式` 在该文件命中 0 次（该字段已删）），随后 gate 输出 199/1406/1、`REAL_EXIT=0`，与本机逐项一致。抽查能证明新改动到位，但**不能证明 232 上没有多余残留**（`~/xinke-oa` 是常驻副本，历史上积累过别的批次文件）。要严格采数，仍应走下面「内容哈希逐文件比对」那套。

#### 2026-12-09 上一轮采集（提交 `b592d54`）

```bash
git archive b592d54 | ssh xinke-232 'rm -rf /tmp/merge-verify && mkdir -p /tmp/merge-verify && tar -x -C /tmp/merge-verify'
ssh xinke-232 'ln -sfn ~/xinke-oa/node_modules /tmp/merge-verify/node_modules'
ssh xinke-232 'cd /tmp/merge-verify && find . -name "._*" -not -path "./node_modules/*" -delete && npm run gate'
```

导出源就是提交号本身，不存在混入残留文件的可能；`find` 之后 232 侧共 808 个文件（含 `.scratch` 等未跟踪目录外的全部提交内容）。gate 与 build 均为 `GATE_EXIT=0`。

#### 2026-12-09 早先一轮（内容哈希逐文件比对，方法留档）

这一轮改用**内容哈希逐文件比对**，比只比文件集更硬：两边各算每个文件的 sha256 前 16 位，按相对路径排序后 `diff`，输出为空才算通过。脚本如下（临时脚本，未入库）：

```bash
# hashlist.mjs：递归遍历，跳过 .git/node_modules/dist/var/data/uploads/test-results/
# playwright-report/tmp/.agents/.agent-teams/.scratch/production-backups 与 *.tsbuildinfo，
# 对每个文件输出 "<sha256 前 16 位>  <相对路径>"，按路径排序。
node hashlist.mjs <本地工作区>  > local.txt
node hashlist.mjs <232 上的副本> > remote.txt
diff local.txt remote.txt
```

同步与核对的做法：

```bash
# 1) 用 rsync 从集成分支工作区推到 232 的独立目录（不动 ~/xinke-oa 常驻副本）
rsync -rlptz --delete \
  --exclude='.git' --exclude='node_modules' --exclude='dist' --exclude='var' --exclude='data' \
  --exclude='uploads' --exclude='test-results' --exclude='playwright-report' --exclude='tmp' \
  --exclude='.agents' --exclude='.agent-teams' --exclude='.scratch' --exclude='production-backups' \
  --exclude='*.tsbuildinfo' --exclude='.env' \
  ./ xinke-232:/home/wangke/xinke-oa-t19/

# 2) node_modules 软链到已有副本（版本先核对一致，见下）
ln -s /home/wangke/xinke-oa-t17/node_modules /home/wangke/xinke-oa-t19/node_modules

# 3) 两端各算哈希后逐文件比对
```

结果：**两端各 726 个文件，`diff` 输出为空，内容逐字节一致**。这一轮没有出现任何「只在 232 存在」的残留文件——因为用的是全新目录，不存在历史残留。

依赖一致性单独核对过（避免「代码一致但依赖不同」这种隐性偏差）：

- `package.json` 与 `package-lock.json` 在 `~/xinke-oa-t17` 与集成分支**逐字节一致**（`diff` 无输出）
- 关键包版本两端一致：vitest 5.0.1 / eslint 10.16.0 / typescript 5.9.3 / pino 10.4.0 / pino-http 11.0.0
- Node 版本不同（本机 v24.23.0、232 为 v22.23.5），这是既有的长期差异，`engines` 要求 `>=22.5.0`，两端都在范围内

#### 2026-12-08 那一轮（历史，方法留档）

```bash
# 1) 两端各列出代码文件（排除 node_modules/.git/dist/.scratch）
find . -path ./node_modules -prune -o -path ./.git -prune -o -path ./dist -prune -o \
  -path ./.scratch -prune -o -type f \( -name "*.mjs" -o -name "*.ts" -o -name "*.tsx" \
  -o -name "*.js" -o -name "*.json" -o -name "*.css" \) -print | sed 's|^\./||' | sort

# 2) 两端各算 md5 后逐文件比对
```

结果：本地 566 个、232 上 570 个，**内容不一致 0 个**；多出的 4 个全部只在 232 存在：
**232 不是 git 仓库，代码是推上去的，所以「232 上跑绿了」不等于「提交的东西是绿的」。** 采集数字前必须确认 232 上跑的就是要采的那个提交，否则会采到只存在于 232 的残留文件、或别的批次的代码造成的数字。两种同步方式的核对义务不同，见下；无论哪种，**`find . -name "._*" -delete` 都不能省**（理由见方式 A 下的 AppleDouble 说明）。

| 只在 232 的文件 | 来源 | 是否影响数字 |
| --- | --- | --- |
| `src/App.css` | 提交 `9001af8` 已删除该文件，232 未同步 | **影响** `audit:hi` 的 `ui` 四项（见下） |
| `tests/probe-borrow-reconcile.mjs` | 12-01 的临时探针，从未进 git | 不影响（`tests/` 不在 `check-size` / `check-boundaries` 分母内，且无诊断） |
| `tests/probe-pending.mjs` | 同上 | 同上 |
| `.tmp-pw-232/...` | Playwright 浏览器缓存目录 | 不影响（不在任何扫描根内） |

`src/App.css` 的影响是实打实的：它在 `src/` 下且是 `.css`，会进 `audit:hi` 的 `ui` 分母，且**不在 `OFF` 白名单里**，于是被计入四项统计。清理前 232 报 `CSS 文件 23，硬编码颜色 171，间距 px 362，字号 px 67，尺寸 px 339`；清理后报 `22 / 85 / 209 / 49 / 203`，与本机一致。**这就是为什么数字必须来自核对过文件集的环境——同一份代码，多一个残留文件就能让 UI 指标翻倍。**

处置：三个残留文件已移到 232 的 `/tmp/t11-backup-232/`（未删除，可复原），然后重跑采集。

#### 两种同步方式与各自的核对义务

**方式 A：`git archive` 导出（2026-12-09 起用这个）。** 代码从提交号直接产出，232 侧无需再做逐文件比对——导出源就是那个提交，不可能混入只存在于 232 的残留文件。

```bash
# 本机：按提交号导出（不是工作区，避免带上未提交改动）
git archive 0fac4cf | ssh xinke-232 'mkdir -p /tmp/int-e2e && tar -x -C /tmp/int-e2e'
# 232：node_modules 软链过去，避免每次 npm ci
ssh xinke-232 'ln -sfn ~/xinke-oa/node_modules /tmp/int-e2e/node_modules'
# 232：清 AppleDouble（见下），再跑
ssh xinke-232 'cd /tmp/int-e2e && find . -name "._*" -not -path "./node_modules/*" -delete && npm run gate'
```

**这个方式仍然逃不掉 AppleDouble**：2026-12-09 的 `/tmp/int-e2e` 首次 gate 就是 **550 个 `Parsing error: Invalid character`**，来自 793 个 `._*`。即使源头用 `git archive` 打包，只要字节中途经过 macOS 文件系统就可能生成。**所以 `find . -name "._*" -delete` 这一步不能省。**

**方式 B：`scp` 推文件（2026-12-08 及以前）。** 必须做逐文件指纹核对，否则会采到只存在于 232 的残留文件造成的数字：

```bash
# 1) 本机按 git 跟踪清单导出 HEAD，逐文件算指纹
git archive HEAD src server shared scripts tests docs | tar -x -C /tmp/headsnap
git ls-files src server shared scripts tests docs | grep -v '^docs/archive/' > /tmp/head-files.txt   # 641 个
shasum -a 256 $(cat /tmp/head-files.txt) | sort -k2 > /tmp/head-shasum.txt

# 2) 232 上对同一份清单算指纹
cd <232 上的目录> && sort -k2 /tmp/remote-shasum.txt > /tmp/r.txt

# 3) 逐行比对
diff /tmp/h.txt /tmp/r.txt | wc -l     # → 0
```

2026-12-08 那一轮的结果：**641 个文件 0 处差异、0 个缺失文件**（对 `5095f17`）。

**232 上会同时躺着多份本仓代码，认错目录是这里最容易犯的错**。2026-12-08 时是 `/tmp/t07-run`（工资批次）与 `~/xinke-oa`（runtime-diagnostics 批次，含 `server/logging.mjs`、`server/telemetry.mjs`，缺 `server/payroll-payments.mjs`）；2026-12-09 又多了 `/tmp/int-e2e`（`0fac4cf`）与 `/tmp/base-e2e`（`7e91c17` 对照用）。**在错的目录上跑会拿到别的批次的数字**（实测 `~/xinke-oa` 上 189 文件 / 1316 项，而非本批的 177 / 1053），据此判断「232 环境漂移」「缺依赖」都是误判。**采集前先 `pwd` 确认，并在报告里写清目录名。**

> **`/tmp/t07-run` 不可作证据**：它的 `test-results/` 六个目录文件时间全部落在 `2026-12-08 20:57:50` 同一秒内（`scp` 拷贝产物，不是本地跑出来的），`playwright-report/` 根本不存在，`.last-run.json` 记 2 条失败却有 6 个失败目录。票 07 早期据此写下的「7 passed / 2 failed (6.7m)」是拼接的，已整段重写。

#### 采集环境的负载说明

232 是 2 核 / 7.3GB 的机器，同时跑着常驻测试实例、vite preview、其它站点进程。2026-12-09 采集时 load average 为 3.51 / 3.22 / 2.16（1/5/15 分钟），**已超过核数**。这直接影响耗时类数字：同一份代码，gate 内那次单测跑 70.37s，单独跑四次分别是 113.02s / 124.51s / 128.59s / 130.66s，差出 1.8 倍。**所以耗时只能作参考区间，硬数字只有文件数、用例数、扫描数与构建体积。**

## 审计指标口径

`npm run audit:hi`（`scripts/audit-hi.mjs`）输出的每个指标都有自己的分母与判据。**同一份报告里的数字不能跨项比较，也不能直接与 `npm run gate` 的数字对比**——它们回答的是不同问题。本节只定义「怎么算」，不记录任何一次运行的具体数值；历史数值见 [archive/audit/](archive/audit/)。

| 指标 | 分母 | 判据 |
| --- | --- | --- |
| `lint`（ESLint） | `eslint .` 实际返回结果的文件总数，含 `src/`、`tests/`、`server.mjs`、`server/`、`shared/`、`scripts/`、根级 `.mjs` 与配置文件。**不等于**「有规则的段覆盖的文件数」——文件被遍历解析就会计入，哪怕它没有匹配任何 `files` 段。注意这类无规则文件**并不受 `js.configs.recommended` 兜底**（实测 `eslint --print-config scripts/check-size.mjs` 返回 `rules: {}`、`globals` 0 个，向该文件注入未定义变量后 `eslint` 仍退出 0），它们只是被计入分母、不产生任何诊断 | 按 ESLint 报告的 severity 分桶：2 计 error、1 计 warning。按 `filePath` 前两段聚合目录分布（`server/handlers/x.mjs` 归到 `server/handlers`）。 |
| `docs`（文档覆盖） | **只有 `src/`** 下的 `.ts` / `.tsx`，排除 `.spec.*` / `.test.*` | 「有文件头文档」= 文件**前 12 行**内出现 `/**` 或 `//` 起始的注释；「有 JSDoc」= 全文出现长度 ≥ 20 字符的 `/** … */`。两者判据不同，所以两个数不能互推。 |
| `docs.moduleDocs`（模块目录文档） | 固定五个目录：`src/components`、`src/components/ui`、`src/services`、`src/hooks`、`src/types` | 该目录（递归）下存在 `README` / 任意 `.md` / `index.ts` 即算「有」。**只查存在性，不查内容质量；且这五个目录不含 `server/` 与 `shared/`，服务端的模块目录文档根本不在统计内。** |
| `tests`（测试登记） | `tests/unit` 下的 `.spec.*` / `.test.*` | 把 `docs/` 下所有 `.md` 拼成一段文本，看其中是否**字面出现**该用例的仓库相对路径。按路径字符串匹配，不解析链接、不按测试内容匹配——所以「文档里写了这个路径」就算登记，哪怕上下文与该用例无关；反之链接里用了相对路径别名也会漏判。 |
| `ui`（UI 样式） | `src/` 下全部 `.css` | `ui.files` 报的是**全部 css 文件数（含白名单）**；`hex`/`pxSpacing`/`pxFont`/`pxSizes` 四项只统计**非白名单**文件（白名单是 6 个设计令牌与覆盖层文件，硬编码在脚本的 `OFF` 集合里）。四项各用一条正则按属性名计数，同一行多个属性算多次；`hex` 认 `#RGB`/`#RRGGBB`/`#RRGGBBAA`。 |
| `longFiles`（规模红线） | `src/` 下的 `.ts` / `.tsx` / `.mjs` | 行数用 `split("\n").length`，**末行有换行时比 `check-size` 的 `countLines()` 多 1**（后者末尾换行会减 1）。筛 > 1200 行。**注意 `server/` 与 `shared/` 不在分母内**——服务端行数看 `npm run check:size`，两者口径不同。 |

### 四条容易误读的地方

**1. 报告里没有的指标，不要以为它通过了。** 脚本不做复杂度分析、不做重复度检测。报告只覆盖上表六项；某项缺席意味着「没测」，不是「没问题」。

**2. 三个「文件数」互不相同，都对，但只在自己的口径下对。**

- `audit:hi` 的 `lint.files` = ESLint 返回结果的文件数（全仓，含 tests / scripts / 根级 `.mjs`）
- `check:size` 的扫描数 = `src` + `server` + `shared` + `scripts` 下 `.ts` / `.tsx` / `.mjs`，再加根级 `server.mjs`；**不含 `tests/`**
- `check:boundaries` 的扫描数 = **只数参与分层的文件**：`walkAllSorted()` 收四个根 + `server.mjs`，但循环里 `classify()` 对 `scripts/` 返回 `null` 就 `continue`，**`scripts/` 下的文件不递增计数**。扩展名比 `check:size` 多一个 `.js`

所以 `check:size` 与 `check:boundaries` 的差额**恰好等于 `scripts/` 下的文件数**——这不是巧合，是设计：脚本本身不参与分层。三者分母不同，任何两个相减都得不出「有多少文件有问题」这类结论。

**3. 服务端（`server/`、`shared/`）的覆盖是「半覆盖」，且这个半覆盖是分阶段形成的。**

- `lint` 项**现在**覆盖 `server/` 与 `shared/`（票 `#03` 解锁，此前不覆盖）
- `docs`、`docs.moduleDocs`、`longFiles` 三项的分母**永远只有 `src/`**，服务端根本不在统计范围内

所以报告里会出现这种组合：ESLint 项报了服务端的问题，但文档覆盖与规模红线两项对服务端**一格都不显示**。**读的人容易误以为「服务端的文档与规模都没问题」，实际是根本没扫。** 要查服务端行数用 `npm run check:size`，要查服务端文档覆盖目前没有工具。

**4. `no-unused-vars` 在 `eslint.config.mjs` 里有三段，但只有两段同名。** src（`:59`）与 tests（`:115`）用的是 `@typescript-eslint/no-unused-vars`，server（`:182`）用的是核心规则 `no-unused-vars`。三段当前都是 `warn`，都不改变 ESLint 退出码——所以「0 warning」是当下状态而非机制保证。要把它变成防线，必须三段同时提到 `error`，而**只改名字最像的那条（`server` 段）会让 src/tests 仍停在 `warn`，防线只补了三分之一**。详见票 `#03` 的 Close reason。

### 口径变了必须记

改 `scripts/audit-hi.mjs` 的分母或判据，等于改指标定义，历史数字立刻不可比。口径变化必须同时写进本节，并在对应的归档快照里注明「此前的数字按旧口径」。**没有这条记录，两份报告的差额就无法解释，会被误读成真实的增减。**

## 结构事实

- `src/` 根只允许 `App.tsx`（装配层）与 `main.tsx`（入口）；其余文件必须归入 `types/`、`services/`、`hooks/`、`components/`。src 根 10 个领域文件已迁入 `src/services/`，杂项 mock 文件 `src/data.ts` 已删除。
- 分层方向：`shared(0) < types(1) < services(2) < hooks(3) < components(4) < App/main(5)`，低层不得依赖高层；`server.mjs` 与 `server/` 不得依赖 `src/`。
- `src/App.tsx` 的拆分史（起点 8966；这段历史的行数有**两种口径**：`#19` 各批与 `P2-7` 记的是 `wc -l` 总行数（与 `check-size` 的 `countLines()` 同口径）；`P2-8` 系列（1897→1735、1743、1734、1736）记的是**非空行数**（按对应提交换算，总行分别是 1779 / 1786 / 1777 / 1779，差额即空行）。两种口径不可混比，跨系列比较时请先统一；第一刀外提 5 个零闭包块（`src/services/apiClient.ts`、`src/services/attachments.ts`、`src/services/formatters.ts`、`src/components/AttachmentPanel.tsx`、`src/components/RegionManagerModal.tsx`）；第二刀已落地 2A/2B/2C：`src/services/appStateRegistry.ts`（`APP_COLLECTIONS` 21 集合 + 快照与密码脱敏）、`src/services/appStateSnapshot.ts`（`getDataSnapshot`/`applyServerData` 收口）、`src/hooks/useAppState.ts`（21 个集合 state 合并为单一 hook），集合 state 不再有第二份源头；2D 客户域已落地：`src/hooks/useClientDomain.ts` 接管客户目录、分组/子组、地区目录、客户资料草稿与附件，`src/services/regionDefaults.ts` 收口默认地区，附件收集统一到 `src/services/attachments.ts` 的 `collectPendingAttachments`；第三刀 `src/hooks/useRecordDomain.ts` 接管记录与回款两域的 state/refs/附件与保存、冲销函数（含未确认回款恢复）；第三刀续 `src/hooks/useCostDomain.ts`、`src/hooks/useDailyExpenseDomain.ts`、`src/hooks/useTypeRegistryDomain.ts` 接管成本记录、日常费用与类型名册三域（#18），App 只保留解构装配；`accountPaymentMethod` 下沉到 `src/services/paymentMethods.ts`，解除 hooks 对 components 的依赖；第三刀收口（#19）已外提 28 个页面与弹窗组件（概览页 `OverviewPage.tsx`、公司台账页 `CompanyExpensePage.tsx`、权限管理页 `PermissionAdminPage.tsx`、客户目录页 `CustomerDirectoryPanel.tsx`、日常费用页 `DailyExpensesPage.tsx`、定时邮件页 `EmailSchedulePage.tsx`、顶栏 `AppTopBar.tsx`、客户详情四个 tab、11 个纯 props 弹窗等），App 由 8966 → 4039；批 6a 把权限管理域下沉到 `src/hooks/usePermissionAdminDomain.ts`（App 4039 → 3769）；批 6b 把模块级启动数据与本地存储读取整体抽到 `src/services/appBootstrap.ts`（种子数据、地区目录、`readStored`/`readSession`/`readNavigationState`/`readInitialCollections`、存储键常量与权限常量，App 3769 → 3197）；批 6c 继续把客户目录过滤/排序（`useClientDirectoryFilters`）、页面标题映射（`src/services/pageTitles.ts`）、定时邮件域（`useEmailDomain`）、公司信息搜索分页（`useCompanyInfoSearch`）、toast（`useToastNotice`）、用户排序（`src/services/userSort.ts`）与侧栏客户分组树（`src/components/ClientGroupTree.tsx`）外提，App 压缩到 **3000 行**；`check-size.mjs` 不再豁免 App，改为 `PER_FILE_LIMITS` 的 3000 行硬上限，ESLint 的 `max-lines` 覆盖同步改为 3000 行。P0 已把导航停留判定与回退抽到 `src/services/pageAccess.ts`；P1 已把成本编辑、运维资料、回款关联来源三个内联弹窗抽到 `src/components/modals/`（`CostEditModal`/`CustomerInfoEditor`/`PaymentInvoiceSourcePicker`，App 2990→2780 行）；P2 第四刀把 `<main>` 页面装配整体迁到 `src/components/PageAssembly.tsx` 的 `usePageAssembly`（App 2606→2231 行，登录前 `session` 为 null 与 ctx 漏传 `companyExpenseRows` 两处白屏已修）；P2 第五刀把根级弹窗区迁入 `PageAssembly` 同一 `usePageAssembly` 的返回组件（App 2231→1884 行，`ctx` 去重后弹窗与页面共用同一套业务闭包）；P2 首刀把利润分析 96 行 `useMemo` 链抽到 `src/services/profitAnalysis.ts`（纯函数）与 `src/hooks/useProfitAnalysis.ts`（App 2780→2706 行）；P2 第二刀把仪表盘统计（日期过滤/合计/催收提醒/最新客户）与客户目录过滤排序的纯计算下沉到 `src/services/dashboardSummary.ts`、`src/services/clientDirectory.ts` 与对应 hooks（App 2706→2665 行）；P2 第三刀把费用统计行的过滤、排序与合计下沉到 `src/services/companyExpenses.ts` 与 `src/hooks/useCompanyExpenseRows.ts`，把审计日志搜索下沉到 `src/services/auditSearch.ts` 与 `src/hooks/useAuditSearch.ts`（App 2665→2606 行；审计搜索原实现遇到日志缺省字段会因 `undefined.toLocaleLowerCase()` 崩溃，service 已改 `String(value ?? "")` 兜底并补 5 项单测）。方案见 [app-decomposition-research.md](app-decomposition-research.md)。
- `server.mjs` 只保留入口装配：`createServer` 入口负责 OPTIONS 预检与路由表装配（`server/router.mjs` 表驱动分派），业务 handler 全部在 `server/handlers/*.mjs`（auth、email、company-info、clients、payroll、catalog、inventory-routes、funds-routes、customer-receipts、cost-payments、state、state-write、uploads），横切层在 `server/{config,http,session,access,static,uploads}.mjs`；`readState`/`writeState`/`getPool`/`initDatabase` 仍留在 `server.mjs`（B8）。**行数不在此记录**——归「基线数字」节的 `server.mjs` 一行统一管，同一事实只在一处维护。方案见 [server-layering-research.md](server-layering-research.md)。
- 借款还款管理（`#01`–`#07`，提交 `35da260`/`b9ad126`/`f27226a`/`20f17cc`/`011e7b9`）：资金域新增 `funds.borrowers`（借款人名册，姓名 + 卡号末四位唯一）与 `funds.borrowingRecords`（借出/收回/借入/归还，状态 `pending`/`verified`/`rejected`）；服务端命令在 `server/borrowing.mjs`（名册与记录保存、驳回后续保存回待核实、编号 `JK`/`HS-YYYYMMDD-00001` 由 `server/record-numbering.mjs` 生成）、HTTP 入口在 `server/handlers/borrowing.mjs` 并经 `server/router.mjs` 登记 `/api/borrowing/borrowers`、`/api/borrowing/records`、`/api/borrowing/options`、`/api/borrowing/commands`；资金核实来源新增 `borrowing`（`server/funds-source.mjs` 标签「借款·借出/收回/借入/归还」、`server/funds-history.mjs` 预览/核实/驳回/撤销全链路，撤销会回退记录状态；证据指纹改用稳定字段白名单）；前端在 `src/components/BorrowingPage.tsx`（页面 + 登记表单 + 借还人页签，工具栏已上移顶栏）、`src/components/BorrowingLedger.tsx`（顶行与页签行）、`src/components/BorrowerPanel.tsx`（借还人名册）、`src/services/borrowingQuery.ts`、`src/services/borrowingApi.ts`；权限 `borrowingView`/`borrowingEdit`（种子权限组与历史用户回补）；导航白名单含 `borrowing`；E2E 全链路扩在 `tests/e2e/funds-accounts.spec.ts`。
- 单体包管理器：npm（`packageManager: npm@11.17.0`）。`pnpm-lock.yaml` 与 `pnpm-workspace.yaml` 已删除，部署脚本只上传 `package.json` + `package-lock.json`。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动开发入口（`dev.mjs`） |
| `npm run dev:vite` | 只起 Vite |
| `npm run api` | 只起 API（`server.mjs`） |
| `npm run test:unit` | 单元测试（文件数与用例数以「基线数字」节为准） |
| `npm run test:e2e` | Playwright E2E；发布前必跑，**不**属于 `gate` |
| `npm run lint` | ESLint（0 error 为通过） |
| `npm run check:size` | 文件规模检查（1200 行上限、豁免只降不升） |
| `npm run check:boundaries` | import 边界检查 |
| `npm run audit:hi` | 六项审计指标（`lint` ESLint / `docs` 文档覆盖 / `docs.moduleDocs` 模块目录文档 / `tests` 测试登记 / `ui` UI 样式 / `longFiles` 规模红线），只报告不判失败；各项口径见上一节「审计指标口径」。`--quiet` 出 JSON |
| `npm run typecheck` | `tsc -b`，一次检查 `src/` 与 `tsconfig.node.json`（含 `vite.config.ts`）两个项目 |
| `npm run typecheck:server` | `tsc -p tsconfig.server.json`，服务端非严格类型检查；追未定义标识符（TS2304）、参数个数不符（TS2554）、明显类型冲突三类信号 |
| `npm run gate` | `eslint .` → `typecheck`（`tsc -b`）→ `typecheck:server`（`tsc -p tsconfig.server.json`）→ `vitest run tests/unit --pool=threads --maxWorkers=2` → `check-size` → `check-boundaries` → `check-ui`；任一步失败即中断，提交前必绿 |
| `npm run build` | `tsc -b && vite build` |
| `npm run migrate:mysql` | MySQL 迁移脚本 |
| `npm run deploy:production` | 生产部署（PowerShell 脚本） |

PowerShell 直接跑 `npm`/`npx` 会被执行策略拦截；用 `cmd /c npm ...` 或 `node node_modules/...`。

## 生效决策摘要

- [ADR 0001](adr/0001-inventory-links-to-fee-documents.md)：库存单据链接费用单据。
- [ADR 0002](adr/0002-moving-average-inventory-cost.md)：移动加权平均成本。
- [ADR 0003](adr/0003-inventory-confirmation-and-reversal.md)：库存确认与冲销。
- [ADR 0004](adr/0004-dispatch-purchase-source-cost.md)：出库采购来源成本。
- [ADR 0005](adr/0005-ui-contract-baseline.md)：UI 契约基准（现状最佳实践、2px 间距、一个 Modal）。
- [ADR 0006](adr/0006-derived-payment-status-and-consolidated-entry.md)：公司费用付款的形态——付款状态由明细派生不落库、入口归拢到公司费用付款管理、日常费用与工资共用一套明细与核实流程。
- P0 结构治理（当时的治理地图未纳入版本库，仓库内无留存）：立质量门禁（ESLint + 1200 行上限 + import 边界脚本）、拆 `App.tsx` 第一刀、拆 `server.mjs` 第一刀、src 根归层、双锁文件收敛为 npm、文档单真源化、`App.tsx` 第二刀的状态注册表与集合 state 收口（2A/2B/2C）、客户域 hooks（2D，含默认地区与附件收集收口）。
- 不引入 tsconfig path alias；边界规则以脚本为可执行版本。
- ESLint 覆盖 `src/`、`tests/`、`server.mjs`、`server/`、`shared/` 五个文件模式（`tests/` 由票 `#04` 纳入，`server.mjs`/`server/`/`shared/` 由票 `#03` 解锁；此前裁决「ESLint 不覆盖 `server/`」已作废）。`scripts/` 仍不在覆盖内——注意这与 `lint.files` 含 `scripts` 并不矛盾：`scripts/` 的文件会被 `eslint .` 遍历解析，但没有任何配置段匹配，因此不受任何规则约束（`eslint --print-config scripts/check-size.mjs` 返回 `rules: {}`，连 `no-undef` 与 `process` 全局都没注入），这就是 `lint.files` 里要列它的原因。服务端另有第二条独立检查 `npm run typecheck:server`（`tsconfig.server.json`），两者分工不重叠——ESLint 按语法作用域判 `no-undef`，类型检查按模块解析判 TS2304，漏报集合不重合。解锁依据见 [module-boundaries.md](module-boundaries.md) 的「已裁决事项」。
- 文档单 context：根 `GLOSSARY.md` 是唯一词汇表，不建 `GLOSSARY-MAP.md`，无 per-context glossary。

## 已知未完成

> 本节记「还没做完的」与「做完了但结论要留着的」。已完成的条目一律加删除线并标 **已完成**，保留是为了记住当时的结论与依据，不是待办——看到删除线就是不用再做。

- `App.tsx` 后续刀：`records`/`payments` 已由 `useRecordDomain` 接管（#17），`costs`/`dailyExpenses` 与类型名册已由 `useCostDomain`/`useDailyExpenseDomain`/`useTypeRegistryDomain` 接管（#18）；已在上限内（`check-size` 的 `PER_FILE_LIMITS` 硬上限即 3000；实际行数请现量，别引用旧数字，两种口径的区别见「基线数字」节）：批 6c 把页面标题映射（`src/services/pageTitles.ts`）、客户目录过滤/排序（`useClientDirectoryFilters`）、侧栏客户分组树（`ClientGroupTree`）、定时邮件域（`useEmailDomain`）、公司信息搜索分页（`useCompanyInfoSearch`）、toast（`useToastNotice`）、用户排序（`src/services/userSort.ts`）外提；剩余为启动/同步编排（`useServerSync`、`appBootstrap`）；P2 第五刀后 `<main>` 与弹窗装配均已外提（App 2231→1884 行），剩余闭包为页面级派生、页面状态与 JSX 渲染，JSX 分区测绘见 `docs/app-jsx-map.md`（#19）；#19 批 1 已外提 11 个纯 props 弹窗（`src/components/` 下 XxxManagerModal/ClientFormModal/RecordModal/DailyExpenseModal/PaymentModal，App 6539→5572），批 2 已外提审计日志面板（`AuditLogPanel.tsx`）、客户收款提醒面板（`FinancialRemindersPanel.tsx`）与公司信息编辑弹窗（`CompanyInfoEditModal.tsx`，App 5572→5441），批 3 已外提客户目录页（`CustomerDirectoryPanel.tsx`）、日常费用页（`DailyExpensesPage.tsx`）、客户详情运维资料 tab（`CustomerInfoTab.tsx`）与权限四弹窗（`PermissionGroupModal.tsx`/`PermissionSaveConfirmModal.tsx`/`UserModal.tsx`/`PasswordModal.tsx`，App 5441→4884，利润分析页因净省不足 30 行跳过），批 4 已外提顶栏（`AppTopBar.tsx`，`document.querySelector(".topbar h2")` 标题覆写改为显式 props 传标题；库存工具槽仍由 props 透传）、客户详情 fee/payment/cost 三个 tab（`CustomerFeeTab.tsx`/`CustomerPaymentTab.tsx`/`CustomerCostTab.tsx`）与定时邮件页（`EmailSchedulePage.tsx`，App 4884→4311；`AppTopBar` 的标题覆写改为 props 后，App 内 20 处外提残留的未用 import 一并清理，ESLint warning 123→103；资金页 profit 分支回传 props 后净省仅 4 行、funds 外壳 1 行与外提相抵、零星付款/公司信息列表/发票台账分支 props 过重，均按票面门槛跳过），批 5 已外提概览页（`OverviewPage.tsx`）、公司台账页（`CompanyExpensePage.tsx`）与权限管理页（`PermissionAdminPage.tsx`，App 4311→4039；页面块已基本搬完，剩余可搬 JSX 很少，缺口转由页面级 hooks 下沉承担）；目标 3000 行以内；见研究笔记第 6 节与票 `#15`、地图。
- `server.mjs` 后续刀：`readState`/`writeState`/`getPool`/`initDatabase`（`server-layering-research.md` 的 B8）仍留在 `server.mjs`；路由分派已是 `server/router.mjs` 表驱动，新增接口只需在表里加一行 + 一个 handler。
- ~~`lint` 有既有 warning 待清零~~ **已完成**（2026-12-05 晚清零 139 条，此后服务端解锁时短暂出现 8 条 `no-unused-vars`，已由票 `#03` 同票清除；2026-12-09 票 07 引入的最后 1 条 `HEARTBEAT_STORAGE_KEYS` 未使用也已由 `473691b` 清除，当前 232 实测 0 error / 0 warning）。
- UI 令牌化：硬编码颜色首轮 573 → 170（**均为 2026-12-01 数字**；两批共新增 42 个语义令牌，值均等于页面现行色，替换后 5 页截图逐像素零差异，映射见 [ui-token-map.md](ui-token-map.md)）；主表候选 **0** 条，单次候选 89 条（每文件出现 1 次、多为真实任意值）见 [ui-token-candidates.md](ui-token-candidates.md)；剩余间距 px 329、字号 px 61、尺寸 px 328 仍待单页核对（**同为 2026-12-01 数字**）。**2026-12-08 实测已明显低于这些数字**：`npm run audit:hi` 的 `ui` 项为硬编码颜色 85、间距 px 209、字号 px 49、尺寸 px 203（口径见「审计指标口径」节）。**这几个数当前都复现不出来**：573 / 170 / 329 / 61 / 328 都是 2026-12-01 那次运行的结果，此后 UI 令牌化改掉了大量硬编码色，现在的 `scripts/` 里没有任何脚本会输出这些值（`audit-token-candidates.mjs` 只统计颜色、不统计 px，而且它会**覆盖** `ui-token-candidates.md`，别顺手跑）。所以不要拿 573 与 170 相减算降幅——既对应不到今天的代码，两者的统计对象也不一定相同。**要当前值只看上面的 `audit:hi` 实测**，那五个数才是 2026-12-08 的。
- E2E 未进 `gate`；是否纳入仍待决策（`#05` 裁决为“发布前必跑、不进 gate”）。（本条后面是历年复跑的流水记录，**数字全部带日期、只代表那一天**；要当前数字看「基线数字」节，别从这里摘。）232 上三条客户域 E2E 当前为 8 passed / 2 skipped（`customer-payment-editor` 的凭证断言已按 `#16` 路线 A 修正为“先传附件再保存”，双端通过，提交 `2152c99`；`#17` 后再次双端 8 passed / 2 skipped；`#19` 批 5 后本机与 232 双端复跑仍为 8 passed / 2 skipped（232 E2E 29.1s、单测 892 项 49.71s；批 6c 后双端复跑仍为 8 passed / 2 skipped、892 项全绿；借款还款管理新增 `borrowing chain` 全链路 E2E（建人 → 借出 → 核实 → 撤销 → 导出），本机与 232 均 1 passed（232 22.4s；借款相关单测 4 文件 24 项在 232 全透）；2026-12-01 UI 统一改造、资金核实缺证回款与借款核实链路修复后，232 全文件 `funds-accounts.spec.ts` **21 passed（2.8m）**（`TEST_EXTERNAL_SERVER=true` + fixture 19383 + vite 5223）；同日 232 `npm run gate` 全绿（169 文件 / 918 项、ESLint 0 error / 141 warning、check-size 270 文件、check-boundaries 258 文件、check-ui 通过），本机 gate 复跑为 170 文件 / 924 项、check-size 275 文件、check-boundaries 261 文件；批 3 全站工具栏迁移（11 个视图的「清除筛选」与日常费用「导出」改走 `ui/ToolbarClear`/`ui/ToolbarExport`，`check-ui` 豁免名单清空）后在 232 跑 6 个相关 spec：**18 passed / 9 failed（9.0m）**，9 条失败（cost-payments 7、invoice-ledger 1、payroll 1）已用 HEAD 版本在同一目录复跑确认同样失败，属 232 上的既有 fixture/交互债（侧栏组未展开、付款方式无可选账户、弹窗多 alert 严格匹配），与本次迁移无关；2026-12-02 批 4（`ui/InputNumber` 统一金额输入、资金账户「效验」导出、剩余导出迁移到 `ToolbarExport`）后，`tests/inventory-fixture.mjs` 种子不再预置 `invoiceRequirement`/`invoiceSourceVersion`（改由需要它的 E2E 通过 `setupPayload` 注入，`invoice-ledger.spec.ts` 已注入），本机 gate 全绿（172 文件 / 933 项、ESLint 0 error / 141 warning、check-size 277 文件、check-boundaries 261 文件、check-ui 通过）；232 上 `funds-accounts.spec.ts` **21 passed（2.9m）**、`invoice-ledger.spec.ts` 1 passed（30.6s）、`payroll.spec.ts` 2 passed（26.8s）；232 既有失败已按项建票并关闭（当时的既有失败票 01–03，该票目录未纳入版本库）；2026-12-02 批 5（资金域新增「账目审计」第五板块 `fundsAuditView` 与 `/api/funds/audit`，页内按期初/收入/支出/内部转账/反转/期末汇总 + 分类汇总 + 异常清单 + 明细，支持 CSV 与打印/PDF）后，本机 gate 全绿（173 文件 / 936 项、ESLint 0 error / 141 warning、check-size 278 文件、check-boundaries 262 文件、check-ui 通过）；232 上 `funds-accounts.spec.ts` 21 passed + `funds-audit.spec.ts` 1 passed（合计 3.1m，该板块与其 E2E 已于 2026-12-04 移除）；`borrowing chain` 断言已按借款页新页签布局（`BorrowingLedger` 顶行页签 + 借还人面板插槽）更新。；**2026-12-11 232 全量 E2E（`/tmp/e2e-1211`，树 `1d1843f`，28.2 分钟）：157 tests / 104 passed / 16 failed / 13 skipped / 24 did not run**；16 条失败已逐条归因（5 条侧栏文案漂移、3 条用例口径不一致、2 条窄屏布局缺陷、1 条阈值过时、3 条交互缺陷、1 条已不存在的弹窗、1 条选择器过时），**处置为 5 条待修、11 条改用例；本批引入 0 条**（`684c15e` 基线与 `1d1843f` 两次全量同为 16 failed 且清单一致），明细见 [archive/acceptance/e2e-failure-attribution-2026-12-11.md](archive/acceptance/e2e-failure-attribution-2026-12-11.md)；24 条 did not run 全部来自 `funds-accounts`/`invoice-allocation`/`payroll-payments` 三个 spec 的 serial 传播。；**2026-12-12 232 全量 E2E 首次零失败（`/home/wangke/xoa-e2e`，24.4 分钟）：157 tests / 144 passed / 0 failed / 13 skipped / 0 did not run**。13 条 skipped 全是代码里 `test.skip` 的显式跳过（`forms-mobile` 7 条与 `isolated-full` 3 条需 `E2E_ISOLATED_SERVER`，`business` 2 条与 `isolated-full` 1 条需 `ALLOW_TEST_WRITES=true`），不是被前序失败带走的。零失败的两个前提：一是按 16 条归因改写的 11 条用例（`3aab9b2`）加 `reloadAndWaitForApp` 重试；二是把 Playwright 的 `TMPDIR` 指到磁盘（`/home/wangke/tmp-e2e`），不再用 232 的 3.6G tmpfs `/tmp` —— 此前 99 个累积的 `playwright_chromiumdev_profile-*` 把内存盘占满，是 `net::ERR_INSUFFICIENT_RESOURCES` 与 teardown `-122 EDQUOT` 的来源。本轮 `/tmp` 全程只占 12K。；**同日在提交后状态上复跑确认（`22fcb82` 之后的树，五个提交叠加）：157 tests / 144 passed / 0 failed / 13 skipped / 0 did not run（24.2 分钟，`E2E_EXIT=0`）**，`ERR_INSUFFICIENT_RESOURCES` 出现 0 次、`/tmp` 峰值 11M。两次结果逐项一致，说明五个提交没有引入 e2e 回归；这条也把「全量绿」从一次偶然变成了可在提交状态下复现的基线。；**2026-12-13 票 01/02/03 之后的全量 E2E（`/home/wangke/xoa-e2e`，树 `d398eda`，6.7 分钟）：157 tests / 144 passed / 0 failed / 13 skipped**。首轮为 143 passed / 1 failed（6.9 分钟），失败项 `inventory-actual-funds.spec.ts:75` 分两段暴露：① 用例仍按旧契约定位「付款DAY-BROWSER」「日常费用付款」「选择付款账户」，票 03 已把它们改成「登记付款…」「日常费用付款明细」与默认收起的表单，属用例跟随；② 改完用例后撞出真缺陷——`DailyExpensePayment` 里「确认资金收付」先于明细弹窗渲染，两个 overlay 同级，明细弹窗盖住收付弹窗，`确认收付` 按钮被 `<input type="date">` 拦截点击。修法是明细在前、收付在后，并在打开收付前收起表单（`d398eda`）。两条修复后全量复跑零失败，`TMPDIR=$HOME/tmp-e2e`，`/tmp` 全程 72M/3.7G。
- ~~生产缺 `printer-D9NIOcTa.js` 致进销存管理与工资管理整页「加载失败」~~ **已完成**（2026-12-12 11:54 补入该 chunk，320 字节、`a8ebfc35…`，与本地构建逐字一致；服务未重启，三层验证通过）。两个面板 chunk 都静态 import 这个 320 字节文件里的 `Printer` 图标，404 后整个懒加载模块无法求值，落到 `DeferredModule` 的错误边界。根因是 2026-12-11 19:30 一次绕过 `scripts/deploy-production.ps1` 的手工 scp 只传了 7 个文件（属主 `501:root` 留痕），**不是代码或构建问题**——生产 `server/` 70 个 `.mjs` 里 68 个与本地 HEAD 逐字节一致，另 2 个的差异只来自本地未提交改动。真实用户（华为手机浏览器）从 06:05 起踩了 17 次 404，见 [archive/acceptance/printer-chunk-missing-2026-12-12.md](archive/acceptance/printer-chunk-missing-2026-12-12.md)。教训：生产发布只走脚本，`scp -r dist` 整目录上传不会漏单个文件。
- 领域行为问题不属本轮结构治理，明确不在范围内：权限逐模块读取过滤、客户删除命令语义、预计/实际收款日期命名、欠款/可退口径、供应商退货来源、单据关联唯一性（清单见 [domain-model-analysis.md](domain-model-analysis.md) 第 3 节）。
- **排错能力（遥测）未开始实施**：规格已定稿但一行代码未写。方案见 [observability-spec.md](observability-spec.md)（为什么值得做 + 接口契约 + 落地清单），测试决策与外部行为验收线见实施版 [.scratch/runtime-diagnostics/spec.md](../.scratch/runtime-diagnostics/spec.md)。共 7 个批次：批次 0（体验止血，3–4 天，可独立先行）与批次 A–F（后端止血 → 结构化日志 → 前端采集 → 端点存储 → 诊断面板 → sourcemap）；P2 未排期。**当前 `src/` 无任何全局错误捕获，`server/` 无 `process.on('uncaughtException'|'unhandledRejection')`**——出问题时仍然没有现场。

## 文档入口

文档地图见 [README.md](README.md)；历史计划与单日记录见 [archive/README.md](archive/README.md)；模块边界见 [module-boundaries.md](module-boundaries.md)。
