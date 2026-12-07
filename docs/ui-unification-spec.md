# 全站 UI 统一规格

> 状态：计划稿，#10 定稿后冻结。常青契约见 [ui-guidelines.md](ui-guidelines.md)；三条不可逆决策见 [ADR 0005](adr/0005-ui-contract-baseline.md)。基线 commit `d12d500`；232 静态门禁已通过；30+ funds 批已在本机 gate 通过（161 文件/886 项），待 232 gate 与 E2E。写规格期间工作区出现并发 funds 审计/审批批（`FinanceApprovals`/`FundsAudit` 删除等），不在 `d12d500`；执行前先收口或另起提交。本文定义目标与批次，不实施；实施按第 7 章。

## 0. 阅读顺序

- 要写页面/组件：先读 [ui-guidelines.md](ui-guidelines.md)，再看本文第 2–5 章。
- 要排期/验收：读本文第 6–8 章与 #07 批次表。
- 要溯源：读第 10 章的票、[research/02](../.scratch/ui-unification/research/02-page-patterns-and-debt.md) 与 [prototype](../.scratch/ui-unification/prototype/README.md)。
- 数字以 [current-state.md](current-state.md) 为准；本文的数字是 2026-12-04 采集，冲突时以 current-state 最新一次为准。

## 1. 目的与范围

### 1.1 目的

统一四层：视觉令牌、页面骨架、公共组件、交互状态；允许小幅视觉归一（近同色合并、间距/字号阶梯统一），不做视觉重设计。目标是让新增/改动页不再产生新债务，存量按批次递减。

### 1.2 范围

- **页面单元**：33 个（含死视图 `FinanceApprovals`）；删除死视图后 32 个 live。38 个可导航标题；财务 10 个外部视图 + 4 个内部视图。
- **四个横切面**：弹窗/表单、打印、登录、仪表盘。
- **移动端**：纳入规格，单列批次（第 7 章批次 6）；不是范围外。
- **打印**：独立表面，只做样式令牌统一；不承诺与页面同一令牌/同一基线。
- **登录**：第 10 个页面模式（五类之外的独立骨架）。
- **仪表盘**：按普通页处理，不单独设类型。

### 1.3 范围外

- 业务行为、接口、数据结构变更。
- 暗色模式/主题切换、Storybook、组件库外部化。
- 打印模板重设计（打印文档只统一样式令牌）。
- 当前未提交改动的提交/覆盖（#04 的基线提交除外）。

### 1.4 术语

| 术语 | 含义 |
| --- | --- |
| 页面单元 | 一个可导航/可截图的页面或视图；33 个，不含跨页横切面。 |
| 工具槽 | `AppTopBar` 里的 `#page-tools` 区域；9 个：financial/borrowing/product/supplier/purchase/dispatch/movement/manage/profit-loss。 |
| 主数据 | 相对稳定的名册/目录（借还人、客户、供应商、账户）；表单内联。 |
| 交易表单 | 产生业务记录的表单（登记/审批/付款/退款/作废）；用 Modal。 |
| 基线 | 232 上 1440×960（桌面）/760×960（移动）的截图与 diff 记录。 |
| 豁免账本 | check-ui 对存量文件的例外清单；只降不升。 |

## 2. 页面类型与布局变体

### 2.1 五类骨架

| 类型 | 用途 | 必备 | 可选 |
| --- | --- | --- | --- |
| `list` | 记录列表/台账 | 工具槽、records 区、分页 | summary、行内操作、导出 |
| `detail` | 单条详情 | 标题、详情区 | 页签、summary（默认可无） |
| `dashboard` | 统计/总览 | 统计块/折叠段 | 图表、卡片 |
| `login` | 登录 | 独立骨架，不进 `.app-shell` | — |
| `print` | 打印文档 | 文档模板 | — |

