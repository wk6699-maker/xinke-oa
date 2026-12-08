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

## 跨层命名约定

**这一节只写跨层的命名。** 判定规则：一条命名规则若只在一个目录内成立，写该目录的 README（`src/components/README.md`、`src/services/README.md`、`src/hooks/README.md`、`src/types/README.md`、`server/README.md`、`shared/README.md`）；只有当它靠「在哪个目录」才能讲清楚时，才写在这里。**任何一条规则只能有一处真源**——发现两处都在写，删掉一处，不要同步维护两份。

命名在这里的作用不是风格统一，是**让层归属肉眼可查**：看一眼导出名就知道它在哪一层，不必打开文件。

| 前缀 / 后缀 | 只出现在 | 含义 | 反面 |
|---|---|---|---|
| `handle<Resource><Action>` | `server/handlers/`，且是导出名 | HTTP 处理器：读请求、取会话与权限、调 `deps`、写响应 | `server/` 其余目录与 `src/` 的导出中零命中 |
| `require<X>` | 只在 `server/` | 守卫：条件不满足就抛错（`FORBIDDEN` 等），调用方负责翻译成状态码 | `src/` 与 `shared/` 导出中零命中——前端不做抛错式守卫，`shared/` 只给判定不给抛错 |
| `has<X>` / `can<X>` | 双端都有 | 布尔判定：返回 `true`/`false`，不抛错 | 不按端划分；要判真假就用这两个，要中断就用 `require` |
| `use<Domain>` | `src/hooks/` | React 状态与生命周期 | `src/services/`、`src/types/` 零命中 |
| `<domain><Entity>View`（camelCase） | `server/` | 服务端只读投影：吃状态，返给前端的视图数据 | 前端没有 camelCase 的 `*View` 导出 |
| `<Page>View`（PascalCase） | `src/components/pages/` | 整页视图组件 | 服务端没有 PascalCase 的 `*View` 导出 |

两处需要写明例外的现状：

- `src/components/PageAssembly.tsx` 导出 `usePageAssembly`——`use*` 不在 `src/hooks/` 的唯一一处。它是页面装配器（返回 `ReactNode`），不是状态 hook；本轮不改名，只登记为例外。
- `handle*` 在前端作为**局部函数**存在（`src/hooks/useRecordDomain.ts` 等处的附件事件回调）。那是 React 事件处理的命名习惯，不是这条约定的一部分——本表约束的是**导出名**。

改这一节时，先跑下面这条命令确认规则还没被别处写过。它扫的是六份层内 README——本节的规则不该在那边出现第二遍：

```bash
# 六个前缀表述在六份层内 README 中应全部零命中；有命中说明规则写重了，删一处
for kw in 'handle' 'require' 'has' 'can' 'use' 'View'; do
  echo "== $kw =="
  grep -nE "\b${kw}[A-Z<*]" src/*/README.md server/README.md shared/README.md
done
```

两类命中是允许的，别当重复删掉：

- `use` 在 `src/hooks/README.md`、`src/components/README.md` 命中——那是 `useAppState` 这类**具体 hook 的名字**，不是命名约定。
- `handle` 在 `server/README.md` 的「新增一个处理器」步骤里命中——那是函数骨架**示例**（`function handleXxx(req, res, deps)`），步骤必须给出可照抄的形状；该文件不复述「`handle*` 只出现在本层」这条规则本身，只指向本节。

## 已裁决事项

- **path alias：不引入（已否决，可恢复）**。理由：`#04` 会移动 482 行、`#09` 会外提约 780 行 handler，此时重写别名会把真实改动淹没在无关 import 噪声里；收益要到深目录出现后才成立。等两刀落完，由新票复议。
- **ESLint 已覆盖 `server/*.mjs`**（票 `#03` 解锁，此前裁决为「暂不覆盖」）。原裁决的理由是「无类型、`js.configs.recommended` 会产生大量 `no-undef` 噪声」——这个担心没有成立：接上 `globals.node` + ESM 源类型后实测 0 error，另照出一批既有 `no-unused-vars` 死代码（均为本票清除，故本票落地后为 0 error / 0 warning）。**解锁依据**：`server.mjs`、`server/`、`shared/` 三段已配 node globals 与 ESM 源类型，`no-undef` 设 error、未使用变量设 warn，解构省略模式（`ignoreRestSiblings`）不误报。同时补上此前缺失的**第二条**检查：`tsconfig.server.json` + `npm run typecheck:server` 做非严格类型检查，追未定义标识符（TS2304）、参数个数不符（TS2554）、明显类型冲突三类信号。**两条检查分工不重叠，缺任一条都会漏掉一类问题**——`check-size` 只查行数、`check-boundaries` 只管 import 方向，两者都不检查未定义标识符，这正是「调用未导入函数」的缺陷存活 8 天的原因。改动覆盖面时，本行裁决与 `eslint.config.mjs`、`tsconfig.server.json`、`package.json` 的 `typecheck:server`/`gate` 必须同一提交。
- **单文件上限 1200 行**，两处豁免只降不升：`src/App.tsx`（目标「App.tsx 第一刀」）、`server.mjs`（目标「server.mjs 第一刀」）。低于基线会提示把基线改成新值。

## 怎么验证

```powershell
node scripts/check-boundaries.mjs   # 层级全序（只管 import 方向）
node scripts/check-size.mjs         # 单文件上限（只数行数）
node scripts/check-registry.mjs     # 每个用例文件是否登记在 docs/（字符串包含判定）
node node_modules/eslint/bin/eslint.js . --quiet   # 含服务端段：no-undef 为 error
npm run typecheck:server            # 服务端非严格类型检查（tsconfig.server.json）
npm run gate                       # lint → typecheck → typecheck:server → unit → size → boundaries → ui → registry
```

上面四条脚本各自只回答一个问题，**互不替代**：`check-boundaries` 管 import 方向、`check-size` 管行数、`typecheck:server` 管类型与未定义标识符、`check-registry` 管「新增用例有没有登记」。`check-registry` 的判定是纯字符串包含（`docs/` 下任一 md 出现该文件的完整相对路径即算登记），**不校验登记表里的计数行**——把「E2E：41 个文件」改成 40 不会报错，因为它只回答「文件被提到没有」，不回答「数字对不对」。这也是它必须排在最后、且与 `audit:hi` 共用同一份实现（`scripts/check-registry.mjs` 导出的 `findUnregistered()`）的原因：口径只能有一处。`eslint` 的 `no-undef` 与服务端类型检查在「未定义标识符」上重叠是有意的——前者按语法作用域判断，后者按模块解析判断，两者漏报的集合不重合。`gate` 末尾还有 `check-ui`（令牌、公共组件、列表类、按钮白名单），它管的是界面契约，与本文件的分层规则无关，此处不展开。

## 怎么改

1. 先改本文件的表格与 `scripts/check-boundaries.mjs` 的 `classify()`，同一提交。
2. 新增目录必须落在某层；不能落在层外的目录要在本文件写「例外」并注明解锁条件。
3. 例外只能收紧，不能放宽；放宽需要一张决策票，不能只改脚本。
