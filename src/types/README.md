# src/types

跨模块共享的类型与类型常量。只放类型，不放运行时逻辑（`check-boundaries` 的 `types-no-runtime` 强制）。

## 文件

- `domain.ts`：核心业务对象（客户、费用、记录、权限、借款人等）。
- `inventory.ts`：库存单据、实际成本、凭证。
- `funds.ts`：资金账户、收付方式。
- `payroll.ts`：工资单与批次。
- `data.ts` 已删除（邮件 UI mock 移入组件）。

## 规则

- 一个类型只在三个以上模块使用时才进 `types/`；否则跟着所属模块走。
- 类型名即领域名，避免 `Item`、`Data`、`Info` 这类泛名（仓库内已有 `RecordItem`、`RecordData` 的历史包袱，新类型不要复制）。
- 新增文件在 `docs/README.md` 登记。