第二轴是交互变体：`plain`（独立页）、`modal`（列表 + 交易弹窗）、`inline`（列表 + 内联主数据面板）。`inventory` 的 10+ 视图是 `list` 变体，不是 10 个类型；权限三面板是 `list` 的例外；客户详情是 `detail`。

### 2.2 页面骨架

```
<section class="inventory-page 页面名">        // 唯一根类；aria-label 用页面名
  <p class="inline-alert">…</p>                // 可选：页面级错误
  <div class="panel">
    <!-- 工具槽在顶栏：#page-tools；不在 panel 内 -->
    <div class="record-summary">…</div>         // 可选；只有一项时不用
    <div class="records-table">…</div>          // 列表/详情内容
    <div class="dashboard-pagination">…</div>   // 列表分页
  </div>
</section>
```

- **唯一根类**：`inventory-page`。现有 8 种根类（`inventory-page`、`funds-page`、`invoice-page`、`company-page`、`customer-page`、`borrowing-page`、`permissions-page`、`login-page`）是历史债；批次 0/页面批逐页改名，不新造第 9 种。2 个空钩子（`.company-expenses-page`、`.customer-refund-page`）是 bug，先补根类。
- **页面标题**：由 `src/services/pageTitles.ts` + 顶栏渲染；页面内禁 `<h1>`/`.page-header`/`.page-subtitle`/`.page-error`。板块名 `<h3>` 只允许在工具槽所在的行（`#page-tools` 或 `.page-tools`），与顶栏标题同名是预期。
- **工具槽**：`#page-tools` 只定槽位；排布按页声明 `layout: "inline" | "dedicated-row"`。轻页（借款 2 个操作）用 `inline`；重页（资金/发票/库存 4+ 组筛选）用 `dedicated-row`。不得在 `panel` 内再放一份全局筛选。
- **summary**：`record-summary` 可选；只有一项时不用；detail 可无 summary。
- **分页**：`Pagination` 复用 `.dashboard-pagination`；列表页必需。
- **响应**：桌面 1440×960、移动 760×960；断点 1180/900/760/600/400，1050 仅工具栏。

### 2.3 目标形态的边界

- 不是把 32 页改成同一张模板；是同一套槽位/组件/规则，允许五类页面与三种交互变体。
- 不是把 9 个顶栏槽迁进 panel；工具槽留在顶栏，按页声明排布。
- 不是把所有列表改 DataTable；原生 table 是复杂列表的标准（见 4.2）。

## 3. 令牌与债务

### 3.1 单一令牌文件

- 唯一来源：`src/tokens.css`；不新建第二套/第二文件。
- 合并两个 `:root`（第 5 行、第 133 行）为一处；`--ui-danger` 取现行 `#dc2626`（第 148 行覆盖值），`--ui-danger-soft`/`--ui-danger-border` 重配为 `#dc2626` 族；删掉 `#b84e4e` 旧值。
- `--ui-primary` 未定义，`DashboardFinanceSummary.css:32` 靠 fallback `#16756b`；补定义或删 fallback，不留隐式引用。
- `--ui-radius-lg`/`xl` 声明未用；删或落到实际用途，二选一，不保留闲置声明。
- 页面 CSS 只引用 `var(--ui-*)`；新色值先加 `tokens.css`；禁止裸 hex / `rgb()`（新/改动页零新增）。

### 3.2 颜色与单次候选

- 60 个颜色令牌；审计 170 个裸 hex 中 86 个在死文件 `src/App.css`（无 import，85 hex/551 px/180 类；权限 3 类只在此定义，线上失效）；删后真实存活约 84。
- 89 条「每文件 1 次、距离 >10」候选：删 `App.css` 后 65 条；RGB 距离 ≤15 归并到现有/新增语义令牌，>15 的新增语义令牌；不保留「每文件各一个」的局部色。
- 声明块口径 317 hex；删 `App.css` 后 231；`styles.css` 的 24 条在 OFF_LIMITS，按新规则处理，不因旧豁免跳过。
- 目标：颜色债从 170→约 84（真实存活），候选 89→65；不要求一次性清零。

