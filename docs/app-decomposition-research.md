# App.tsx 拆分可行性调查

> 只读调查，未修改 `src/`、未运行 `vitest` / `tsc` / build / dev server / Playwright。所有行号取自 2026-11-29 工作区快照；行号表由 `node` + `node_modules/typescript`（5.9.3）AST 脚本生成，可重跑。
>
> 调查对象：`src/App.tsx`（9449 行 / 391.2 KB），前端唯一主容器组件。

## 0. 一页结论

- **推荐方案 C（状态容器 + 领域 hooks）**，但第一刀刻意不搬任何 `useState`：先把 5 个“零闭包”块外提（3 个 service 模块 + 2 个内联组件），App.tsx 从 9449 行降到约 8978 行（-470 行），行为不变、可单次提交回滚。
- **状态量被任务简报低估**：实测 `AppContent` 内 **202 个 `useState`**（不是 42+）、**117 个顶层函数**（不是 78）、**56 个 `useEffect` + 1 个 `useLayoutEffect`**、0 个 `useCallback`、20 个 `useMemo`。简报的 42+/78 应是“业务集合 + 具名 handler”口径，报告两套口径都保留（见 §1.1）。
- **拆分的真正约束不是代码量，而是闭包**：100 个 state 从未被任何顶层函数读取（只在 JSX 使用），147 个只被 ≤1 个函数读取；但 `session` 被 8 个函数 + 11 个 effect 读取，`getDataSnapshot` / `applyServerData` 各读 21 个集合，`savePayment` 读 11 个、`saveCost` 读 10 个。任何“按领域搬 state”的方案都必须先定义一份状态注册表（registry），否则持久化与同步会漏项。
- **A（features 目录）与 B（pages 目录）都不适合作为第一步**：A 会与现有 `src/components` / `src/hooks` 形成第三套目录，且第一个领域就会产生 state 双源；B 的 clients 页一段就有 682 行、29 个值 / 45 个 setter，必须新引入 context，并牵动 4 处 React 外副作用与 39 个 E2E。具体可核对理由见 §3 / §4 / §6.3。

## 1. 实测基线

### 1.1 规模与计数

| 指标 | 任务简报 | 本次实测 | 口径说明 |
|---|---:|---:|---|
| `src/App.tsx` 总行数 | 9449 | 9449 | 一致 |
| `AppContent` 内 `useState` | 42+ | **202** | 实测含全部表单草稿、分页、筛选、折叠、弹窗开关；业务集合本身约 21 个 |
| `AppContent` 顶层函数（含 const 箭头函数） | 78 | **117** | 实测含 render* / open* / close* / remove* / toggle* 等全部 UI handler |
| `useEffect` | 56 | **56** | 另有 1 个 `useLayoutEffect`（2413-2417），合计 57 个 effect 调用 |
| `useCallback` | 0 | 0 | 所有 handler 每次渲染重建，不能直接当 props 传给 memo 子组件 |
| `useMemo` | — | 20 | 1710、1711、1712、1721、1742、1769、1777、1784、1792、1799、1806、1822、1831、1838、1906、1929、1968、1997、2031、2997 |
| 内联组件 | 2 | 2 | `AttachmentPanel` 914-1023、`RegionManagerModal` 1025-1157 |
| 懒加载面板 | 4 | 4 | 95-98：FundsAccounts / InvoiceLedger / PayrollPanel / InventoryPanel |
| JSX 体量 | — | **3353 行** | `return (` 在 6096，JSX 到 9448；占全文 35.5% |

结论：**函数数量不是瓶颈，state 与 effect 的闭包耦合才是**。202 个 state 里，真正跨模块共享的是 21 个服务端集合同步项 + `session` + `active` / `financialView` / `selectedId` / `recordTab` 这组导航键；其余是表单草稿、分页、筛选、弹窗开关，理论上可以按领域收进 hook。

### 1.2 JSX 分区（6096-9448，3353 行）

| 区间 | 行数 | 内容 | 该段读取的 state 值 / setter 数 |
|---|---:|---|---:|
| 6096-6242 | 147 | 页面壳 + `<AppSidebar>` + 顶栏 | 15 / 11 |
| 6243-6322 | 80 | 总览 dashboard | 10 / 11 |
| 6323-6325 | 3 | `<ExpensesPage>` 壳 | — |
| 6326 | 1 | `<PayrollPanel>`（懒加载） | — |
| 6327-6383 | 57 | `<CompanyInfoPanel>`（公司信息页） | 10 / 5 |
| 6384-6459 | 76 | 日常支出页 | 14 / 7 |
| 6460-6620 | 161 | 财务页（供应商/发票/回款/利润等 tab） | 26 / 27 |
| 6621-7302 | 682 | 客户页（`<ClientManagementPage>` 6622、`<FeeDetailPage>` 6808、区域管理弹窗 7277-7300） | **29 / 45** |
| 7303-7686 | 384 | 用户/权限页（`<PermissionManagementPage>` 7304） | 12 / 13 |
| 7687-7871 | 185 | 客户弹窗 | 5 / 2 |
| 7872-7946 | 75 | 分组弹窗 | — |
| 7947-8010 | 64 | 费用类型弹窗 | — |
| 8011-8076 | 66 | 员工弹窗 | — |
| 8077-8194 | 118 | 供应商弹窗 | — |
| 8195-8261 | 67 | 成本类型弹窗 | — |
| 8262-8595 | 334 | 费用记录弹窗（含附件面板 8428） | 16 / 5 |
| 8596-8728 | 133 | 日常支出弹窗（含附件面板 8701） | — |
| 8729-8907 | 179 | 回款弹窗（含附件面板 8850） | 20 / 5 |
| 8908-9078 | 171 | 成本弹窗（含附件面板 9042） | 13 / 3 |
| 9079-9146 | 68 | 客户资料弹窗（含附件面板 9113） | — |
| 9147-9267 | 121 | 权限组弹窗 | 7 / 5 |
| 9268-9305 | 38 | 确认弹窗 | — |
| 9306-9400 | 95 | 用户弹窗 | 4 / 3 |
| 9401-9445 | 45 | 改密弹窗 | — |

页面自治度很低：即便最大的客户页，也要 45 个 setter；财务页 27 个。这是 B 方案（按页面拆）绕不过去的量化依据。

### 1.3 现有 hooks 不是状态容器

`src/hooks/` 17 个文件（16 个 `.ts` + `useNavigationHistory.tsx`）扮演的是“派生选择器 + 操作对象”，state 始终留在 `AppContent`：

| hook | 调用行 | 角色 |
|---|---:|---|
| `useNavigationHistory` | 1164 | 页面历史提交/回退，`useLayoutEffect` 2413 每渲染提交 `currentRoute` |
| `usePermissionModule(session, permissionGroups, reimburserManagerScope)` | 1623 | 返回 50+ 个 `can*` 布尔 |
| `useClientModule` / `useRecordIndexes` | 1706 / 1708 | 派生列表与索引 |
| `useFeeModule` / `useCostModule` / `useCustomerInfoModule` / `usePaymentModule` / `useDailyExpenseModule` | 1713 / 1716 / 1740 / 1741 / 1986 | 过滤、分页、汇总 |
| `useClientOperations` / `useFeeOperations` / `usePaymentOperations` / `useCostOperations` / `useDailyExpenseOperations` | 2190 / 2198 / 2199 / 2200 / 2201 | 操作对象 |
| `useServerSync` | 2307-2327 | 服务端拉取/写队列/恢复 |

`useFeeOperations` 的签名（`src/hooks/useFeeOperations.ts:4-9`）是 `useFeeOperations({ setRecords, setPayments, setCosts, actor })`，全部通过 setter 写状态。**这正是 C 方案可以复用的既有缝**：hook 拿 setter、不拿 state。

### 1.4 测试与文档现状

- `tests/unit` 160 个 spec / 869 项；**没有任何 spec 导入 `src/App.tsx`**。涉及 App 的间接测试只有：`financeApprovalRequest.spec.ts` 导入 `src/components/FinanceApprovals`，`financeApprovalNavigation.spec.tsx` 与 `overviewNavigation.spec.tsx` 导入 `src/components/AppSidebar`，`permissionHierarchySelection.spec.ts` 导入 `src/types/financeApproval`。
- 下列模块级函数**没有单测**：`normalizeAttachments`、`formatFileSize`、`makeDocId`、`makeDailyExpenseDocId`、`sortTextValues`、`monthsBetween`、`migrateClientLocation`、`migratePermissionGroup`、`uploadAttachment`、`readNavigationState`。
- `tests/e2e` 39 个 spec；与本次改动面最相关的是 `business`、`customer-payment-editor`、`cost-payments`、`daily-expense-toolbar`、`forms-mobile`、`navigation`（附件面板与五个表单都在这些流程里出现，是否覆盖上传失败/删除附件未逐条确认）。
- `docs/` 实际 54 个文件，kebab-case 为主；`docs/app-decomposition-research.md` 写前不存在（`read` 返回 not found），本文件为新建。
- 仓库约束：无 ESLint、无 CI、无 tsconfig path alias；PowerShell 下用 `node node_modules/typescript/bin/tsc`，不能用 `npx`。

