# src/services

无 UI 的领域逻辑：查询、计算、命令封装、持久化辅助、权限判定。

## 规则

- 不得 import `src/components` 或 `App.tsx`（`scripts/check-boundaries.mjs` 的 `layer-direction` 强制）。
- 纯函数优先；副作用集中在 `apiFetch` 调用与存储读写两处，别在纯计算里夹 `fetch`。
- 一个文件一个关注点，导出函数写一句 JSDoc：做什么、什么时候用。
- 新增文件在 `docs/README.md` 登记。

## 分层

`shared` < `types` < `services` < `hooks` < `components` < `App`。services 可以依赖 types 与 shared，反之不行。

## 命名

- `*Query`：列表筛选、排序、分页、汇总（纯函数，吃数据返回数据）。
- `*Command` / `*Api`：服务端命令与请求封装，负责版本与错误。
- `*Registry` / `*State`：状态注册表与快照。
