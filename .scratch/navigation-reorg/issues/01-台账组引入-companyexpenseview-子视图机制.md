<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-IDEMPOTENCY-KEY: deck-2db2cbc0-5990853 -->
<!-- DSH-CREATED: 2026-12-14T13:49:31.276Z -->
# 01: 台账组引入 companyExpenseView 子视图机制

**What to build:** 公司台账管理从「四个平级一级页面」变成与财务管理同构的「一个一级页面 + 二级子视图」。本票只做机制，并用「公司信息管理」这一个迁移作为可验收的落地——它是四条需求里唯一不需要新页签、纯粹验证容器机制的迁移。

**Blocked by:** 无

**Status:** resolved

- [ ] `companyExpenses` 从僵尸一级值扶正为台账组容器：`AppPage` 联合里它仍在，但语义从「兼容旧持久值的死值」变成「台账组的容器一级值」
- [ ] 新增二级状态 `companyExpenseView`，类型联合 `'invoices' | 'companyExpensePayments' | 'companyInfo'`，与 `financialView` 同构
- [ ] 装配层增加 `active === 'companyExpenses'` 分支，按 `companyExpenseView` 分发子视图；分发不成立时落到一个确定的默认子视图，不留白屏
- [ ] 侧栏台账组父级按钮的点击行为从「只 toggle 展开」改成「设置容器 active + 展开子菜单」
- [ ] 「公司信息管理」从独立一级页面迁入容器：从侧栏台账组进得去，内部功能（面板、字段、加解密、权限）一行不动
- [ ] `canStayOnPage` 增加容器分支、按子视图逐项判权限；`companyInfo` 作为独立 page 值的停留判定改为走容器分支
- [ ] 旧导航值迁移：历史存储里的 `active === 'companyExpenses'` 不再被改写成 `financial + companyExpensePayments`，改为保留在容器内并补上默认子视图
- [ ] 单元测试覆盖：容器分发到三个子视图各一条、旧值迁移一条、父级按钮点击后落在容器
- [ ] 232 上 `npm run gate` 通过并记录数字

做完之后：从侧栏点「公司台账管理」的父级按钮，会跳进容器并落在某个子视图上；点「公司信息管理」进得去、侧栏高亮在台账组；台账组的装配层从此按 `companyExpenseView` 分发，后续 ① 与 ④ 都挂在这个机制上。




## 为什么这一张单独成票

它是 ① 与 ④ 的共同前置：两者都要往台账组里加子视图，没有容器机制就只能各造一套。而它自己的可验收产出只需要「公司信息管理迁入」这一件事，不必等任何需求落地，所以能独立收口。

## 不在范围内

- 不迁移发票台账（由 03 承接）、不迁移公司费用（由 06 承接）
- 不改公司信息管理的面板内部
- 不删任何现有入口（本票结束时侧栏只是多了一个容器入口，其余入口原样保留）

## 验收

- 单测：喂不同 `companyExpenseView` 断言渲染出哪个 View；喂历史 `active='companyExpenses'` 的持久值断言迁移结果
- 232 上 `npm run gate` 通过并记录数字

## Comments

### local — 2026-12-14T16:35:11.106Z
收口记录（2026-12-15）：

**提交** d70c926 feat(navigation): 台账组引入 companyExpenseView 子视图容器机制（票 01），9 个文件。

**落点核对**
- `src/App.tsx`：`companyExpenses` 语义从「兼容旧持久值的死值」变为台账组容器一级值；新增 `companyExpenseView` 状态与类型联合 `'invoices' | 'companyExpensePayments' | 'companyInfo'`，进导航快照。
- `src/components/PageAssembly.tsx`：新增 `active === 'companyExpenses'` 分支，按 `companyExpenseView` 分发子视图；分发不成立时落默认子视图，不留白屏。
- `src/components/AppSidebar.tsx`：台账组父级按钮从「只 toggle 展开」改为「设置容器 active + 展开子菜单」。
- `src/services/pageAccess.ts`：`canStayOnPage` 增容器分支并按子视图逐项判权；`companyInfo` 改走容器分支；`preferredPage`/`resolvePageFallback` 同步。
- `src/services/appBootstrap.ts`：旧 `active === 'companyExpenses'` 持久值不再改写成 `financial + companyExpensePayments`，保留容器并补默认子视图。
- `src/hooks/useNavigationHistory.tsx`：容器状态随导航快照持久。

**验证**
- 232 `npm run gate`：217 文件 / 1552 passed + 1 skipped（共 1553 项）；check-size 352、check-boundaries 328、check-ui、check-registry 260，退出码 0。
- 新增/改写单测：`pageAccess.spec.ts`（容器分发与判权）、`companyExpensePaymentsPage.spec.tsx`（容器渲染）、`navigationHistory.spec.ts`（容器状态持久）。

**已知遗留**
- 发票台账迁入容器由票 03 承接，公司费用容器化与删两个旧入口由票 06 承接；本票结束时侧栏只是多了一个容器入口，其余入口原样保留。
- e2e 仍按旧入口走（`funds-accounts.spec.ts` / `mobile-layout.spec.ts`），由票 05 统一调整。

### local — 2026-12-14T16:35:11.118Z
台账组容器机制已落地（提交 d70c926）：companyExpenses 从死值扶正为容器一级值，新增 companyExpenseView 子视图状态（invoices | companyExpensePayments | companyInfo），PageAssembly 按子视图分发且分发不成立时落默认子视图；侧栏台账组父级按钮改为「设置容器 active + 展开子菜单」；公司信息管理迁入容器；canStayOnPage 增容器分支并按子视图逐项判权；旧 active='companyExpenses' 持久值不再改写成 financial+companyExpensePayments 而是保留在容器内补默认子视图。验证：232 上 `npm run gate` 退出码 0，217 文件 / 1552 passed + 1 skipped（共 1553 项），check-size 352、check-boundaries 328、check-ui 通过、check-registry 260。已知遗留：发票台账与公司费用迁移由票 03、06 承接；e2e 仍按旧入口走，由票 05 统一调整；docs/current-state.md 基线数字在票 02 收口时同批更新。

## 进度