## 2. 行号映射表

### 2.1 模块级区块（1-1161）

| 区间 | 内容 | 备注 |
|---|---|---|
| 1-95 | imports | `./constants` 提供 App/View/RecordTab/RegionLevel/PermissionKey/Attachment 等类型与常量 |
| 95-98 | `lazy()` 四个面板 | FundsAccounts / InvoiceLedger / PayrollPanel / InventoryPanel |
| 100-104 | `companyInfoExternalUrl` | 纯 |
| 106-158 | `normalizeAttachments` / `normalizeAttachmentUrl` | 旧附件格式兼容（字符串/数组/对象），无单测 |
| 160-209 | `seedClients` | 种子数据 |
| 210-217 | `seedGroups` / `seedSubgroups` | 种子数据 |
| 218-237 | 默认省市区 / `defaultRegionCatalog` | 种子数据 |
| 238-249 | `REGION_CATALOG_STORAGE_KEY` / `readRegionCatalog` | 读 localStorage |
| 250-276 | `migrateClientLocation` | 旧地区字段迁移 |
| 277-320 | `seedRecords` | 种子数据 |
| 321-344 | `seedFeeTypes` / `seedCostTypes` / `seedSuppliers` / `seedEmployees` / `seedDailyExpenseTypes` / `seedReimbursers` / `seedEmailSchedule` / 周期选项 | 种子数据 |
| 345-376 | `seedUsers` | 种子数据 |
| 377-441 | `allPermissions` | 权限键清单（含资金/工资/进销存展开） |
| 442-511 | 各权限集合数组 | 客户/费用/回款/成本/资料/公司台账/日常支出等 |
| 512-547 | `seedPermissionGroups` | 种子数据 |
| 548-629 | `migratePermissionGroup` | 权限升级：`upgradeInventoryPermissions` 549 + 退货/地区/父子/公司台账权限补齐 |
| 630-634 | `STORAGE_KEY` / `SESSION_STORAGE_KEY` / `SESSION_ACTIVITY_STORAGE_KEY` / `SESSION_IDLE_TIMEOUT_MS` / `NAVIGATION_STORAGE_KEY` | 持久化契约 |
| 635-648 | `readStored` | 单键 `StoredData` 读取 |
| 649-663 | `normalizeSupplierDetails` | 供应商详情兼容 |
| 664-666 | `readSession` | 恒 `return null`（会话改由服务端 cookie 承载） |
| 668-731 | `readNavigationState` | 只接受 8 个 active 值，其余回落 dashboard |
| 732-737 | `localDateKey` | 纯 |
| 739-751 | `makeDocId` | 日期前缀 + 4 位序号 |
| 753-765 | `makeDailyExpenseDocId` | 从 4999 起、最低 5000 |
| 767-773 | `toLocalDateTimeInputValue` | 纯 |
| 775-785 | `normalizeLoginIdentifier` / `isPasswordValid` | 纯 |
| 786-791 | `money` | 纯 |
| 792-798 | 附件大小常量 / `attachmentAccept` / `formatFileSize` | 纯 |
| 799-805 | `isSupportedAttachment` | 纯 |
| 806-812 | `readFileAsDataUrl` | FileReader |
| 813-816 | `dispatchAuthExpired` | 派发 `window` 事件 `xinke-auth-expired` |
| 817-821 | `apiFetch` | fetch 包装，401 派发事件 |
| 822-867 | `uploadAttachment` | XHR `POST /api/uploads`，JSON dataUrl，5/99/100 进度，401 派发事件 |
| 868-887 | `formatClientCreatedAt` | 纯 |
| 888-903 | `customerNameLength` / `sortClientsByNameLength` / `compareTextLength` / `sortTextValues` | 纯 |
| 904-912 | `monthsBetween` | 纯 |
| 914-1023 | `AttachmentPanel` | 内联组件 |
| 1025-1157 | `RegionManagerModal` | 内联组件 |
| 1159-1161 | `App` | `<NavigationHistoryProvider><AppContent /></NavigationHistoryProvider>` |

### 2.2 useState 全表（202 个）

列说明：**领域**是按状态语义的主归属；**共用**列出跨领域读取者（只列可核对的跨域场景，同域内共用从略）。

