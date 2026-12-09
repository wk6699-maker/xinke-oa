# UI 契约（常青）

本文件是常青契约：写页面/组件先照这里；计划、批次、例外与验收细节见 [ui-unification-spec.md](ui-unification-spec.md)，三条不可逆决策见 [ADR 0005](adr/0005-ui-contract-baseline.md)。本文件不描述「当前代码全都这样」——存量按批次迁移，新增/改动按本契约。

## 1. 令牌

- 唯一来源 `src/tokens.css`；不新建第二套令牌文件。颜色、字号、间距、圆角、阴影都从这里取。
- 页面 CSS 只写 `var(--ui-*)`；新色值先加 `tokens.css`；禁止裸 hex / `rgb()`（新/改动页零新增）。
- 颜色：`--ui-danger` 使用 `#dc2626` 族；`--ui-danger-soft`/`--ui-danger-border` 与 danger 同族；不再使用 `#b84e4e`。`--ui-primary` 必须有定义，不靠 fallback。`--ui-radius-lg/xl` 不留闲置声明。
- 间距：2px 基准 `--ui-space-1..10 = 2/4/6/8/10/12/14/16/20/24`。1px 边框与 760 断点数值是白名单，不进阶梯。
- 字号：10/11/12/13/14/15/16/18/21；12→body、11→meta、10→caption/label；不新增任意字号。
- 字体只用 `--ui-font-family`。

## 2. 页面类型与骨架

五类页面：`list`、`detail`、`dashboard`、`login`、`print`；第二轴 `plain`/`modal`/`inline`。`inventory` 多视图是 `list` 变体，权限三面板是 `list` 的例外。

```
<section class="inventory-page 页面名">     // 唯一根类；aria-label 用页面名
  <p class="inline-alert">…</p>              // 可选：页面级错误
  <div class="panel">
    <!-- 工具槽在顶栏 #page-tools；不在 panel 内 -->
    <div class="record-summary">…</div>       // 可选；只有一项时不用
    <div class="records-table">…</div>        // 列表/详情内容
    <div class="dashboard-pagination">…</div> // 列表分页
  </div>
</section>
```

- 页面标题由顶栏 + `pageTitles.ts` 渲染；页内禁 `<h1>`/`.page-header`/`.page-subtitle`/`.page-error`。板块名 `<h3>` 只允许在工具槽行，与顶栏标题同名是预期。
- 工具槽：`#page-tools` 只定槽位；排布按页声明 `layout: "inline" | "dedicated-row"`。轻页 inline、重页（资金/发票/库存多筛选）dedicated-row；不在 panel 内再放全局筛选。
- `record-summary` 可选；`detail` 可无 summary；`dashboard` 用折叠段；`login`/`print` 独立骨架。
- 2 个空钩子（`.company-expenses-page`、`.customer-refund-page`）先补根类，不新造第 9 种根类。

## 3. 组件

### 3.1 表格与列表

| 形态 | 用在哪 | 规则 |
| --- | --- | --- |
| 原生 `<table>` | 复杂列表（行合并/合计/嵌套/打印/导出） | 默认标准；不强制迁 DataTable |
| `DataTable` | 简单可排序列表 | `columns: key/label/sortable` + `renderCell`；不扩列宽/行合并 |
| `.record-grid` | 详情只读 | 不替代列表表格 |
| `<dl>` | 统计 | 不用表格 |
| 卡片 | 实体 ≤20、字段少、状态强视觉 | 账户管理准入样例；默认表格，卡片不扩散 |

- 空态 `EmptyState`；错误 `.inline-alert`；分页 `Pagination`；导出/清筛选 `ToolbarExport`/`ToolbarClear`。
- 表头排序 `sortable` + `aria-sort`；列宽用 `gridClassName`。

### 3.2 Modal 与 Tabs

- 一个 `Modal`，`size: "sm" | "md" | "lg"`；表单/确认/详情都用它；不新增 Drawer；`.inventory-overlay`/`.confirm-modal` 并入。
- 表单用 `div.form-grid` + `div.modal-actions`；焦点/escape/滚动锁定由组件。
- 发票 4 host：详情 `lg`（含 3 段/变更记录页签）、作废红冲 `sm`、登记分配 `md`、核实 `sm`；添加供应商并入供应商页内联；变更记录进详情页签。
- 一个 `Tabs`，`variant: "mode" | "detail"`；`items/active/onChange`；替换 `.invoice-tabs`/`.record-tabs`/`.borrowing-tabs`。

