# src/components

界面组件。一个组件一个文件；`ui/` 下是跨页公共件，其余按业务命名。

## 规则

- 业务组件只吃 props，不直接读 `localStorage`、不直接 `fetch`；数据与副作用走 `hooks` / `services`。
- 跨页使用的表格、分页、空态、工具栏必须用 `components/ui/`（`DataTable`、`Pagination`、`EmptyState`、`PageToolbar`、`PageSearch`），不再自造列表类；`scripts/check-ui.mjs` 强制。
- 新增组件在 `docs/README.md` 登记；文件头写一句「这个组件做什么、什么时候用」。
- 超过 1200 行必须拆（`scripts/check-size.mjs` 强制）；`App.tsx` 例外，目标是 3000 行。

## 目录

- `ui/`：公共件，统一从 `ui/index.ts` 导出。
- 其他：按领域命名——`Customer*`（客户与费用）、`Funds*`（资金与核实）、`Inventory*`（库存）、`Borrowing*`（借款还款）、`Payroll*`（工资）。

## 目录归属

根级现在是平铺的（81 个 `.tsx` + 14 个 `.css`），业务页面与通用件平级，新增组件看不出该放哪。按「这个组件被谁用」定归属：

| 类别 | 归到 | 判据 | 现有例子 |
|---|---|---|---|
| 整页视图 | `pages/` | 一个组件撑满整个页面内容区，接收 `ctx` 自行判断权限与空态 | `DashboardView`、`InventoryView`、`PayrollView`（现 15 个） |
| 页内区块与可复用业务面板 | 根级，按领域命名 | 被一个以上页面复用的业务片段，带业务语义 | `CustomerInfoTab`、`FundsHistory`、`InventoryPanel`、`BorrowingLedger` |
| 弹窗 | `modals/` | 以遮罩层覆盖当前页、需要显式关闭 | `CostEditModal`、`RootModals` |
| 无业务语义的基础件 | `ui/` | 不知道「客户」「库存」是什么，只认数据与回调 | `DataTable`、`Pagination`、`EmptyState`、`PageToolbar`、`PageSearch` |
| 跨页复用的复合组件 | 根级（暂留） | 由多个基础件拼成、但仍不含具体业务规则 | `RecordFilter`、`FinancialToolbar`、`PageAssembly` |

判据只有一条：**先问「谁用它」，再问「它懂不懂业务」**。只被一页用的放 `pages/` 里，被多页复用的提到根级，不懂业务的沉到 `ui/`。

## 本轮不迁移

上表是**目标结构**，不是现状。本轮不移动任何组件文件——根级 81 个 `.tsx` 一个都不动。

理由：81 个文件的批量移动会产生一个几千行的纯 rename diff，和并行的安全修复（登录防暴破、密钥 fail-fast）混在同一条历史里，`git log`/`git blame` 与 code review 都会被淹没——改动看起来很大，实际一行逻辑没变，真出问题时也定位不到是哪一刀引入的。所以迁移按文件逐批进行：每批一个目录、一个独立提交、门禁全绿，批与批之间不夹带逻辑改动。

在此之前，新增组件**按上表选目录**，不再往根级加新文件；已经平铺的文件原地不动，等各自那一批。

## 新增一个组件前

1. 先查 `ui/` 是否已有同类件；
2. 再查同领域是否已有可扩展的组件，而不是新建重复件；
3. 需要状态时经 `useAppState` 取，不在组件里持有全局集合。