| 行号 | 变量 | 领域 | 共用 / 备注 |
|---:|---|---|---|
| 1166 | `session` | 会话与导航 | 权限、审计、所有写库与上送（8 函数 + 11 effect） |
| 1167 | `login` | 会话与导航 | 本域独占 |
| 1168 | `loginPasswordVisible` | 会话与导航 | 本域独占 |
| 1169 | `loginError` | 会话与导航 | 本域独占 |
| 1170 | `authChecking` | 会话与导航 | 本域独占 |
| 1171 | `clients` | 客户与目录 | 客户目录、最近客户、利润分析、资金业务、保存客户 |
| 1174 | `regionCatalog` | 客户与目录 | 本域独占 |
| 1176 | `clientGroups` | 客户与目录 | 本域独占 |
| 1179 | `clientSubgroups` | 客户与目录 | 本域独占 |
| 1182 | `records` | 费用 | 费用、回款、成本、利润分析、同步快照 |
| 1188 | `payments` | 回款 | 回款、利润分析、资金账户、同步快照 |
| 1194 | `costs` | 成本 | 成本、利润分析、资金账户、同步快照 |
| 1201 | `dailyExpenses` | 日常支出 | 日常支出、公司台账、资金账户、同步快照 |
| 1207 | `companyInfoEntries` | 公司信息 | 公司信息页、快照、持久化 |
| 1209 | `revealedCompanyInfoPasswords` | 公司信息 | 本域独占 |
| 1210 | `companyInfoSearch` | 公司信息 | 本域独占 |
| 1211 | `companyInfoModalOpen` | 公司信息 | 公司信息弹窗 |
| 1212 | `editingCompanyInfoId` | 公司信息 | 公司信息弹窗 |
| 1213 | `companyInfoForm` | 公司信息 | 公司信息弹窗 |
| 1214 | `companyInfoPasswordConfirm` | 公司信息 | 本域独占 |
| 1215 | `customerInfos` | 客户资料 | 客户资料页、快照、持久化 |
| 1218 | `permissionGroups` | 权限组与用户 | 权限页、权限升级、快照、持久化 |
| 1224 | `feeTypes` | 主数据 | 费用表单、费用类型管理 |
| 1227 | `employees` | 主数据 | 费用表单、业务经理、工资 |
| 1230 | `costTypes` | 主数据 | 成本表单、成本类型管理 |
| 1233 | `dailyExpenseTypes` | 主数据 | 日常支出、公司台账、日常表单 |
| 1236 | `reimbursers` | 主数据 | 日常支出、公司台账、日常表单 |
| 1239 | `suppliers` | 主数据 | 成本、发票、快照、持久化 |
| 1243 | `supplierDetails` | 主数据 | 成本、发票、快照、持久化 |
| 1246 | `emailSchedule` | 主数据 | 邮件提醒、快照、持久化 |
| 1249 | `emailRecipientsInput` | 主数据 | 本域独占 |
| 1252 | `emailServiceStatus` | 主数据 | 本域独占 |
| 1254 | `auditLogs` | 主数据 | 审计页、快照、持久化 |
| 1257 | `users` | 权限组与用户 | 权限页、审计、快照、持久化 |
| 1261 | `credentialRevision` | 同步与资金 | 同步上送、密码变更 |
| 1275 | `receiptRecoveryPending` | 同步与资金 | 回款、成本付款、资金账户 |
| 1276 | `receiptAccounts` | 同步与资金 | 回款、成本付款、资金账户 |
| 1277 | `costAccountId` | 同步与资金 | 本域独占 |
| 1279 | `receiptAccountError` | 同步与资金 | 回款、成本付款、资金账户 |
| 1280 | `receiptAccountRevision` | 同步与资金 | 回款、成本付款、资金账户 |
| 1281 | `receiptSplits` | 同步与资金 | 回款、成本付款、资金账户 |
| 1285 | `active` | 会话与导航 | 导航持久化、权限门禁、标题 DOM、history 提交 |
| 1288 | `dashboardSettlementJump` | 会话与导航 | 本域独占 |
| 1289 | `dashboardUnknownCostFilter` | 纯 UI 开关 | 本域独占 |
| 1290 | `financialView` | 会话与导航 | 财务页渲染、权限修正、导航持久化 |
| 1294 | `clientsExpanded` | 客户与目录 | 本域独占 |
| 1295 | `expandedGroups` | 客户与目录 | 本域独占 |
| 1296 | `expandedSubgroups` | 客户与目录 | 本域独占 |
| 1297 | `directoryCollapsedGroups` | 客户与目录 | 本域独占 |
| 1300 | `directoryCollapsedSubgroups` | 客户与目录 | 本域独占 |
| 1306 | `expandedRegionLevels` | 客户与目录 | 本域独占 |
| 1310 | `selectedId` | 会话与导航 | 客户详情、最近客户、导航持久化 |
| 1311 | `profitDetailScope` | 会话与导航 | 客户详情跳转、导航持久化 |
| 1317 | `search` | 客户与目录 | 本域独占 |
| 1318 | `feeRecordSearch` | 费用 | 本域独占 |
| 1319 | `regionFilters` | 客户与目录 | 本域独占 |
| 1325 | `clientModal` | 客户与目录 | 本域独占 |
| 1326 | `regionManager` | 客户与目录 | 本域独占 |
| 1331 | `regionName` | 客户与目录 | 本域独占 |
| 1332 | `editingRegionName` | 客户与目录 | 本域独占 |
| 1335 | `groupModalOpen` | 客户与目录 | 本域独占 |
| 1336 | `feeTypeModalOpen` | 主数据 | 本域独占 |
| 1337 | `employeeModalOpen` | 主数据 | 本域独占 |
| 1338 | `costTypeModalOpen` | 主数据 | 本域独占 |
| 1339 | `supplierModalOpen` | 主数据 | 本域独占 |
| 1340 | `supplierManagerSearch` | 主数据 | 本域独占 |
| 1341 | `supplierManagerPage` | 主数据 | 本域独占 |
| 1342 | `supplierManagerPageSize` | 主数据 | 本域独占 |
| 1343 | `recordModal` | 费用 | 费用弹窗保存 |
| 1346 | `paymentModal` | 回款 | 回款弹窗保存 |
| 1356 | `editingPaymentId` | 回款 | 回款弹窗保存 |
| 1357 | `recordTab` | 会话与导航 | 客户详情、回款恢复、导航持久化 |
| 1360 | `customerInfoModal` | 客户资料 | 客户资料弹窗 |
| 1361 | `editingCustomerInfoId` | 客户资料 | 客户资料弹窗 |
| 1364 | `userModal` | 权限组与用户 | 本域独占 |
| 1365 | `passwordModal` | 会话与导航 | 本域独占 |
| 1366 | `mustChangeOnFirstLogin` | 会话与导航 | 本域独占 |
| 1367 | `accountMenuOpen` | 会话与导航 | 本域独占 |
| 1368 | `accountMenuPinned` | 会话与导航 | 本域独占 |
| 1369 | `mobileNavOpen` | 会话与导航 | 本域独占 |
| 1370 | `newPassword` | 会话与导航 | 本域独占 |
| 1371 | `confirmPassword` | 会话与导航 | 本域独占 |
| 1372 | `permissionGroupModal` | 权限组与用户 | 本域独占 |
| 1373 | `permissionRolesCollapsed` | 权限组与用户 | 本域独占 |
| 1375 | `permissionAddRoleCollapsed` | 权限组与用户 | 本域独占 |
| 1377 | `permissionChecksCollapsed` | 权限组与用户 | 本域独占 |
| 1379 | `permissionSaveConfirmOpen` | 权限组与用户 | 本域独占 |
| 1381 | `usersSectionCollapsed` | 权限组与用户 | 本域独占 |
| 1382 | `emailScheduleCollapsed` | 主数据 | 本域独占 |
| 1383 | `auditLogCollapsed` | 纯 UI 开关 | 本域独占 |
| 1384 | `auditPageSize` | 纯 UI 开关 | 本域独占 |
| 1385 | `auditPage` | 纯 UI 开关 | 本域独占 |
| 1386 | `auditSearch` | 纯 UI 开关 | 本域独占 |
| 1387 | `recentClientsCollapsed` | 客户与目录 | 本域独占 |
| 1388 | `clientDirectoryCollapsed` | 客户与目录 | 本域独占 |
| 1389 | `remindersCollapsed` | 纯 UI 开关 | 本域独占 |
| 1390 | `profitAnalysisCollapsed` | 纯 UI 开关 | 本域独占 |
| 1391 | `profitSearch` | 纯 UI 开关 | 本域独占 |
| 1392 | `profitArrearsOnly` | 纯 UI 开关 | 本域独占 |
| 1393 | `profitZeroCostOnly` | 纯 UI 开关 | 本域独占 |
| 1394 | `profitFilters` | 纯 UI 开关 | 本域独占 |
| 1401 | `profitAnalysisPageSize` | 纯 UI 开关 | 本域独占 |
| 1402 | `profitAnalysisPage` | 纯 UI 开关 | 本域独占 |
| 1403 | `recentClientsPageSize` | 客户与目录 | 本域独占 |
| 1404 | `recentClientsPage` | 客户与目录 | 本域独占 |
| 1405 | `remindersPageSize` | 纯 UI 开关 | 本域独占 |
| 1406 | `remindersPage` | 纯 UI 开关 | 本域独占 |
| 1407 | `clientPageSize` | 客户与目录 | 本域独占 |
| 1408 | `clientPage` | 客户与目录 | 本域独占 |
| 1409 | `detailFeePageSize` | 费用 | 本域独占 |
| 1410 | `detailFeePage` | 费用 | 本域独占 |
| 1411 | `detailPaymentPageSize` | 回款 | 本域独占 |
| 1412 | `detailPaymentPage` | 回款 | 本域独占 |
| 1413 | `detailCostPageSize` | 成本 | 本域独占 |
| 1414 | `detailCostPage` | 成本 | 本域独占 |
| 1415 | `detailInfoPageSize` | 客户资料 | 本域独占 |
| 1416 | `detailInfoPage` | 客户资料 | 本域独占 |
| 1417 | `arrearsCollapsed` | 纯 UI 开关 | 本域独占 |
| 1418 | `formClient` | 客户与目录 | 本域独占 |
| 1432 | `groupName` | 客户与目录 | 本域独占 |
| 1433 | `editingGroupId` | 客户与目录 | 本域独占 |
| 1434 | `subgroupName` | 客户与目录 | 本域独占 |
| 1435 | `subgroupParentId` | 客户与目录 | 本域独占 |
| 1436 | `editingSubgroupId` | 客户与目录 | 本域独占 |
| 1439 | `feeTypeName` | 主数据 | 本域独占 |
| 1440 | `editingFeeType` | 主数据 | 本域独占 |
| 1441 | `employeeName` | 主数据 | 本域独占 |
| 1442 | `editingEmployee` | 主数据 | 本域独占 |
| 1443 | `costTypeName` | 主数据 | 本域独占 |
| 1444 | `editingCostType` | 主数据 | 本域独占 |
| 1445 | `supplierName` | 主数据 | 本域独占 |
| 1446 | `supplierContact` | 主数据 | 本域独占 |
| 1447 | `supplierPhone` | 主数据 | 本域独占 |
| 1448 | `editingSupplier` | 主数据 | 本域独占 |
| 1449 | `formRecord` | 费用 | 费用弹窗保存 |
| 1463 | `pendingAttachments` | 费用 | 五个表单（费用/回款/成本/日常支出/客户资料）共用附件状态机 |
| 1466 | `savedAttachments` | 费用 | 五个表单（费用/回款/成本/日常支出/客户资料）共用附件状态机 |
| 1467 | `attachmentsToDelete` | 费用 | 五个表单（费用/回款/成本/日常支出/客户资料）共用附件状态机 |
| 1470 | `recordSaving` | 费用 | 费用弹窗保存 |
| 1471 | `formPayment` | 回款 | 回款弹窗保存 |
| 1479 | `pendingPaymentAttachments` | 回款 | 回款表单 |
| 1482 | `savedPaymentAttachments` | 回款 | 回款表单 |
| 1485 | `paymentAttachmentsToDelete` | 回款 | 回款表单 |
| 1488 | `paymentSaving` | 回款 | 回款弹窗保存 |
| 1489 | `paymentError` | 回款 | 回款弹窗保存 |
| 1490 | `costModal` | 成本 | 成本弹窗保存 |
| 1491 | `directCostPaymentId` | 成本 | 本域独占 |
| 1494 | `businessInvoiceSource` | 纯 UI 开关 | 本域独占 |
| 1495 | `paymentInvoiceSources` | 回款 | 本域独占 |
| 1496 | `invoiceSuppliers` | 纯 UI 开关 | 本域独占 |
| 1510 | `formCost` | 成本 | 成本弹窗保存 |
| 1522 | `pendingCostAttachments` | 成本 | 成本表单 |
| 1525 | `savedCostAttachments` | 成本 | 成本表单 |
| 1528 | `costAttachmentsToDelete` | 成本 | 成本表单 |
| 1531 | `costSaving` | 成本 | 成本弹窗保存 |
| 1532 | `dailyExpenseModal` | 日常支出 | 日常支出弹窗保存 |
| 1535 | `formDailyExpense` | 日常支出 | 日常支出弹窗保存 |
| 1546 | `pendingDailyExpenseAttachments` | 日常支出 | 日常支出表单 |
| 1548 | `savedDailyExpenseAttachments` | 日常支出 | 日常支出表单 |
| 1550 | `dailyExpenseAttachmentsToDelete` | 日常支出 | 日常支出表单 |
| 1552 | `dailyExpenseSaving` | 日常支出 | 日常支出弹窗保存 |
| 1553 | `dailyExpensePayment` | 日常支出 | 本域独占 |
| 1554 | `dailyExpenseTypeName` | 主数据 | 本域独占 |
| 1555 | `editingDailyExpenseType` | 主数据 | 本域独占 |
| 1558 | `dailyExpenseTypeManagerOpen` | 主数据 | 本域独占 |
| 1560 | `reimburserName` | 日常支出 | 本域独占 |
| 1561 | `editingReimburser` | 日常支出 | 本域独占 |
| 1564 | `reimburserManagerOpen` | 日常支出 | 本域独占 |
| 1565 | `reimburserManagerScope` | 日常支出 | 本域独占 |
| 1568 | `companyExpenseFilters` | 纯 UI 开关 | 本域独占 |
| 1574 | `dashboardDateRange` | 纯 UI 开关 | 本域独占 |
| 1577 | `dashboardFilterOpen` | 纯 UI 开关 | 本域独占 |
| 1578 | `companyExpenseSearch` | 纯 UI 开关 | 本域独占 |
| 1579 | `companyExpenseDateDescending` | 纯 UI 开关 | 本域独占 |
| 1581 | `companyExpenseCollapsed` | 纯 UI 开关 | 本域独占 |
| 1582 | `companyExpensesExpanded` | 纯 UI 开关 | 本域独占 |
| 1583 | `companyExpensePageSize` | 纯 UI 开关 | 本域独占 |
| 1584 | `companyExpensePage` | 纯 UI 开关 | 本域独占 |
| 1585 | `dailyExpensePageSize` | 日常支出 | 本域独占 |
| 1586 | `dailyExpensePage` | 日常支出 | 本域独占 |
| 1587 | `companyInfoPageSize` | 公司信息 | 本域独占 |
| 1588 | `companyInfoPage` | 公司信息 | 本域独占 |
| 1589 | `dailyExpenseSearch` | 日常支出 | 本域独占 |
| 1590 | `dailyExpenseFilters` | 日常支出 | 本域独占 |
| 1591 | `dailyExpenseFilterOpen` | 日常支出 | 本域独占 |
| 1592 | `dailyExpenseDateDescending` | 日常支出 | 本域独占 |
| 1594 | `costRecordSelection` | 成本 | 本域独占 |
| 1595 | `pendingCostRecordSelection` | 成本 | 本域独占 |
| 1596 | `pendingCostId` | 成本 | 本域独占 |
| 1597 | `formCustomerInfo` | 客户资料 | 客户资料弹窗 |
| 1602 | `infoAttachments` | 客户资料 | 客户资料表单 |
| 1603 | `infoPendingAttachments` | 客户资料 | 客户资料表单 |
| 1606 | `formUser` | 权限组与用户 | 本域独占 |
| 1614 | `permissionGroupName` | 权限组与用户 | 本域独占 |
| 1615 | `editingPermissionGroupId` | 权限组与用户 | 本域独占 |
| 1618 | `permissionGroupPermissions` | 权限组与用户 | 本域独占 |
| 1621 | `toast` | 会话与导航 | 所有操作提示 |
| 1625 | `inventorySourceAsList` | 会话与导航 | 进销存跳转、导航持久化 |
| 1626 | `inventorySourceId` | 会话与导航 | 进销存跳转、导航持久化 |
| 1631 | `fundsSourceFocus` | 会话与导航 | 本域独占 |
| 1632 | `inventoryView` | 会话与导航 | 进销存跳转、导航持久化 |
| 1633 | `inventoryExpanded` | 会话与导航 | 进销存跳转、导航持久化 |

