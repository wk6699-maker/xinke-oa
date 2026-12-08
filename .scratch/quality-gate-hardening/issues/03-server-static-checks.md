# 03: 服务端接入类型检查与 ESLint

Type: work
Status: resolved
Blocked by: 01, 02
Close reason: `tsc -p tsconfig.server.json`（allowJs + checkJs + 非严格）与 ESLint 服务端段（`no-undef: error`）双线接入，`package.json` 的 `gate` 链已含 `typecheck:server`。反向验证：注入未导入调用 → `server/handlers/auth.mjs(116,9): error TS2304: Cannot find name 'notImportedFunction'.`；删 `readJsonBody` 导入 → ESLint 报三处 `'readJsonBody' is not defined no-undef` 且 tsc 报同三行 TS2304。票面写「5 个既有错误」，实测只有 4 个——是拆票时的估计偏差，不是边界重叠。以 HEAD（`e1dd14b`）代码跑本票新增的 `tsconfig.server.json`，逐字输出 4 个：`server/daily-expense-payments.mjs(37,42) TS2365`、`server/router.mjs(67,82) TS2554`、`server/uploads.mjs(75,29) TS2538`、`server/uploads.mjs(76,79) TS2345`，即 3 个类型标注 + 1 个路由表多传依赖参数，**4 个全部由本票消解，一个不少**。（已排除其他开关口径：开 `noUnusedParameters` 得 24 个、`noUnusedLocals` 得 34 个、`strict` 得 58 个，均非 5。）本票附带成果：接入 ESLint 服务端段后，一开灯就照出 8 条既有 `no-unused-vars` 死代码（7 条由本票清除：`funds-history.mjs:253` 的 `posted`、`funds-ledger.mjs:177` 的 `correctionPermissions` 块、`inventory.mjs` 的 `legacyInvoiceModel` 导入 / `approvedExecution` Symbol / `prefix` 变量 / `inventoryCommand` 的 `execution` 形参、`uploads.mjs` 的 `mime` 形参；第 8 条 `server.mjs:26` 的 `send` 导入被票 02 覆盖）。这 8 条是本票「为什么要接入检查」的直接证据。已知遗留：`no-unused-vars` 三段均为 `warn`，不改变 ESLint 退出码。本票落地时实测 0 warning，但这是当前状态而非机制保证——新增死代码不会让 gate 变红。若要变成防线，需把三段同时提到 `error`，注意三段规则名不同：src（`:59`）与 tests（`:115`）是 `@typescript-eslint/no-unused-vars`，server（`:182`）是核心 `no-unused-vars`；只改名字最像的那条会让 src/tests 仍停在 warn，防线只补三分之一。且必须在 0 warning 时一次完成，单独提级会让 gate 直接红。

## What to build

服务端代码此前不在任何静态检查范围内，导致一个「调用未导入函数」的缺陷存活 8 天而门禁全程绿灯。本票把服务端纳入两重检查：类型检查（非严格模式，覆盖未定义标识符、参数个数不符、明显类型冲突三类信号）与 ESLint（`no-undef` 设为 error，未使用变量设为 warn）。

同时必须删除配置顶部那条错误注释——它声称服务端「已由行数检查与边界检查脚本覆盖」，实际这两个脚本一个只查行数、一个只管 import 方向，都不检查未定义标识符。只补检查不删注释，等于留着下一次误判的种子。

并消除门禁脚本里 `tsc -b` 的两处重复定义：改为调用已有的类型检查脚本，避免「改一处忘另一处」。

## Acceptance criteria

- [x] 新增服务端类型检查配置，非严格模式，覆盖服务端目录、服务端入口与共享目录
- [x] 类型检查报告的既有错误全部消除（实测 4 个：3 个是类型标注，1 个是路由表多传了依赖参数；票面原写「5 个」是拆票时的估计偏差，见 Close reason）
- [x] 新增 `typecheck:server` 脚本
- [x] 门禁内联的 `tsc -b` 改为调用已有的 `typecheck` 脚本，重复定义消除，门禁语义不变
- [x] ESLint 新增服务端配置段，覆盖服务端目录、服务端入口与共享目录，配 node 全局变量与 ESM 源类型
- [x] `no-undef` 为 error，未使用变量为 warn，且解构省略模式不产生误报
- [x] 配置顶部那条「已由其他脚本覆盖」的错误注释被删除，改为如实描述两个脚本的实际覆盖面
- [x] 模块边界文档中「ESLint 暂不覆盖服务端」的裁决更新为「已覆盖」并注明解锁依据，且与边界检查脚本同一提交
- [x] 服务端 ESLint 结果为 0 error
- [x] 反向验证：临时删掉重置密码处理器中的某个导入，门禁必须变红
- [x] 门禁全绿