### 3.3 表单

- 主数据（名册/目录/账户）表单内联在页面/页签；交易表单（登记/审批/付款/退款/作废）用 Modal。
- 客户退款详情 `lg`；交易表单内嵌在详情 Modal，host 仍是 Modal。
- 按钮白名单：`primary-btn`/`secondary-btn`/`text-btn`/`icon-btn`；禁止 `.btn*`；外观只在 `styles.css`/`ui-ux-overrides.css`。

## 4. 交互

- 工具槽 inline/dedicated-row 按页声明；同一页不叠两套全局筛选；760 折行不横滚。
- 搜索 200ms 防抖；清除筛选用 `ToolbarClear`；空结果 `EmptyState`；筛选不进弹窗。
- 分页 `Pagination`；导出当前筛选全集，不受分页影响。
- Modal 打开焦点入内、escape 关闭、关闭回焦；提交中禁用关闭/主按钮；不叠两个 Modal（详情内交易表单 host 仍一个）。
- `mode` tabs 切数据集，`detail` tabs 保页内状态；不要求 URL 同步。
- 空/加载/错误/保存：`EmptyState` / 骨架 / `.inline-alert` / 保存文案；不新增 toast 体系。
- 移动 760：工具槽折行、表格横滚或卡片准入、Modal 全屏、登录独立、不依赖 hover。
- 打印只令牌统一；登录独立骨架；均不承诺与页面同基线。
- 保持 `section` aria-label、`role=row/cell`、`aria-sort`、按钮 name；E2E 选择器默认不变，例外逐页写票。

## 5. 验收与守卫

- `npm run gate`：lint/tsc/unit/size/boundaries/check-ui；类型检查用 `tsc -b`（同时覆盖 `src/` 与 `vite.config.ts`）；新/改动页零新增，存量按账本只降不升。
- `check-ui` 目标：拦裸 hex/`rgb()`/任意 px、`.btn*`、`.ledger-*`、h1/page-header；存量豁免账本 `docs/ui-baseline/check-ui-ledger.md`（`file | rule | count | allowance | owner | ticket | updated`），只降不升；新文件不得入账本。当前脚本只拦 `.btn`/`.ledger-`/h1/page-header/清除筛选，扩展在批次 0。
- 视觉：232 Linux + Chromium + 1440×960；5 页 `toHaveScreenshot`，0.1% + 几何指纹；760×960 5 页单独基线；actual/diff 进 `test-results/ui-visual/`；预期差异记 `docs/ui-baseline/diff-notes.md`。
- 高风险页（资金/发票/库存/借款）不自动通过；未声明 diff 零容忍；已批准并更新基线不算失败。
- E2E：`npm run test:e2e` 全绿；不并入 `gate`。

## 6. 遗留与批次

- 当前不是全站已迁移：8 种根类、`DataTable` 仅借款、原生 table 17 页、3 套 overlay、3 套 tabs、`App.css` 仍存在、`mobile-overrides.css` 0 令牌。
- 迁移按 [ui-unification-spec.md](ui-unification-spec.md) 第 7 章 8 批：批次 0（tokens/删 App.css/check-ui/Page·PageTools·Modal·Tabs/760 内容/删审批/5 页基线）串行在前；并行按 CSS/JSX 文件，不按页型；移动批 6、打印批 7。
- 新/改动页现在就要按本契约；存量页面改到它时顺手迁，不要求一次全量重写。

## 7. 例外

- 仪表盘无 panel/records/pagination；登录独立骨架；打印两套文档；客户详情可无 summary；权限三面板同页；库存多视图同根类；客户退款详情内嵌交易表单。
- **打印文档模板可自带 `<h1>`**（`src/services/dispatchPrint.ts`、`src/services/payrollPayslip.ts`）：打印件上的单据标题不是工作台列表页标题，`check-ui` 拦的是后者。逐个文件登记进 `H1_EXEMPT` 白名单，不是整目录放行。理由见 #10。
- 例外只列同类型偏离；每条要有理由和票号；不做静默例外；新例外先写票再写代码。