### 3.3 间距与字号

- 间距：2px 基准 `--ui-space-1..10 = 2/4/6/8/10/12/14/16/20/24`。否掉 4/8——实测 10px 172 次、14px 116 次、6px 87 次，4/8 会把这些判违规并逼出大范围重排；2px 可把约 90% 现值原样收进阶梯。
- 1px 边框与 760 断点数值单列白名单，不进间距阶梯；`!important` 目标为 0（新增禁止，存量按批次去）。
- 字号：保留 10/11/12/13/15/21 六档，补 14/16/18 三档；实测 12=59、11=56、10=32、14=30、13=21、18=17、16=8。映射：12→body、11→meta、10→caption/label；14/16/18 按现有用法归位，不重排。

### 3.4 死文件与移动端

- `src/App.css`：零引用、41KB、86 hex、568 px；整文件删除；不保留「以后可能用」。
- 移动端：`mobile-overrides.css` 为唯一移动层；760 移动规则逐步迁入，最终删 760 的移动部分；覆盖层 tokenize、6 个 `!important` 去掉、不新增。
- 760 的 `font-size:0` + CSS `content` 全删，文案回 JSX/真实标签；CSS 不生成用户文案（红线）；乱码对应「每天也把账目理清楚！」。
- 断点：核心 1180/900/760/600/400；1050 仅工具栏；1100→1050、800→900、640/560/540/520→600、480/420/380/359→400；`min-width:761` 仅反向；`@media print`/`prefers-reduced-motion` 不算断点。
- 登录单独移动块（`src/App.tsx:1656` `.login-page`），不包进 `.app-shell`；复用断点/tokens。

## 4. 组件契约

### 4.1 Page / PageTools

- `Page`：五类骨架的容器；槽位 `tools`（portal 到 `#page-tools`）、`summary`、`content`、`pagination`；`layout: "inline" | "dedicated-row"` 按页声明。
- `PageTools`：搜索/筛选/动作；左筛选右动作；不重复全局筛选；`inline` 时在标题行，`dedicated-row` 时在标题下独立行；移动端 760 折行。
- 标题由顶栏；页内不写 h1；板块名 h3 只在工具槽行。

### 4.2 表格与列表

| 形态 | 用在哪 | 规则 |
| --- | --- | --- |
| 原生 `<table>` | 复杂列表（行合并/合计/嵌套/打印/导出） | 17 个列表页的现状标准；不强制迁 DataTable |
| `DataTable` | 简单可排序列表 | `columns: key/label/sortable`、`renderCell`；仅借款当前使用 |
| `.record-grid` | 详情只读行 | 不用来替代列表表格 |
| `<dl>` | 统计 | 不用表格 |
| 列表卡片 | 实体 ≤20、字段少、状态强视觉 | 账户管理首个准入样例；默认表格，卡片不扩散 |

- `DataTable` 不新增列宽/对齐/行合并/表头表尾；复杂需求走原生 table。
- 列表列宽由页面 CSS 的 `gridClassName`；表头排序 `sortable` + `aria-sort`。
- 空态 `EmptyState`；错误 `.inline-alert`；加载用页面骨架占位。

### 4.3 Modal

- 一个 `Modal`，`size: "sm" | "md" | "lg"`；表单/确认/详情都用它；不新增 Drawer。
- `div.form-grid` + `div.modal-actions`；关闭按钮组件自带；焦点/escape/滚动锁定由组件。
- `.inventory-overlay`（8 处/7 文件）与未定义的 `.confirm-modal` 并入 Modal；不保留第二套 overlay。
- 发票 4 host：详情 `lg`（含 3 段/变更记录页签）、作废红冲 `sm`、登记分配 `md`、核实 `sm`；「添加供应商」并入供应商页内联，不单独 Modal；变更记录/历史更正进详情页签。
- 客户退款详情 `lg`；客户退款的交易表单内嵌在详情 Modal，host 仍是 Modal。

