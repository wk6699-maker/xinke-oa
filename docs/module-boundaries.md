# 模块分层与 import 边界

> 本文件是分层规则的唯一真源；`scripts/check-boundaries.mjs` 是它的可执行版本。
> 改规则必须同时改这两处、同一提交；只改一处视为未完成。
> 本文术语取自 `GLOSSARY.md`，不新造同义词。

## 为什么这样分（第一性原理）

分层只回答一个问题：**一条依赖允许指向哪个方向**。

方向单一时，改一个文件的影响面可以算清；方向混乱时，任何改动都可能牵动全站。所以这里不按「行数」「页面」或「业务模块」切分，而按「依赖能指向谁」切分：越内层，越不知道外层的存在。

一条硬规则就够了：**只能指向更内层，不能指向更外层；同层同目录允许。**

## 前端层级（数字越小越内层）

| 层 | 目录 | 职责 | 允许 import |
|---|---|---|---|
| 0 | `shared/` | 双端共享的纯逻辑（`.mjs` + `.d.mts` 成对） | 自身、裸模块 |
| 1 | `src/types/` | 领域类型（客户、费用单据、回款、客户成本、供应商、库存） | 自身、`shared/` |
| 2 | `src/services/` | 纯计算与传输：费用结算、库存成本与流水、报表口径、`apiFetch`、附件 URL | `types`、`shared/`、自身 |
| 3 | `src/hooks/` | 状态与副作用：读写 state、服务端同步、权限判断、导航历史 | `services`、`types`、`shared/`、自身 |
| 4 | `src/components/` | 展示组件与页面壳（含 `ModulePages.tsx`） | `hooks`、`services`、`types`、`shared/`、自身 |
| 5 | `src/App.tsx`、`src/main.tsx` | 组装与入口 | 任何层 |

允许的典型方向（现状均已成立）：`components → services/types/hooks`、`hooks → services/types`、`services → types`、`types → shared`。

禁止的方向（会被脚本拒绝，规则 id `layer-direction`）：

- `src/services/*` 依赖 `src/components/*` 或 `src/hooks/*`
- `src/hooks/*` 依赖 `src/components/*`
- `src/components/*` 依赖 `src/App`
- `src/types/*` 依赖 `services/hooks/components`
- 任何 `src/*` 依赖 `src/` 根（根只允许 `App.tsx`、`main.tsx`；被它们依赖不算越层）

一句话违反示例（用于验证脚本确实在工作）：在 `src/services/` 新建一个文件写
`import { AttachmentPanel } from "../components/AttachmentPanel"`，
`node scripts/check-boundaries.mjs` 会以 `layer-direction` 退出 1。

## 服务端层

| 层 | 位置 | 职责 | 约束 |
|---|---|---|---|
| 装配（2） | `server.mjs` | 读配置、建 HTTP 入口、路由表、中间件、启动与关闭 | 只做装配，不含业务分支 |
| 领域（1） | `server/*.mjs` | handler、库存、资金、报表、邮件、上传 | 不得 import `server.mjs`（`server-no-entry-cycle`） |
| 共享（0） | `shared/` | 双端纯逻辑 | 不得依赖 `src/` 或 `server/`（`shared-pure`） |

`server.mjs` 与 `server/` 不得依赖 `src/`（`server-no-src`）。领域模块之间允许互相 import，但成环仍会在 `#09` 拆分时作为缺陷处理。

## 已裁决事项

- **path alias：不引入（已否决，可恢复）**。理由：`#04` 会移动 482 行、`#09` 会外提约 780 行 handler，此时重写别名会把真实改动淹没在无关 import 噪声里；收益要到深目录出现后才成立。等两刀落完，由新票复议。
- **ESLint 暂不覆盖 `server/*.mjs`**。理由：无类型、`js.configs.recommended` 会产生大量 `no-undef` 噪声；server 侧由 `check-size` 与 `check-boundaries` 管。要恢复，需要先配 `globals.node` 与一批评规则，属独立票。
- **单文件上限 1200 行**，两处豁免只降不升：`src/App.tsx`（目标「App.tsx 第一刀」）、`server.mjs`（目标「server.mjs 第一刀」）。低于基线会提示把基线改成新值。

## 怎么验证

```powershell
node scripts/check-boundaries.mjs   # 层级全序
node scripts/check-size.mjs         # 单文件上限
node node_modules/eslint/bin/eslint.js . --quiet
npm run gate                       # lint → tsc → unit → size → boundaries
```

## 怎么改

1. 先改本文件的表格与 `scripts/check-boundaries.mjs` 的 `classify()`，同一提交。
2. 新增目录必须落在某层；不能落在层外的目录要在本文件写「例外」并注明解锁条件。
3. 例外只能收紧，不能放宽；放宽需要一张决策票，不能只改脚本。
