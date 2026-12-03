# UI 约束（列表页与表单页）

本文件规定页面 UI 的唯一写法。新增页面必须照此写；`scripts/check-ui.mjs` 是可执行版本，`npm run gate` 会跑它，两者必须同一提交修改。

## 1. 设计令牌只有一处

- 令牌全部定义在 `src/tokens.css`：颜色（`--ui-bg`、`--ui-surface`、`--ui-ink`、`--ui-border`、`--ui-brand`、`--ui-danger`、`--ui-warning` 等）、字号（`--ui-font-caption/meta/body/label/title/heading`）、间距（`--ui-space-1..6`）、圆角（`--ui-radius-sm/md/lg/xl`）、阴影（`--ui-shadow-sm/md`）。
- 页面 CSS（`src/components/*.css`）只许引用 `var(--ui-*)`，不得再写裸 hex / `rgb()`；新色值先加进 `tokens.css`。
- 字体只用 `--ui-font-family`（结果为 `'Plus Jakarta Sans', 'DM Sans', system-ui`），不要再引入第二套字体栈。

## 2. 页面骨架固定

列表页/表单页统一为：

```
<section class="inventory-page 页面名">          // aria-label 用页面名，供测试与读屏定位
  <p class="inline-alert">…</p>                  // 可选：页面级错误
  <div class="panel">
    <div class="page-toolbar">                     // 工具条：左侧筛选、右侧动作
      <div class="toolbar-filters">…</div>
      <div class="toolbar-actions">…</div>
    </div>
    <div class="record-summary">…</div>            // 可选：统计条（只有一项时不用）
    <div class="records-table">…</div>             // 列表：DataTable 组件
    <div class="dashboard-pagination">…</div>      // 分页：Pagination 组件
  </div>
</section>
```

- 页面标题由顶栏渲染（`src/services/pageTitles.ts`），页面内**不要**再写 `<h1>` 或 `.page-header`。例外只有一处：`.page-toolbar` 里可以用 `<h3>` 标出**当前板块名**（如借款页的 `.borrowing-section-title`），与顶栏标题同名是预期——顶栏答「你在哪」，板块名答「这一块是什么。」
- 板块名的 `<h3>` 只能出现在 `.page-toolbar` 内；页面其他位置的 `<h1>`、`.page-header`、`.page-subtitle`、`.page-error` 一律禁止（`scripts/check-ui.mjs` 会拦）。

## 3. 公共组件（`src/components/ui/`）

| 组件 | 用途 | 关键约束 |
| --- | --- | --- |
| `DataTable` | 列表表格 | `.records-table` + `.record-grid` 网格行；列宽由页面 CSS 用 `gridClassName` 指定；行 `role="row"`、单元格 `role="cell"` |
| `PageToolbar` / `ToolbarFilter` / `PageSearch` | 工具条与筛选 | 与全站 `.page-toolbar`、`.search-wrap` 版式一致 |
| `EmptyState` | 空态 | 用 `.empty`，标题/描述走公共样式 |
| `Pagination` | 分页 | DOM 复用 `.dashboard-pagination`；`Common.tsx` 的 `DashboardPagination` 是它的别名 |

弹窗统一 `Modal` + `div.form-grid` + `div.modal-actions`；`Modal` 的关闭按钮由组件自带。

## 4. 按钮白名单

全站只有四个按钮类，禁止自造 `.btn` / `.btn-primary` / `.btn-ghost` / `.btn-sm`：

| 类 | 场景 |
| --- | --- |
| `primary-btn` | 主操作（保存、提交、新增） |
| `secondary-btn` | 次操作（取消、导出、筛选重置、打开弹窗） |
| `text-btn` | 行内操作（编辑、移除、查看） |
| `icon-btn` | 图标按钮（关闭、上一页/下一页） |

按钮外观只在 `src/styles.css` 定义（`ui-ux-overrides.css` 覆盖配色）；其余 CSS 不得再写按钮样式。

## 5. 列表与统计

- 列表一律用 `.records-table`（外层可滚动）+ `.record-grid`（行）+ `.record-grid-head`（表头）。**不要**用原生 `<table>` 或自造 `.ledger-*` 行布局。
- 表头排序用 `DataTable` 的 `sortable` 与 `.th-sort`，排序状态用 `aria-sort`。
- 统计条用 `.record-summary`（内层 `div` + `span` + `strong`）；行内数值用 `aria-label` 命名字段，测试可直接 `getByLabel`。
- 空态用 `EmptyState`，错误用 `.inline-alert`，不要用其它错误色。

## 6. 守卫与遗留

- `node scripts/check-ui.mjs`：检查 tsx 中的 `.btn`/`.ledger-*`、组件 CSS 中的按钮样式定义，以及 `tokens.css` 必含令牌。
- 遗留：其他页面（`FundsAccounts.css`、`InventoryPanel.css` 等）仍有裸 hex 与自造类，属历史债；新增或改动某个页面时，随之迁到令牌与公共组件，不要求一次性全量重写。
- 已改造样板：借还台账（`BorrowingPage.tsx`、`BorrowingLedger.tsx`、`BorrowerPanel.tsx`）；页签行紧跟顶行，页签内联面板取代弹窗。
