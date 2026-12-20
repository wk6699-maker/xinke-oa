# 公司台账：容器 + 子视图、扶正 companyExpenses、退款两页签各判权限、工资管理保留两个页签

> **后续变化（2026-12-19 起，票 01–07）**：本文记录的公司台账容器、`companyExpenseView` 子视图与页签权限判定仍然有效。但侧栏与页签有两处后续变化：①「公司费用付款管理」重新作为财务管理组的独立板块出现（「日常费用登记付款」「工资登记付款」两页签），公司费用管理下的「工资记录」页签并入它，公司费用管理只剩「日常费用」「工资管理」两页签；②「客户零星付款管理」入口已下线（手工成本并入「供应商采购结算」），资金核实相关流程已取消（8 类来源登记即入账）。现行侧栏与规则以 `docs/current-state.md` 与 `GLOSSARY.md` 为准。

票 06 把「公司费用付款管理」从财务管理挪进公司台账组、改名「公司费用管理」，并删掉「工资管理」「日常费用管理」两个独立侧栏入口。能力在票 05 已补齐，这一步只剩装配与收口；但有四处一旦落定就不好回头：台账组用子视图还是平级页面、容器用旧值 `companyExpenses` 还是新造一个 `AppPage`、退款管理的两个页签怎么判权限、「工资管理」与「工资记录」是否并成一个页签。

## 1 台账组引入子视图，而不是把三个能力做成三个平级页面

侧栏终局要求台账组恰好三项（发票台账管理 / 公司费用管理 / 公司信息管理）。工资、工资记录、日常费用三个旧入口必须收进「公司费用管理」，而不是在台账组里再铺三条新的侧栏项：侧栏项是给用户「去哪」的，不是给能力「住哪」的。三个能力共享一块业务面（都在算公司该付的钱），并排成三页会让用户在三个页面之间来回切、同一个月份要在三处对账，也让侧栏从三项膨胀成六项，与「财务 5 + 台账 3」的终局冲突。

子视图的代价是状态多一维：`active='companyExpenses'` 之外还要有 `companyExpenseView`（`invoices | companyExpensePayments | companyInfo`）与 `companyExpenseTab`（`daily | payrollRecords | payroll`）。这一维是导航历史与刷新恢复都要认的，所以 `navigationHistory` 的路由串把它算进去重键，`appBootstrap` 也按它决定落点。之所以接受，是因为这三项本来就是同一个板块的三块内容，而不是三条独立业务线。

## 2 扶正 `companyExpenses`，不新造页面值

`companyExpenses` 从来就不是「日常费用」专用值：票 05 起它就是「公司费用付款管理」板块的容器值（`companyExpenseView` 才区分里面看什么）。若为工资再新造 `payroll` 容器或 `companyExpensePayroll`，同一块业务面会同时存在 `companyExpenses`、`payroll`、`dailyExpenses` 三个页面值，`canStayOnPage` / `preferredPage` / `pageAccess` 的每个分支都要认三套；旧本地存储里的 `active==='companyExpenses'` 也得再迁一次。扶正旧值、把差异交给 `companyExpenseView` 与 `companyExpenseTab` 两个子维度，迁移面最小：旧 `financialView==='companyExpensePayments'`、旧 `active==='payroll'`、旧 `active==='dailyExpenses'` 三条都只迁一次到 `active='companyExpenses' + companyExpenseView='companyExpensePayments'`，再按来源落页签（工资、工资、日常费用）。

`payroll` 与 `dailyExpenses` 两个 `AppPage` 值随之删除，`canStayOnPage` 不再有它们的分支；`resolvePageFallback` 也不再对 `preferred === 'companyExpenses'` 做反向改写，容器就是落点本身。

## 3 退款管理的两个页签各自判权限

退款管理不是「一个页面一个权限」：客户退款看的是公司收客户的钱，供应商退款看的是公司付给供应商的钱，两者由不同岗位（销售/采购、财务/运营）分别负责。票 04 已经把两个旧侧栏项合并成「退款管理」一个入口，但页签仍各判各的权限（`refund.customer` / `refund.supplier` 两个可见性），只有两个都无权时才整个入口不可见；单一权限下只渲染对应页签，避免「有入口但点进去是空的」。这与「容器只判一次」的公司费用管理不同：公司费用板块的三个能力最终都由同一批账号办理，退款两页签则长期分工。

## 4 保留「工资管理」与「工资记录」两个页签

两者不是同一件事。工资记录是「这个月有多少工资要付、付到哪一步」的汇总面：六列（月份/员工/应发/扣款/实发/状态）、按月份与状态筛、可就地登记付款并走资金核实；工资管理是「工资怎么算、怎么改、怎么导入导出」的录入面：登记工资、编辑、复制到其他月份、导入预览、打印工资条。把两者合成一个页签，就要在同一个表格上既允许改金额又显示付款状态，改一条备注时账户框的残留值可能变成一次误提交（票 05 已因此把付款入口整体移出录入面）；分开则录入面不碰钱、汇总面不碰金额构成，各自权限（`payrollEdit` / `payrollPay`）也各自把关。

代价是多一个页签、用户可能停在「工资记录」找不到登记入口。接受这个代价：侧栏删除「工资管理」一级项之后，录入能力必须在板块内仍有一个明确的家，否则就退化成「只能看汇总、不能登记新工资」。

## 后果

- 侧栏台账组三项、财务组五项；「工资管理」「日常费用管理」两个一级项与 `AppPage` 值一并消失。
- 入口消失不等于能力消失：日常费用列表、工资汇总、工资录入全部在「公司费用管理」的三个页签里，票 05 已补齐后才删的入口，因此没有功能回退。
- 板块可见性显式并入工资权限：`canAccess('companyExpenses') || canAccess('payroll') || canAccess('payrollOwn') || canAccess('dailyExpenses')`，与 `pageHandlers` 的准入、`usePermissionModule.canViewCompanyExpenses` 同口径。只被授予「查看本人工资条」的普通员工因此能进板块；没有日常费用权限时默认落到「工资管理」页签，不渲染一块自己进不去的日常费用区。
- 旧导航值一次性迁移，不新造页面值，也不回填业务数据。
