# server

Node ESM 的 HTTP 服务端：路由装配、HTTP 处理器、领域命令与共享设施。双端共享的纯逻辑不在这里，在 `shared/`。

## 目录

- `handlers/`：HTTP 处理器。一个资源（或一组同前缀路由）一个文件，只做「读请求 → 取会话与权限 → 调 `deps` → 写响应」，不含业务计算。
- 根级 `server/*.mjs` 分两类：**领域命令**按业务命名（`inventory.mjs`、`funds-*.mjs`、`invoice-*.mjs`、`payroll.mjs`、`borrowing.mjs`、`customer-*.mjs` 等），**共享设施**是横切件（`router.mjs`、`http.mjs`、`access.mjs`、`session.mjs`、`config.mjs`、`static.mjs`、`uploads.mjs`、`passwords.mjs`、`record-numbering.mjs`、`record-operators.mjs`）。
- 入口是仓库根的 `server.mjs`，不在本目录：只做装配——读配置、建 HTTP 入口、拼路由表、注入 `deps`、启动与关闭，不含业务分支。

## 规则

- 不得 import 服务端入口 `server.mjs`（`server-no-entry-cycle`，反向依赖会成环）。需要入口提供的能力，经 `deps` 注入。
- 一切副作用经 `deps` 注入：处理器不自己读环境变量、不自己建数据库连接、不自己发邮件。这是服务端可测性的来源——测试可以直接塞假的 `deps`，不必起进程。
- 权限守卫失败时抛 `FORBIDDEN`；处理器捕获后翻译成状态码——未登录走 `sendUnauthorized`，`FORBIDDEN` 走 403，其余错误 400，存储不可用 503。别让异常穿出处理器。守卫该用哪个前缀、哪一层能用，见 `docs/module-boundaries.md` 的「跨层命名约定」。
- 一个文件一个关注点；领域模块之间允许互相 import，但不要成环。
- 完整的分层与 import 方向见 `docs/module-boundaries.md` 的「服务端层」一节；本文件只写本层要记住的那几条，边界表的真源在那边。
- 新增文件在 `docs/README.md` 登记。

## 新增一个处理器

1. 在 `server/handlers/` 新建文件（或复用同资源文件），写 `function handleXxx(req, res, deps)`（前缀形状见 `docs/module-boundaries.md` 的「跨层命名约定」），文件末尾 `export { handleXxx }`——本目录 14 个文件全部是这种「文件内声明 + 末尾统一导出」的写法，别混用行内 `export`。
2. 在 `server/router.mjs` 的 `buildRoutes()` 里加一条 `{ method, path | paths | prefix | pattern, handler }`。处理器不需要 `pathname` / `match` 时用现成的 `pay()` 包装，别手写一遍箭头函数。
3. 处理器需要的领域能力从 `deps` 解构；`deps` 由 `server.mjs` 的 `createRouter({...})` 注入，所以新增依赖要同时改 `server.mjs`。
4. 跑 `npm run gate`。

## 命名

**跨层命名一律不在本文件复述**，真源在 `docs/module-boundaries.md` 的「跨层命名约定」一节——同一规则两处各写一份就会分叉。本文件只写本层内部的事：

- 目录归属：处理器进 `handlers/`，领域命令与共享设施留在根级。
- 文件命名跟职责走：领域模块用领域名（`inventory.mjs`、`payroll.mjs`），共享设施用职责名（`http.mjs`、`session.mjs`、`uploads.mjs`）。
