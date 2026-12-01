# src/hooks

React 状态与生命周期逻辑。不得 import `src/components`（`layer-direction` 强制）。

## 现有

- `useAppState`：全局状态注册表，集合读写的唯一入口（202 个 state 收在这里）。
- `useServerSync`：服务端状态同步、冲突合并与离线队列。
- `useNavigationHistory`：页面栈与浏览器前进后退。
- `usePermissionModule`：权限判定（视图/命令/字段）。
- `useRecordDomain`：记录类页面的领域状态与命令。
- `useClientOperations`：客户增删与级联。

## 规则

- 一个 hook 一个关注点；跨 hook 共享数据经 `useAppState`，不要共享 ref 或闭包。
- 新增 hook 在 `docs/README.md` 登记；文件头写一句用途。
- hook 里的 `useEffect` 依赖数组必须完整，`react-hooks/exhaustive-deps` 是门禁规则。