### 4.4 Tabs

- 一个 `Tabs`，`variant: "mode" | "detail"`；`items/active/onChange`；权限条件用 items 过滤。
- `mode`：借款（记录/借还人）、发票（类别）迁移；`detail`：客户详情 4 tab、记录详情迁移。
- 替换 `.invoice-tabs`/`.record-tabs`/`.borrowing-tabs` 三套自造页签；页签行紧跟标题/工具行，内容区不再是第二套页面骨架。

### 4.5 表单与页签内联

- 按实体类型，不按页面：主数据表单内联在页面/页签（借还人样板）；交易表单用 Modal（登记/审批/付款/退款/作废）。
- 客户退款的交易表单内嵌在详情 Modal，host 仍是 Modal；不因此新增第二种表单模式。
- 主数据内联不取代交易 Modal；交易 Modal 不用于名册/目录编辑。

### 4.6 其他公共件

- `PageSearch`、`Pagination`、`EmptyState`、`ToolbarClear`、`ToolbarExport` 沿用；按钮白名单 `primary-btn`/`secondary-btn`/`text-btn`/`icon-btn`，禁止 `.btn*`；按钮外观只在 `styles.css`/`ui-ux-overrides.css`。
- 导出/清筛选在工具槽右侧；分页在内容底部；统计条在工具槽下、表格上。

## 5. 交互规则

- **工具槽排布**：`inline`（轻页）与 `dedicated-row`（重页）按页声明；同一页不得两套全局筛选；760 折行，不横向滚动。
- **搜索/筛选**：输入 200ms 防抖；清除筛选用 `ToolbarClear`；空结果用 `EmptyState`；不把筛选塞进弹窗。
- **分页**：`Pagination`；列表页必需；导出不受分页影响（导出当前筛选全集）。
- **Modal**：打开时焦点入内、escape 关闭、关闭回焦；提交中禁用关闭/主按钮；错误留在表单内；不叠加两个 Modal（除详情内的交易表单，host 仍一个）。
- **Tabs**：切换保留筛选？按页：mode tabs 切数据集，detail tabs 保页内状态；URL 不要求同步。
- **空/加载/错误/保存**：空态 `EmptyState`；错误 `.inline-alert`；加载骨架；保存按钮 `saving` 文案；不新增 toast 体系。
- **移动 760**：工具槽折行；表格横向滚动或卡片准入；Modal 全屏；登录独立；不依赖 hover。
- **打印/登录**：打印只令牌统一；登录独立骨架；均不承诺与页面同基线。
- **可访问性/测试**：`section` aria-label、`role=row/cell`、`aria-sort`、按钮 name 保持；E2E 选择器默认不变，例外逐页写票。

## 6. 验收线

### 6.1 三层

1. **机器门禁**：`npm run gate`（lint/tsc/unit/size/boundaries/check-ui）+ UI 视觉测试；新/改动页零新增，存量按账本只降不升。
2. **截图审阅**：232 桌面 5 页 + 移动 5 页；超阈值/高风险页由用户确认；预期差异先声明。
3. **E2E**：`npm run test:e2e` 全绿；不并入 `gate`。

### 6.2 check-ui 目标

- 扩到拦裸 hex / `rgb()` / 任意 px（新/改动文件零新增）；`.btn*`/`.ledger-*`/h1/page-header 继续拦。
- 存量豁免账本：`docs/ui-baseline/check-ui-ledger.md`；字段 `file | rule | count | allowance | owner | ticket | updated`；只降不升；新文件不得入账本。
- 当前脚本只拦 `.btn`/`.ledger-`/h1/page-header/清除筛选；扩展在批次 0；本文件定义格式，不实施。

### 6.3 视觉

