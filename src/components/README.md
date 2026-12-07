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

## 新增一个组件前

1. 先查 `ui/` 是否已有同类件；
2. 再查同领域是否已有可扩展的组件，而不是新建重复件；
3. 需要状态时经 `useAppState` 取，不在组件里持有全局集合。