### 2.3 顶层函数全表（117 个）

列说明：**读 state** 为函数体直接引用的 state 值（不含 setter）；**写 setter** 为直接引用的 setter 数（含 `setXxx`）；**判定**按以下规则，个别函数人工覆盖：

- `P` 无状态读取，只写 setter / 仅用 props → 可外提为纯动作或独立 hook；
- `H` 有状态读取、≤7 个，且领域单一 → 可收进 `use<Domain>State`；
- `K` 保留在 App：同步契约（`getDataSnapshot` / `applyServerData`）或闭包 ≥8 个 state；
- `C` 渲染函数 → 先拆成组件，再随页面下移；
- `S` 分阶段：表单保存类，先拆草稿/附件，再迁保存逻辑。

| 起止行 | 函数 | 领域 | 读 state 值 | setter 数 | 判定 |
|---:|---|---|---|---:|---|
| 1627-1630 | `setInventorySourceId` | 导航与权限派生 | — | 2 | P 纯动作（仅 setter） |
| 1677-1682 | `canManageRegionLevel` | 导航与权限派生 | — | 0 | P 纯动作 |
| 1762-1766 | `costAmountForRecord` | 索引与派生金额 | — | 0 | P 纯动作 |
| 1767-1767 | `paidFor` | 索引与派生金额 | — | 0 | P 纯动作 |
| 1768-1768 | `refundedFor` | 索引与派生金额 | — | 0 | P 纯动作 |
| 1987-1995 | `exportDailyExpenses` | 汇总、筛选、导出 | — | 0 | P 纯动作 |
| 2100-2107 | `notify` | 全局提示 | — | 1 | P 纯动作（建议 useToast） |
| 2108-2113 | `openCompanyInfoCreate` | 公司信息 | — | 4 | P 纯动作（仅 setter） |
| 2114-2119 | `openCompanyInfoEdit` | 公司信息 | — | 4 | P 纯动作（仅 setter） |
| 2120-2124 | `removeCompanyInfo` | 公司信息 | companyInfoEntries | 1 | H 候选用 hook |
| 2125-2141 | `saveCompanyInfo` | 公司信息 | companyInfoForm、companyInfoPasswordConfirm、editingCompanyInfoId、companyInfoEntries | 5 | H 候选用 hook |
| 2142-2143 | `updateDashboardStart` | 总览/筛选 | — | 1 | P 纯动作（仅 setter） |
| 2144-2145 | `updateDashboardEnd` | 总览/筛选 | — | 1 | P 纯动作（仅 setter） |
| 2146-2147 | `updateCompanyInfoField` | 公司信息 | — | 1 | P 纯动作（仅 setter） |
| 2148-2152 | `closeCompanyInfoModal` | 公司信息 | — | 3 | P 纯动作（仅 setter） |
| 2153-2156 | `openDailyExpenseTypeManager` | 日常支出入口/审计 | — | 1 | P 纯动作（仅 setter） |
| 2157-2161 | `openDailyExpenseReimburserManager` | 日常支出入口/审计 | — | 2 | P 纯动作（仅 setter） |
| 2162-2163 | `toggleDailyExpenseDateSort` | 日常支出入口/审计 | — | 1 | P 纯动作（仅 setter） |
| 2164-2186 | `recordAudit` | 日常支出入口/审计 | session | 1 | H 候选用 hook |
| 2202-2225 | `getDataSnapshot` | 同步快照 | clients、clientGroups、clientSubgroups、records、payments…（21） | 0 | K 保留（同步契约） |
| 2226-2306 | `applyServerData` | 同步快照 | clients、clientGroups、clientSubgroups、records、payments…（21） | 22 | K 保留（同步契约） |
| 2418-2425 | `parseRecipients` | 账户、邮件、会话 | — | 0 | P 纯动作 |
| 2426-2464 | `openReminderDraft` | 账户、邮件、会话 | emailRecipientsInput | 1 | H 候选用 hook |
| 2465-2479 | `saveEmailSchedule` | 账户、邮件、会话 | emailRecipientsInput、emailSchedule | 2 | H 候选用 hook |
| 2480-2487 | `setPermissionEnabled` | 权限组与用户 | — | 1 | P 纯动作（仅 setter） |
| 2488-2491 | `closeAccountMenu` | 账户、邮件、会话 | — | 2 | P 纯动作（仅 setter） |
| 2492-2494 | `handleAccountMenuEnter` | 账户、邮件、会话 | accountMenuPinned | 1 | H 候选用 hook |
| 2495-2497 | `handleAccountMenuLeave` | 账户、邮件、会话 | accountMenuPinned | 1 | H 候选用 hook |
| 2498-2505 | `toggleAccountMenu` | 账户、邮件、会话 | accountMenuPinned | 2 | H 候选用 hook |
| 2506-2511 | `logout` | 会话与导航 | — | 1 | P 纯动作（仅 setter） |
| 3155-3194 | `openClient` | 客户目录/分组/区域 | clientGroups | 2 | H 候选用 hook |
| 3195-3211 | `addGroup` | 客户目录/分组/区域 | groupName、clientGroups | 2 | H 候选用 hook |
| 3212-3235 | `saveGroupEdit` | 客户目录/分组/区域 | groupName、editingGroupId、clientGroups | 3 | H 候选用 hook |
| 3236-3244 | `openGroupManager` | 客户目录/分组/区域 | — | 3 | P 纯动作（仅 setter） |
| 3245-3267 | `removeGroup` | 客户目录/分组/区域 | clients、clientSubgroups、clientGroups、editingGroupId | 3 | H 候选用 hook |
| 3268-3272 | `openSubgroupEditor` | 客户目录/分组/区域 | — | 3 | P 纯动作（仅 setter） |
| 3273-3316 | `saveSubgroup` | 客户目录/分组/区域 | subgroupParentId、subgroupName、clientSubgroups、editingSubgroupId | 4 | H 候选用 hook |
| 3317-3345 | `moveSubgroup` | 客户目录/分组/区域 | clientSubgroups | 1 | H 候选用 hook |
| 3346-3371 | `removeSubgroup` | 客户目录/分组/区域 | clients、editingSubgroupId | 4 | H 候选用 hook |
| 3377-3389 | `openRegionManager` | 客户目录/分组/区域 | regionFilters、regionCatalog | 3 | H 候选用 hook |
| 3390-3398 | `getManagedRegionItems` | 客户目录/分组/区域 | regionCatalog | 0 | H 候选用 hook |
| 3399-3415 | `updateRegionManagerParent` | 客户目录/分组/区域 | regionManager、regionCatalog | 3 | H 候选用 hook |
| 3416-3523 | `saveRegionCategory` | 客户目录/分组/区域 | regionManager、regionName、editingRegionName | 6 | H 候选用 hook |
| 3524-3560 | `removeRegionCategory` | 客户目录/分组/区域 | regionManager、clients、editingRegionName | 3 | H 候选用 hook |
| 3561-3600 | `openRecord` | 费用表单与附件 | feeTypes、employees | 5 | H 候选用 hook |
| 3601-3618 | `closeRecordModal` | 费用表单与附件 | pendingAttachments | 4 | H 候选用 hook |
| 3619-3656 | `collectPendingAttachments` | 费用表单与附件 | — | 0 | P 纯动作 |
| 3657-3702 | `uploadSelectedAttachments` | 费用表单与附件 | — | 0 | P 纯动作 |
| 3703-3717 | `handleRecordAttachments` | 费用表单与附件 | savedAttachments、pendingAttachments | 2 | H 候选用 hook |
| 3718-3729 | `removePendingAttachment` | 费用表单与附件 | — | 1 | P 纯动作（仅 setter） |
| 3730-3739 | `removeSavedAttachment` | 费用表单与附件 | — | 2 | P 纯动作（仅 setter） |
| 3740-3867 | `saveRecord` | 费用表单与附件 | formRecord、pendingAttachments、savedAttachments、recordModal、records…（6） | 1 | S 分阶段（先草稿/附件） |
| 3868-3897 | `openPaymentModal` | 回款表单与附件 | — | 8 | P 纯动作（仅 setter） |
| 3898-3927 | `openPaymentEdit` | 回款表单与附件 | — | 8 | P 纯动作（仅 setter） |
| 3928-3953 | `closePaymentModal` | 回款表单与附件 | pendingPaymentAttachments | 5 | H 候选用 hook |
| 3954-3970 | `handlePaymentAttachments` | 回款表单与附件 | savedPaymentAttachments、pendingPaymentAttachments | 2 | H 候选用 hook |
| 3971-3982 | `removePendingPaymentAttachment` | 回款表单与附件 | — | 1 | P 纯动作（仅 setter） |
| 3983-3992 | `removeSavedPaymentAttachment` | 回款表单与附件 | — | 2 | P 纯动作（仅 setter） |
| 3993-4011 | `useSavedPayment` | 回款表单与附件 | — | 3 | P 纯动作（仅 setter） |
| 4012-4172 | `savePayment` | 回款保存 | session、records、formPayment、pendingPaymentAttachments、payments…（11） | 9 | S 分阶段（先草稿/附件） |
| 4173-4197 | `removePayment` | 回款 | payments | 0 | H 候选用 hook |
| 4198-4243 | `openCostModal` | 成本表单与保存 | suppliers、reimbursers、costTypes、feeTypes | 6 | H 候选用 hook |
| 4244-4263 | `closeCostModal` | 成本表单与保存 | costSaving、pendingCostAttachments | 4 | H 候选用 hook |
| 4264-4278 | `handleCostAttachments` | 成本表单与保存 | savedCostAttachments、pendingCostAttachments | 2 | H 候选用 hook |
| 4279-4290 | `removePendingCostAttachment` | 成本表单与保存 | — | 1 | P 纯动作（仅 setter） |
| 4291-4300 | `removeSavedCostAttachment` | 成本表单与保存 | — | 2 | P 纯动作（仅 setter） |
| 4301-4422 | `saveCost` | 成本表单与保存 | session、formCost、pendingCostAttachments、invoiceSuppliers、costModal…（10） | 2 | S 分阶段（先草稿/附件） |
| 4423-4451 | `removeCost` | 成本表单与保存 | costs | 0 | H 候选用 hook |
| 4452-4494 | `openDailyExpenseModal` | 日常支出表单 | dailyExpenses、dailyExpenseTypes、reimbursers | 5 | H 候选用 hook |
| 4495-4512 | `closeDailyExpenseModal` | 日常支出表单 | pendingDailyExpenseAttachments | 4 | H 候选用 hook |
| 4513-4532 | `handleDailyExpenseAttachments` | 日常支出表单 | savedDailyExpenseAttachments、pendingDailyExpenseAttachments | 2 | H 候选用 hook |
| 4533-4544 | `removePendingDailyExpenseAttachment` | 日常支出表单 | — | 1 | P 纯动作（仅 setter） |
| 4545-4554 | `removeSavedDailyExpenseAttachment` | 日常支出表单 | — | 2 | P 纯动作（仅 setter） |
| 4555-4632 | `saveDailyExpense` | 日常支出表单 | dailyExpenseModal、formDailyExpense、pendingDailyExpenseAttachments、savedDailyExpenseAttachments、dailyExpenseAttachmentsToDelete | 1 | S 分阶段（先草稿/附件） |
| 4633-4661 | `removeDailyExpense` | 日常支出表单 | dailyExpenses | 0 | H 候选用 hook |
| 4662-4713 | `saveDailyExpenseListValue` | 日常支出表单 | dailyExpenseTypeName、reimburserName、dailyExpenseTypes、reimbursers、editingDailyExpenseType…（6） | 6 | H 候选用 hook |
| 4714-4748 | `removeDailyExpenseListValue` | 日常支出表单 | dailyExpenses | 2 | H 候选用 hook |
| 4749-4753 | `closeDailyExpenseTypeManager` | 日常支出表单 | — | 3 | P 纯动作（仅 setter） |
| 4754-4758 | `closeReimburserManager` | 日常支出表单 | — | 3 | P 纯动作（仅 setter） |
| 4759-4765 | `openCustomerInfoModal` | 客户资料表单 | — | 5 | P 纯动作（仅 setter） |
| 4766-4772 | `openCustomerInfoEdit` | 客户资料表单 | — | 5 | P 纯动作（仅 setter） |
| 4773-4784 | `closeCustomerInfoModal` | 客户资料表单 | infoPendingAttachments | 4 | H 候选用 hook |
| 4785-4807 | `handleInfoAttachments` | 客户资料表单 | infoAttachments、infoPendingAttachments | 2 | H 候选用 hook |
| 4808-4853 | `saveCustomerInfo` | 客户资料表单 | session、infoPendingAttachments、formCustomerInfo、infoAttachments、editingCustomerInfoId | 3 | H 候选用 hook |
| 4854-4865 | `removeCustomerInfo` | 客户资料表单 | customerInfos | 1 | H 候选用 hook |
| 4866-4905 | `removeRecord` | 费用删除 | records、costs、payments | 0 | H 候选用 hook |
| 4906-4920 | `addFeeType` | 主数据/权限组/用户 | feeTypeName、feeTypes | 2 | H 候选用 hook |
| 4921-4954 | `saveFeeTypeEdit` | 主数据/权限组/用户 | feeTypeName、editingFeeType、feeTypes | 4 | H 候选用 hook |
| 4955-4972 | `removeFeeType` | 主数据/权限组/用户 | records、editingFeeType | 3 | H 候选用 hook |
| 4973-4985 | `addEmployee` | 主数据/权限组/用户 | employeeName、employees | 2 | H 候选用 hook |
| 4986-5021 | `saveEmployeeEdit` | 主数据/权限组/用户 | employeeName、editingEmployee、employees | 4 | H 候选用 hook |
| 5022-5039 | `removeEmployee` | 主数据/权限组/用户 | records、editingEmployee | 3 | H 候选用 hook |
| 5040-5052 | `addCostType` | 主数据/权限组/用户 | costTypeName、costTypes | 2 | H 候选用 hook |
| 5053-5082 | `saveCostTypeEdit` | 主数据/权限组/用户 | costTypeName、editingCostType、costTypes | 4 | H 候选用 hook |
| 5083-5100 | `removeCostType` | 主数据/权限组/用户 | costs、editingCostType | 3 | H 候选用 hook |
| 5101-5119 | `addSupplier` | 主数据/权限组/用户 | supplierName、suppliers、supplierContact、supplierPhone | 5 | H 候选用 hook |
| 5120-5162 | `saveSupplierEdit` | 主数据/权限组/用户 | supplierName、editingSupplier、suppliers、supplierContact、supplierPhone | 7 | H 候选用 hook |
| 5163-5187 | `removeSupplier` | 主数据/权限组/用户 | costs、editingSupplier | 6 | H 候选用 hook |
| 5188-5203 | `addPermissionGroup` | 主数据/权限组/用户 | permissionGroupName、permissionGroups、permissionGroupPermissions | 3 | H 候选用 hook |
| 5204-5208 | `openPermissionGroupEdit` | 主数据/权限组/用户 | users | 3 | H 候选用 hook |
| 5209-5222 | `savePermissionGroupEdit` | 主数据/权限组/用户 | permissionGroupName、editingPermissionGroupId、permissionGroups | 1 | H 候选用 hook |
| 5223-5230 | `completePermissionGroupModal` | 主数据/权限组/用户 | editingPermissionGroupId | 2 | H 候选用 hook |
| 5231-5256 | `confirmPermissionGroupSave` | 主数据/权限组/用户 | permissionGroupName、editingPermissionGroupId、permissionGroupPermissions | 6 | H 候选用 hook |
| 5257-5269 | `removePermissionGroup` | 主数据/权限组/用户 | users、permissionGroups | 1 | H 候选用 hook |
| 5270-5280 | `openUserEdit` | 主数据/权限组/用户 | — | 2 | P 纯动作（仅 setter） |
| 5281-5357 | `saveUser` | 主数据/权限组/用户 | formUser、userModal、permissionGroups、mustChangeOnFirstLogin | 4 | H 候选用 hook |
| 5358-5394 | `saveOwnPassword` | 主数据/权限组/用户 | newPassword、confirmPassword、session | 5 | H 候选用 hook |
| 5395-5432 | `resetUserPassword` | 主数据/权限组/用户 | session | 1 | H 候选用 hook |
| 5433-5447 | `toggleUserStatus` | 主数据/权限组/用户 | session | 1 | H 候选用 hook |
| 5448-5459 | `removeUser` | 主数据/权限组/用户 | session | 1 | H 候选用 hook |
| 5460-5541 | `renderClientGroup` | 客户目录渲染 | clientSubgroups、expandedGroups、active、expandedSubgroups | 5 | C 拆为组件 |
| 5542-5798 | `renderRegionDirectoryFilters` | 区域目录渲染 | regionFilters、clientDirectoryCollapsed、search、clientGroups、clientPage…（6） | 7 | C 拆为组件 |
| 5799-5811 | `renderRegionDirectory` | 区域目录渲染 | clients、clientGroups | 2 | C 拆为组件 |
| 5841-5864 | `renderAuditRows` | 公司台账/审计渲染 | — | 0 | C 拆为组件 |
| 5865-6041 | `renderCompanyExpenseAnalysisPanel` | 公司台账/审计渲染 | companyExpenseCollapsed、companyExpenseSearch、companyExpenseFilters、dailyExpenseTypes、reimbursers…（8） | 6 | C 拆为组件 |
| 6042-6062 | `renderCostRows` | 财务渲染与业务跳转 | costs、pendingCostId | 2 | C 拆为组件 |
| 6064-6094 | `openFundsBusiness` | 资金业务跳转 | dailyExpenses、clients、costs、records、payments | 17 | H 候选用 hook |