- 232 Linux + 仓库 Playwright Chromium + 1440×960；`tests/e2e/ui-visual.spec.ts`，5 页 overview/funds-accounts/invoice-ledger/inventory/borrowing；`maxDiffPixelRatio: 0.001`、`threshold: 0.2`；主容器几何指纹（`section.panel`、`.page-toolbar`/`.page-tools`、`.record-summary`、`.records-table`、`table`、`.dashboard-pagination`）>1px 转人工。
- 基线 `docs/ui-baseline/*.png`；`snapshotPathTemplate` 指向；actual/diff 放 `test-results/ui-visual/`（忽略）；`docs/ui-baseline/diff-notes.md` 记录预期差异（日期/批次/页面/区域/基线/实际/diff/几何/原因/审阅人/结论/基线更新/票）。
- 高风险页：资金账户、发票台账、库存、借款；不自动通过；未声明 diff 零容忍；已批准并更新基线不算失败。
- 760：5 页 760×960 基线，单独 snapshot 后缀/项目；760 基线未建前不删 760 移动部分。

### 6.4 当前基线

- 基线 commit `d12d500`（42 files/+811/−539），232 `xinke-oa` gate 通过：lint 0/142、tsc 0、unit 173/936、size 278、boundaries 262、check-ui；E2E 待 Playwright chromium 装好后跑。
- 5 页桌面基线已有；760 基线待建；check-ui 扩展待批次 0；`docs/ui-guidelines.md` 已按本规格重写为常青契约。

## 7. 批次表（#07）

| 批次 | 范围 / 页面单元 | 并行 / 串行 | 验收 |
| --- | --- | --- | --- |
| **0 基础** | tokens 合并/2px/14·16·18；删 `App.css`；check-ui 扩 hex/px；Page·PageTools·Modal·Tabs 落地；760 `content`/`font-size:0` 修复 + 覆盖层 tokenize/去 `!important`；删 `FinanceApprovals`；232 5 页基线 reset | 全串行，只此一次；#08 原型可旁边并行 | 5 页 232 基线 reset 零差异；check-ui 新规则；`gate` + E2E |
| **1 样板三页** | 资金账户（4 视图）、发票台账（5 tab/6 弹窗）、库存（概览/商品/供应商） | 三页并行（FundsAccounts/InvoiceLedger/InventoryPanel CSS 互不重叠）；库存内部串行 | 3 页 0.1%+几何；高风险人工；check-ui 零新增；E2E |
| **2 客户+登录** | 客户列表、客户详情（4 tab）、登录 | 列表→详情串行（ModulePages/styles/record-tabs）；登录同 styles 串行 | 非基线页 check-ui+E2E+人工；客户域高风险人工 |
| **3 列表密集** | 工资、日费用、库存多视图、公司台账（先补根类） | 工资/日费用/公司台账并行；库存多视图串行在库存主视图之后 | 非基线页人工；高风险财务页人工；check-ui+E2E |
| **4 交互重灾** | 零星付款、客户退款、权限三面板、公司信息 | 付款/退款/公司信息并行；权限三面板内部串行 | Modal 行为一致；退款/付款高风险人工；check-ui+E2E |
| **5 统计** | 提醒、利润、供应商三视图、草稿 | 提醒/利润同 dashboard-overrides 串行；供应商/草稿同 InventoryPanel.css 串行；跨文件可并行 | 非基线页人工；check-ui+E2E |
| **6 移动** | 760 迁移 + 760×960 5 页基线 | 全串行（mobile-overrides 共享） | 760 5 页 0.1%+几何；高风险人工；760 基线未建前不删 760 移动部分 |
| **7 打印** | 出库单、工资条 | 两个打印面并行；与工资/库存一起验收 | 人工核对；无基线；打印面不承诺同令牌 |

**规则**：批次 0 串行在前；并行按 CSS/JSX 文件，不按页型；移动拆两段（760 内容/去 important 在 0，迁移/基线在 6）；打印独立在 7；#08 原型是并行轨道、不动生产；每批 `gate` + `test:e2e` + 视觉。

