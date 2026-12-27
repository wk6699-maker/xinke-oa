# shared

双端共享的纯逻辑：前端（`src/`）与服务端（`server/`）都要用、且不依赖任何一端运行时的计算与常量表。典型内容是权限清单、单据口径、合计与分摊、导入导出列定义。

## 文件

每个模块两份文件，同名不同后缀，必须成对：

- `<name>.mjs`：实现，真源。
- `<name>.d.mts`：手写类型声明，给 TypeScript 侧（前端与 `tsc`）用。

现有 11 组：

- `daily-expense-model`：日常费用的修订指纹。
- `funds-permissions`：资金板块的分区权限清单与升级逻辑。
- `inventory-permissions`：库存的细粒度权限树、层级与判定（本目录最大的一份）。
- `invoice-ledger`：发票权限清单、类型、必填项与各类合计。
- `invoice-model`：发票模型 v2——需求判定、最小单位换算、旧模型投影与分摊审计。
- `invoice-registry-view`：发票登记的只读视图，旧条目保持权威、原生分摊只投影不回写。**这份没有 `.d.mts`**（现存缺口，新增模块不要照抄）。
- `invoice-migration-audit`：发票迁移的只读体检，不写业务数据。
- `product-import`：商品导入的列定义与导入计划。
- `payment-status`：付款状态由明细派生——工资记录级三态与日常费用三态共用一份实现，服务端与前端不各算一遍。
- `product-scan`：扫码值匹配商品与序列号设备。
- `state-modules`：可按模块级 `PUT /api/state/<moduleKey>` 单独提交的数组型集合键清单（前端写回与后端模块白名单共用一份）。

## 规则

- 不得依赖 `src/` 或 `server/`（`shared-pure`，`scripts/check-boundaries.mjs` 强制）。`.mjs` 里出现任何一端的 import 都是缺陷。
- 唯一的例外是 `.d.mts` 里的 **type-only** 回指：声明文件可以 `import type` 取 `src/types/` 的领域类型，因为类型在编译后不存在、不产生运行时依赖。现有 4 处：3 条 `import type` 语句（`daily-expense-model.d.mts`、`invoice-ledger.d.mts`、`invoice-model.d.mts` 各一条）加 1 处内联 `import('../src/types/inventory')` 类型引用（同在 `invoice-model.d.mts`）。`.mjs` 实现里没有这个例外。
- 不加运行时依赖，不碰 `window` / `document` / `process` / `node:*`——两端都要能直接跑。
- 一个模块一个关注点，导出函数保持纯：吃数据、返数据，不读环境、不发请求、不写存储。
- 新增模块两份文件一起提交；`.d.mts` 与 `.mjs` 的导出名必须一致。
- 新增文件在 `docs/README.md` 登记。
- 完整的分层与 import 方向见 `docs/module-boundaries.md` 的「服务端层」一节（`shared/` 是其中的第 0 层）。

## 为什么不开严格模式

本目录目前不在任何 `tsconfig` 的 `include` 里（`tsconfig.json` 只含 `src` 且 `allowJs: false`），所以现在等于零类型检查。要补的是一份**非严格**的服务端侧配置，覆盖 `server/`、`server.mjs` 与本目录——理由：

- 非严格模式已经能抓住真正致命的那一类信号：**调用未导入的标识符**、参数个数不符、明显的类型冲突。曾有一个「调用未导入函数」的缺陷在门禁全绿下存活 8 天，正是这类信号，而它不需要严格模式就能被报出来。
- 严格模式要成立，得先给每个 `.mjs` 补 JSDoc 类型标注、并把 8 份手写 `.d.mts` 与实现逐一对齐。这是独立工作量，塞进同一刀会把真实修复淹没在标注噪声里，也让「这一刀到底改了什么」不可审查。

所以顺序是：先接入非严格检查把真问题抓出来，严格模式的类型收敛作为后续独立票。落地进度见票 03（`typecheck:server`）。