### 2.4 内联组件

#### `AttachmentPanel`（914-1023）

| 项 | 值 |
|---|---|
| 入参 | `note: string`、`inputRef: React.RefObject<HTMLInputElement | null>`、`savedAttachments: Attachment[]`、`pendingAttachments: PendingAttachment[]`、`onChange: (event: ChangeEvent<HTMLInputElement>) => void`、`onRemoveSaved: (attachment: Attachment) => void`、`onRemovePending: (id: string) => void` |
| 依赖的 App state | **无**（全部经 props） |
| 模块级依赖 | `attachmentAccept`（792-798）、`formatFileSize`（792-798）、`Paperclip` 图标 |
| 调用点 | 8428（费用）、8701（日常支出）、8850（回款）、9042（成本）、9113（客户资料） |
| 外提风险 | 零闭包风险；只需同步搬 `formatFileSize` / `attachmentAccept` 的 import 来源 |

#### `RegionManagerModal`（1025-1157）

| 项 | 值 |
|---|---|
| 入参 | `manager: { level: RegionLevel; province: string; city: string }`、`items: string[]`、`regionCatalog: RegionCatalog`、`regionLevelLabels: Record<RegionLevel, string>`、`regionName: string`、`editingRegionName: string | null`、`canManage: boolean`、`onClose`、`onParentChange`、`onNameChange`、`onEdit`、`onRemove`、`onSave` |
| 依赖的 App state | **无**（全部经 props） |
| 模块级依赖 | `Modal`、`sortTextValues`（888-903）、图标 |
| 调用点 | 7277-7300（客户页内） |
| 外提风险 | 零闭包风险；`sortTextValues` 需与组件同批或先行外提 |