## 8. 例外清单

| 页/面 | 偏离 | 理由 | 处理 |
| --- | --- | --- | --- |
| 仪表盘 | 无 panel/records/pagination；折叠段 | 统计页 | 类型 `dashboard`，非例外 |
| 登录 | 独立骨架、不进 `.app-shell` | 无导航 | 类型 `login`，单独移动块 |
| 打印 | 两套文档、无基线 | 打印入口 | 类型 `print`，批次 7 |
| 客户详情 | 无 summary；4 tab | 详情页 | 类型 `detail`，允许无 summary |
| 权限三面板 | 3 个面板同页 | 既有信息架构 | 同类型偏离，批次 4 内部串行 |
| 库存 10+ 视图 | 同 `inventory-page` 多视图 | 库存域 | `list` 变体，批次 1/3 串行 |
| 客户退款 | 详情 Modal 内嵌交易表单 | 交易表单 host | host 仍 Modal；不新增模式 |
| 2 个空钩子 | `.company-expenses-page`/`.customer-refund-page` 无定义 | bug | 批次 0 补根类，不列例外 |

**规则**：例外只列同类型偏离；每条要有理由和票号；不做静默例外；新例外先写票再写代码。

## 9. 开放问题与风险

- **check-ui 账本**：`check-ui-ledger.md` 的字段/格式已定（6.2），脚本读取与豁免逻辑在批次 0 实现；当前脚本未扩展。
- **760 基线**：5 页 760×960 基线未建；未建前不删 760 移动部分。
- **E2E**：232 的 Playwright `chromium_headless_shell-1243` 未装好；#04 e2e 待跑；不影响本规格冻结。
- **批次 0 组件**：`Page`/`PageTools`/`Modal`/`Tabs` 尚未落地；本规格定义契约，代码在批次 0。
- **并发改动**：工作区可能被并发 #09/funds 批改动；执行前重读 `git status`；本规格只读规划，不覆盖。
- **旧文档**：`docs/ui-token-*` 是历史溯源，不作为目标；`docs/ui-guidelines.md` 已重写为契约。
- **死代码**：`FinanceApprovals` 删除在批次 0；`App.css` 删除在批次 0；权限 3 类只存在于 `App.css`，删除前确认线上是否使用（当前无入口）。
- **`--ui-danger`**：双重定义已记；实施时先修 tokens，再删 `App.css`。
- **风险**：跨平台字体/抗锯齿导致 232 基线漂移；32 页/9 槽/3 overlay 的迁移范围；不强制 DataTable 的例外可能被滥用；卡片准入需要审阅。

## 10. 引用与术语

### 10.1 票与笔记

- 地图：[map.md](../.scratch/ui-unification/map.md)；票 #01–#13 在 `../.scratch/ui-unification/issues/`。
- 盘点：[research/02](../.scratch/ui-unification/research/02-page-patterns-and-debt.md)；原型：[prototype/README.md](../.scratch/ui-unification/prototype/README.md)。
- 验收：#01 验收线、#11 截图阈值、#07 批次、#06 令牌、#12 移动、#13 组件、#03 目标形态、#05 范围、#09 交付、#08 原型。
- 常青契约：[ui-guidelines.md](ui-guidelines.md)；ADR：[0005](adr/0005-ui-contract-baseline.md)；状态：[current-state.md](current-state.md)。

### 10.2 术语补充

| 术语 | 含义 |
| --- | --- |
| 目标形态 | 五类页面 + 三种交互变体 + 槽位/组件契约；不是一张模板。 |
| dedicated-row | 工具槽在标题下独立一行；重页用。 |
| inline | 工具槽在标题行内；轻页用。 |
| host | 弹窗/表单的承载位置；客户退款 host 仍是详情 Modal。 |
| 零新增 | 新/改动页不新增裸 hex、任意 px、`.btn`、`.ledger-*`、h1。 |