#### 其它已外置的页面壳（本次不搬，仅作对照）

`src/components/ModulePages.tsx`（543 行 / 31055 字节）已导出 `ClientsPage` / `ClientManagementPage` / `FeeDetailPage` / `PermissionManagementPage` / `ExpensesPage` / `RecordTabs` / `RecordPanel` 等，说明“页面壳”已经存在，App 负责的是**状态与弹窗编排**，不是布局。这直接削弱了 B 方案的必要性。

### 2.5 跨域共用与“不可简单切”的证据

| 证据 | 行号 | 影响 |
|---|---|---|
| `session` 被 8 个函数 + 11 个 effect 读取 | — | 任何领域 hook 都要接收 session 或其派生权限 |
| `getDataSnapshot` / `applyServerData` 各读 21 个集合 | 2202-2225 / 2226-2306 | 状态一旦分家，同步快照必须由 registry 汇总 |
| 单键持久化 effect 依赖 21 个 state | 2555-2607 | 漏一项即静默丢数据 |
| `useLayoutEffect` 每渲染提交 `currentRoute` | 2413-2417 | 页面拆分后路由字符串必须仍由同一处计算（`currentRoute` 2412） |
| 权限修正 effect | 2826-2881 | 按 `canView*` 强制改 `active` / `financialView`（approvals→funds 2828-2830） |
| 导航持久化 | 2915-2924 | 只存 `active` / `selectedId` / `recordTab` / `inventoryView` |
| React 外 DOM 副作用 | 2950-2958（改 `.topbar h2` textContent）、2960-2995（`document.body` 加 `no-permission-*` 类） | 页面组件无法独占这些副作用 |
| 日期输入 DOM 竞态 | 3743-3754 注释与实现；输入框 8307-8325 / 8371-8384 | 保存时必须读 `recordDateInput.current.value` / `recordPaymentDateInput.current.value`，且输入框同时挂 `onChange` + `onInput`；拆表单必须保留 |
| 附件上传代号与 ref | 1262-1284（5 个 input ref、3 个 `newUploadIds`、`attachmentUploadGeneration`） | 附件草稿 hook 化时顺序/去重不能改 |
| 支付/成本恢复 | 2329-2345（`sessionStorage` `yunqiao-paid-cost:<sessionId>`）、2359-2411（回款恢复） | 恢复逻辑跨 session + serverHydrated + clients + records |
| 权限升级时机 | `migratePermissionGroup` 1218-1222（初始化）、2271（applyServerData） | 迁移必须早于权限渲染与快照 |
| 密码待提交队列 | `pendingCompanyInfoPasswords` 1208、`pendingUserPasswords` 1260、`credentialRevision` 2325 | 公司信息 hook 化时 ref 与 revision 必须一起走 |

## 3. 方案 A：按领域模块拆（`src/features/<domain>/`）

### 3.1 目标结构

```
src/features/
  clients/        ClientListPage.tsx / ClientDetailPage.tsx / useClientDirectory.ts / clientDirectoryApi.ts
  fees/           FeeFormPanel.tsx / useFeeForm.ts
  payments/       PaymentFormPanel.tsx / usePaymentForm.ts
  costs/          CostFormPanel.tsx / useCostForm.ts
  daily-expenses/ DailyExpensePage.tsx / useDailyExpense.ts
  company-info/   CompanyLedgerPage.tsx / CompanyInfoModal.tsx / useCompanyInfoState.ts
  permissions/    PermissionPage.tsx / usePermissionGroups.ts
  shared/         AppStateRegistry.ts / navigation.ts
```

与现状的冲突：`src/components`（61 个）与 `src/hooks`（17 个）已经承担页面壳与派生逻辑，新增 `features` 会成为第三套并行结构；同一个 `CompanyInfoPanel.tsx` 在 `components/` 已存在，`features/company-info` 再放同名文件会产生命名歧义。

### 3.2 第一刀：`features/company-info`

| 动作 | 具体对象 | 行号 |
|---|---|---|
| 迁 state | `companyInfoEntries` 1207、`revealedCompanyInfoPasswords` 1209、`companyInfoSearch` 1210、`companyInfoModalOpen` 1211、`editingCompanyInfoId` 1212、`companyInfoForm` 1213、`companyInfoPasswordConfirm` 1214、`companyInfoPageSize` 1587、`companyInfoPage` 1588 | 9 个 |
| 迁 handler | `openCompanyInfoCreate` 2108、`openCompanyInfoEdit` 2114、`removeCompanyInfo` 2120、`saveCompanyInfo` 2125、`updateCompanyInfoField` 2146、`closeCompanyInfoModal` 2148 | 6 个 |
| 迁 JSX | 公司信息页 6327-6383、公司信息弹窗 9079-9146 | 124 行 |
| 保留在 App | `pendingCompanyInfoPasswords` 1208（ref）、`credentialRevision` 2325、同步快照 2202/2226、持久化 2555 |  |

### 3.3 影响文件

`src/App.tsx`（删 9 个 state、6 个 handler、124 行 JSX，增 import 与 registry 传参）、`src/features/company-info/*` 3 个新文件、`src/hooks/useServerSync.ts`（若 hook 内部要读 companyInfoEntries，需传 getter）、`src/components/CompanyInfoPanel.tsx`（props 类型可能变）。

### 3.4 测试缺口

companyInfo 没有单测；E2E 是否覆盖“公司信息新增/编辑/密码二次确认”未确认（39 个 spec 里没有按名字可见的 company-info spec）。`pendingCompanyInfoPasswords` 与 `withoutCompanyInfoPasswords` 的密码脱敏没有任何自动化保护。

### 3.5 最大风险

**state 双源**：`companyInfoEntries` 必须同时被 feature hook（页面渲染）与 App 的 `getDataSnapshot`（2202）/ `applyServerData`（2271 附近）/ 持久化（2555）读写。若 feature 只持有副本，服务端推送与 localStorage 恢复会出现两个真相；若 App 继续持有、feature 通过 props 拿，则“features 拥有领域”名不副实。次级风险：`pendingCompanyInfoPasswords` ref 留在 App、`saveCompanyInfo` 移到 feature 后，密码队列与 `credentialRevision` 的触发顺序容易错位（密码不落库、只走 pending 队列）。

## 4. 方案 B：按页面路由拆（`src/pages/`）

### 4.1 目标结构

```
src/pages/
  AppShell.tsx        （6096-6242 壳 + sidebar + toast）
  DashboardPage.tsx   （6243-6322）
  ClientsPage.tsx     （6621-7302）
  FinancialPage.tsx   （6460-6620）
  UsersPage.tsx       （7303-7686）
  CompanyExpensesPage.tsx / DailyExpensesPage.tsx / PayrollPage.tsx
src/context/AppStateContext.tsx
```

`active` 本身不是 URL 路由，而是 `View` 联合类型 + localStorage 记忆（`readNavigationState` 668-731、写入 2915-2924）；改成页面路由会与既有导航协议冲突。

### 4.2 第一刀：clients 页 6621-7302

| 动作 | 具体对象 | 行号 |
|---|---|---|
| 迁 JSX | 客户页整段（含 `<ClientManagementPage>`、`<FeeDetailPage>`、区域管理弹窗） | 6621-7302（682 行） |
| 新建 context | 需承载该段用到的 29 个 state 值 + 45 个 setter | 约 74 项 |
| 保留在 App | 客户弹窗 7687-7871、分组弹窗 7872-7946、权限修正 effect 2826-2881、导航持久化 2915-2924、history 提交 2413-2417 |  |

### 4.3 影响文件

`src/App.tsx`、`src/pages/ClientsPage.tsx`、`src/context/AppStateContext.tsx`、`src/components/ClientDirectory.tsx`（props 可能改为 context）、`src/components/ModulePages.tsx`（客户端页面壳的去留）、`src/hooks/useNavigationHistory.tsx`（路由字符串来源）；若 context 拆分，`AppSidebar` 与 5 个弹窗也要改。至少 8-10 个文件。

### 4.4 测试缺口

clients 相关 E2E 很多（`business`、`navigation`、`customer-payment-editor`、`customer-deletion`、`isolated-full` 等），但都是黑盒；没有 App 级单测，也没有针对“切换 tab 后筛选/分页/展开状态保持”的单测。context 改造后，上述 E2E 只能证明主路径没断，不能证明 45 个 setter 的等价。

### 4.5 最大风险

**React 外副作用被拆散**：`active` / `financialView` 的权限修正（2826-2881）、`.topbar h2` 的 textContent 直改（2950-2958）、`document.body` 的 `no-permission-*` 类（2960-2995）、`currentRoute` 的 history 提交（2413-2417）都依赖 App 内部状态。页面组件无法自然拥有这些副作用；一旦某个页面在权限变化时不再重算，会出现“越权页面仍可访问”或“侧边栏高亮错页”。回滚成本：App shell + 8 个页面 + context + 导航 hook，约 10 个文件，且 39 个 E2E 需要重跑。

## 5. 方案 C：状态容器 + 领域 hooks

### 5.1 目标结构

```
src/hooks/use<Domain>State.ts     （8-10 个：companyInfo / feeDraft / paymentDraft / costDraft /
                                     dailyExpenseDraft / clientDirectory / masterData / auth）
src/services/<domain>Actions.ts   （保存/删除/上传等无 React 依赖的动作）
src/services/appStateRegistry.ts  （21 个集合 + 导航键的 getter/setter 注册表，供同步与持久化）
src/components/<Domain>Page.tsx   （复用现有 ModulePages / CompanyInfoPanel）
```

与现状的关系：`use<Domain>State` 沿用 `useFeeOperations({ setRecords, ... })` 的既有形式，把 `setXxx` 留在 App，hook 只负责本域草稿与 handler。这样第一刀之后，可以逐个领域迁移，且每步都能单独回滚。

### 5.2 第一刀（推荐）：零闭包外提

不搬任何 state，只做“模块级纯函数 / 无状态组件”搬家。见 §6.2。

### 5.3 后续刀（不在本次执行）

1. `useCompanyInfoState`（9 个 state + 6 个 handler，见 §3.2 行号），但必须同时引入 `appStateRegistry` 的 getter，避免双源。
2. 附件上传管线：先抽费用表单的 `collectPendingAttachments` / `uploadSelectedAttachments` / `removePendingAttachment` / `removeSavedAttachment`（3561-3739 区间内的 handler），保留 1262-1284 的 ref 与 generation 语义，再复制到回款/成本/日常支出/客户资料四处（这四处目前是同一套状态机的 4 份拷贝）。
3. `useRecordForm` / `usePaymentForm` / `useCostForm`：保存函数（`saveRecord` 3740-3863、`savePayment` 4012-4172、`saveCost` 4173-4451）闭包 7-11 个 state，必须最后做。
4. `appStateRegistry` 收口：`getDataSnapshot` 2202-2225、`applyServerData` 2226-2306、持久化 2555-2607。

### 5.4 主要风险

过渡期 state 分散：任何领域 hook 化后，App 仍需把该域集合注册进 `getDataSnapshot` 与持久化 effect 的依赖数组。只要漏一项，表现是“本地改了、刷新丢失”或“服务端改了、界面不更新”，且现有测试无法捕获（无 App 单测、E2E 不覆盖刷新恢复的组合）。缓解：第一刀先建立 registry 契约与 21 项集合的常量清单，并在迁移每个域时用 `tsc` 的依赖数组长度检查 + 手写 spec 覆盖“改一次 → 快照包含”。

## 6. 推荐：C，第一刀为“无闭包外提”

### 6.1 为什么选 C

- **与既有结构连续**：`hooks/` 已经是“App 持 state、hook 拿 setter”的模式（`useFeeOperations` 4-9 行），C 只是把草稿 state 也交给同一模式，不需要新建第三套目录。
- **每步可独立回滚**：一个域一个 hook + 一个 registry 条目；A/B 的第一刀都要同时动页面、弹窗、同步与导航，回滚面是 3-10 个文件。
- **改动面可控**：第一刀 482 行、5 个新文件、0 个 state 迁移；B 第一刀 682 行 JSX + 74 项 context；A 第一刀 9 个 state + 6 个 handler + 124 行 JSX，且立即产生双源。
- **不是“更清晰”这种空话**：C 的第一刀可以用 `tsc --noEmit` + 现有 39 个 E2E 验证；A/B 的第一刀都改变了状态所有权，现有测试无法证明等价。

### 6.2 第一刀清单（精确）

| 动作 | 新路径 | 来源区间（src/App.tsx） | 行数 | 内容 |
|---|---|---|---:|---|
| 新建 | `src/services/apiClient.ts` | 813-821 | 9 | `dispatchAuthExpired` + `apiFetch` |
| 新建 | `src/services/attachments.ts` | 106-158、792-812、822-867 | 120 | `normalizeAttachments` / `normalizeAttachmentUrl` / 大小常量 / `attachmentAccept` / `formatFileSize` / `isSupportedAttachment` / `readFileAsDataUrl` / `uploadAttachment` |
| 新建 | `src/services/formatters.ts` | 100-104、732-791、868-912 | 110 | `companyInfoExternalUrl` / 日期与单号（`localDateKey`、`makeDocId`、`makeDailyExpenseDocId`、`toLocalDateTimeInputValue`）/ 登录与密码校验 / `money` / `formatClientCreatedAt` / 排序与 `monthsBetween` |
| 新建 | `src/components/AttachmentPanel.tsx` | 914-1023 | 110 | 组件本体，props 不变 |
| 新建 | `src/components/RegionManagerModal.tsx` | 1025-1157 | 133 | 组件本体，props 不变 |
| 修改 | `src/App.tsx` | 删除上述 482 行，新增 5 组 import（约 10 行） | -470 | 9449 → 约 8978 行 |

拆分后的依赖方向：`App.tsx` → `services/formatters`、`services/attachments`、`services/apiClient`；两个组件 → `services/attachments`、`services/formatters`；无反向依赖，无循环。`uploadAttachment` 与 `apiFetch` 仍作为 props 传给懒加载面板（payroll 6326 等），import 改名不影响调用签名。

**第一刀刻意不含**：

- `AttachmentPanel` / `RegionManagerModal`：**包含**。两者只依赖 props 与模块级纯函数，搬动后 App 只需改 5 个调用点的 import；无 state、无 effect、无 DOM 副作用，回滚就是把文件搬回去。
- `apiFetch` / `uploadAttachment`：**包含**。`apiFetch` 只依赖 `dispatchAuthExpired`；`uploadAttachment` 只依赖 `readFileAsDataUrl`、`dispatchAuthExpired`、`/api/uploads` 协议与 100/200 MB 常量，全部是模块级。它们是懒加载面板的 props，搬家不改变签名。
- `normalizeAttachments` / `normalizeAttachmentUrl`：**包含**，但先在同一个提交里补单测（旧格式：字符串、数组、对象、空值），因为它是本地库兼容层。
- `readStored` / `readSession` / `readNavigationState` / `migrateClientLocation` / `migratePermissionGroup`：**不包含**。它们与 `STORAGE_KEY`（630）、seed 常量（160-547）、权限升级时机（1218/2271）绑在一起；搬进 service 会把“何时迁移”变成隐式约定，而迁移函数目前零单测。留到“持久化 + 权限迁移”专刀，先补 `migrateClientLocation` / `migratePermissionGroup` 的输入输出表驱动测试，再搬。
- `sortTextValues` / `formatFileSize`：**包含**（组件依赖它们，必须同批或先行）；搬后 `App.tsx` 仍需引用 `sortTextValues` 初始化 `feeTypes` 等 1224-1242，保留 import 即可。

### 6.3 为什么 A、B 不选（可核对）

| 维度 | A（features） | B（pages） | C（hooks） |
|---|---|---|---|
| 第一刀改动行数 | 9 state + 6 handler + 124 JSX | 682 JSX + 74 项 context | **482 行纯搬家** |
| 状态所有权变化 | 立即双源（feature vs App 快照） | 立即转移到 context | **不变** |
| 涉及同步/持久化 | 必须改 2202-2225 / 2555-2607 | 必须改 2202-2225 / 2555-2607 | 第一刀不改 |
| 涉及 React 外副作用 | 标题/body class/history 仍在 App，需回传 | 4 处全部要重排（2413/2826/2950/2960） | 不涉及 |
| 回滚文件数 | 3-4 | 8-10 | **6（含 5 新文件 + App）** |
| 与既有结构冲突 | 与 components/hooks 并行，`CompanyInfoPanel` 重名 | 与 `ModulePages` 页面壳重复，且 active 非 URL 路由 | 复用 `use*Operations` 模式 |
| 测试缺口 | companyInfo 无单测；密码队列无保护 | clients 无单测；45 setter 等价无法证明 | 第一刀可只靠 tsc + E2E 回归 |

A 的具体否决理由：`companyInfoEntries` 同时被 1207（页面）、2202（快照）、2271（服务端应用）、2555（持久化）使用，feature 化后必须回答“谁是真相”；若 App 保留真相、feature 拿 props，则 features 目录没有实际收益；若 feature 持真相，则同步与持久化必须改成订阅 registry，改动面立刻超过 C 的第一刀。且 `src/components/CompanyInfoPanel.tsx` 已存在，新目录会产生同名组件。

B 的具体否决理由：`active` 是 `View` 联合类型 + localStorage 记忆，不是 URL 路由；`readNavigationState` 668-731 与写入 2915-2924、history 提交 2413-2417 构成既有协议。拆页后，权限修正 effect（2826-2881）必须知道所有页面，否则会出现“切到无权限页但 active 没被纠正”；`.topbar h2` 与 `document.body` 类也必须由 shell 统一维护。这些都是 1 个文件内的 4 处副作用，拆到 8 个页面后没有自然归属。

### 6.4 验证与回滚

- 类型：`node node_modules/typescript/bin/tsc --noEmit`（仓库约定，PowerShell 下不能用 `npx`）。
- 回归：`tests/e2e` 全量 39 个（重点 `business`、`customer-payment-editor`、`cost-payments`、`daily-expense-toolbar`、`forms-mobile`、`navigation`）。
- 新增单测（第一刀内建议）：`tests/unit/appSharedHelpers.spec.ts`，覆盖 `normalizeAttachments`（字符串/数组/对象/空）、`formatFileSize`（0/999/1024/100MB 边界）、`makeDocId`（日期前缀 + 4 位）、`makeDailyExpenseDocId`（最低 5000）、`sortTextValues`（长度优先）、`monthsBetween`（跨年/同日/负向）。这是当前完全没有覆盖的 6 个纯函数。
- 回滚：单个提交 revert；无数据迁移、无 localStorage 键变化、无 API 变化。

## 7. 未确认项

1. 简报的 42+ / 78 与实际 202 / 117 的口径差异未拿到出题人清单；本报告按 AST 实测给出两套数字，若后续以“业务集合 + 具名 handler”为准，可只看 §2.2 / §2.3 中领域列。
2. 未运行 `vitest` / `tsc` / E2E，因此“行为不变”只是静态判断；第一刀落地后必须跑 §6.4。
3. 39 个 E2E 是否覆盖五个附件面板的上传失败、删除已存附件、删除待上传附件未逐条确认；`business` / `customer-payment-editor` / `cost-payments` / `daily-expense-toolbar` / `forms-mobile` 只从命名与页面映射推断相关。
4. `readSession()` 恒返回 `null`（664-666）说明本地会话已改为服务端 cookie；该函数是否应删除未确认。
5. `/api/uploads` 的服务端大小限制与前端 100 MB / 200 MB 常量是否一致未核对（服务端代码不在本次范围）。
6. `docs/` 实际 54 个文件（简报 51）；`src/hooks` 17 个（简报 17，含 `useNavigationHistory.tsx`）；`src/components` 61 个（简报 61）。
7. `tests/unit` 869 项“全通过”为简报给定，本次未复跑。
