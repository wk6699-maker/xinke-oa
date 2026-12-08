# 09: 补层内规则 README、跨层命名约定与组件目录归属

Type: work
Status: resolved
Blocked by: none
Close reason: 新增 server/ 与 shared/ 两份 README，模块边界文档增设「跨层命名约定」节并写入判定规则，组件 README 补「目录归属」与「本轮不迁移」；零组件文件移动；反向验证四份既有 README 零命中。文档地图登记由 #08 承接（本票 outOfScope 已排除 docs/README.md），登记文本已移交。已知遗留：①本轮只写规则、零组件文件移动，`src/components/` 根级 81 个 `.tsx` 的平铺现状未改，实际迁移是后续独立工作；②新增的 `server/README.md`（32 行）与 `shared/README.md`（41 行）是规则摘要而非完整规范，`docs/README.md:84` 已如实标注；③「层内规则写该层 README、跨层约定写模块边界文档」这条判定规则本身尚无检查脚本强制，靠人工遵守。

## What to build

命名规范其实**不是零文档**——四份层内 README（组件、服务、钩子、类型）已经存在，各自有命名规则。真正的缺口只有三个：

1. **服务端与共享目录没有 README**，而它们是两个独立层
2. **跨层约定没有成文处**：哪一层用 `handle*`、哪一层用 `require*`，不属于任何单层
3. **组件目录根级平铺了 81 个文件**，业务页面与通用组件平级，新增组件无处可放

本票补三件事：

**补两份层内 README**，格式对齐已有四份。服务端那份覆盖目录约定（处理器子目录放 `handle<Resource><Action>`、根级放领域命令与共享设施）、依赖约束（不得 import 服务端入口）、新增处理器的步骤。共享目录那份覆盖 `.mjs` 与 `.d.mts` 成对、不得依赖前端或服务端目录、**为什么不开严格模式**（与票 03 呼应）。

**在模块边界文档增设「跨层命名约定」一节**，只写跨层的，不重复任何已有 README 的内容。并把判定规则本身写进去：**层内规则写该层 README，跨层约定才写模块边界文档，任何一条规则只能有一处真源。**

**在组件层 README 补「目录归属」一节**：整页视图、页内区块与可复用业务面板、弹窗、无业务语义的基础组件各归其位，根目录只保留跨页复用的复合组件。**明确写出本轮零迁移**——81 个文件的批量移动会产生巨大 diff，与安全修复混在一起会毁掉可审查性，迁移按文件逐批进行。

## Acceptance criteria

- [x] 服务端目录有 README，含用途、目录说明、规则三部分
- [x] 共享目录有 README，含用途、文件说明、规则三部分，并写明不开严格模式的理由
- [x] 模块边界文档新增跨层命名约定一节，只含跨层规则
- [x] 「层内规则写该层 README、跨层约定写模块边界文档」的判定规则已写入
- [x] 组件层 README 含目录归属表，五类目录各有明确定义
- [x] 组件层 README 明确写出「本轮不迁移」
- [x] 新文档已在文档地图登记 —— **改由 #08 承接，已完成**（`docs/README.md:11` 登记 `server/README.md`、`:12` 登记 `shared/README.md`、`:84` 列出全部六份层内 README 并写明「六份都是规则摘要，不是完整规范」）。原因：拆分任务时为避免 #09 与 #08 同时改 `docs/README.md`，把该文件划进了本票 `outOfScope`；但票面这一条验收项没同步改写，形成「验收项要求的文件在 outOfScope 里」的矛盾。**这是拆任务时的边界调整留下的，不是实现缺陷。** 登记文本已作为交接物移交给 #08，见下方「交给 #08 的登记文本」；#08 的验收项里已含「两份新层内 README 与『六份 README』的表述已在文档地图登记」
- [x] 反向验证：同一条约定在四份既有 README 与模块边界文档中不得两处同时出现
- [x] 本轮零组件文件移动
- [x] 门禁全绿

## Comments

### captain — 2026-12-08

**改动（4 个文件）**：新建 `server/README.md`（3189 字节）、`shared/README.md`（3440 字节）；`docs/module-boundaries.md` 新增「跨层命名约定」节（+35 行）；`src/components/README.md` 新增「目录归属」「本轮不迁移」两节（+22 行）。

**跨层命名约定节的核心**：判定规则写在节首——

> 一条命名规则若只在一个目录内成立，写该目录的 README；只有当它靠「在哪个目录」才能讲清楚时，才写在这里。**任何一条规则只能有一处真源**——发现两处都在写，删掉一处，不要同步维护两份。

命名在这里的作用不是风格统一，是**让层归属肉眼可查**：看一眼导出名就知道它在哪一层，不必打开文件。

| 前缀 / 后缀 | 只出现在 | 含义 |
|---|---|---|
| `handle<Resource><Action>` | `server/handlers/`，且是导出名 | HTTP 处理器 |
| `require<X>` | 只在 `server/` | 守卫：条件不满足就抛错，调用方负责翻译成状态码 |
| `has<X>` / `can<X>` | 双端都有 | 布尔判定，不抛错 |
| `use<Domain>` | `src/hooks/` | React 状态与生命周期 |
| `<domain><Entity>View`（camelCase） | `server/` | 服务端只读投影 |
| `<Page>View`（PascalCase） | `src/components/pages/` | 整页视图组件 |

两处已登记的例外：`src/components/PageAssembly.tsx` 导出 `usePageAssembly`（页面装配器，不是状态 hook，本轮不改名）；`handle*` 在前端作为**局部函数**存在（React 事件处理命名习惯，本表只约束导出名）。

**本票自查发现并修正的两处文档错误（值得记录，因为它示范了「写一条不成立的规则比不写更糟」）**：

1. `docs/module-boundaries.md` 的 `require<X>` 行原写「`server/` 与 `shared/`」。实测 `shared/` 中 `require*` **零命中**——shared 导出全是 `has*`、`can*`、`*Permission` 判定函数。已改为「只在 `server/`」。写一条不成立的规则比不写更糟：读者会照着它去 `shared/` 找守卫。
2. `shared/README.md` 原写「9 份手写 `.d.mts`」与「type-only 回指现有 3 处」，实测是 **8 份**与 **4 处**（3 条 `import type` + 1 处内联 `import('../src/types/inventory')` 类型引用）。已按实测更正并写清口径，避免读者 grep 时对不上。

**零组件文件移动的证据**：根级 `.tsx` 仍 81 个，全仓无 rename/delete。

**反向验证**：用精确版 10 个表述形式在四份既有 README 中全部零命中——同一条约定没有两处同时出现。

**232 门禁的覆盖范围局限（必须随本票记录，防止结论被外推）**：

232 上的 `~/xinke-oa` **不是 git 仓库**，本票是用 `scp` 逐文件把四个 markdown 推过去再跑 gate，**跑的不是与 git 工作区完全相同的文件集**。实测差异：本机 git 跟踪 `.mjs/.ts/.tsx` 共 532 个，232 实际存在 554 个；仅本机有 0 个，仅 232 有 **22 个**。那 22 个是 `.gitignore` 规则（`probe-*.mjs`、`tmp-*`、`trace-extract.mjs`）下残留在 232 上的探针产物与若干未跟踪文件，其中 **3 个是组件源码**：`src/components/ClientDirectory.tsx`、`src/components/FundsPermissionGroup.tsx`、`src/components/ProductScan.tsx`，导致 232 的 `src/components/` 根级 `.tsx` 是 84 个、本机是 81 个。

由于 `scripts/check-size.mjs` 的 `SCAN_ROOTS = ["src", "server", "shared", "scripts"]` 会扫到这些文件（本次 check-size 扫描 329 个文件），**232 gate 全绿 ≠ 全仓全绿**。本票改动只涉及 markdown，不受影响；但后来人不要把这个结论外推成全仓验证。

**单测数量差的来源**：本次 167 files / 925 tests，attempt 1 是 166 / 917。差额来自 232 上多出的 `tests/unit/clientAddressRateLimit.spec.ts`（8 个用例）——该文件在本机文件系统上也存在、但 git 未跟踪（`git status` 显示 `??`），两端 md5 一致 `fd1fa847045da87af440988f65d88645`，是 #05 的产出，与本票无关。

**两条 warning 的归属**：本票最终版重跑仍是 `✖ 2 problems (0 errors, 2 warnings)`，两条分别在 `tests/e2e/funds-accounts.spec.ts:852`（`ledger` 未使用）与 `tests/unit/rejectedPaymentDelete.spec.ts:3`（`reconcileFundsHistory` 未使用）——即 #04 尚未处理完的那两条，符合时序，不是本票引入。#04 完成后已归零。

---

## 交给 #08 的登记文本

本票不落地 `docs/README.md`（见上方验收项说明）。以下文本移交 #08 落地。

### 1. 表格登记行（两条）

两份新 README 在仓库根、不在 `docs/` 下，路径须带 `../`。格式对照现有先例 `docs/README.md:11` 的 `../GLOSSARY.md` 与 `:66` 的 `../scripts/ego/README.md`：

```
| [../server/README.md](../server/README.md) | 服务端层的目录约定与依赖约束：`handlers/` 只做请求翻译、根级放领域命令与共享设施、不得 import `server.mjs`。 |
| [../shared/README.md](../shared/README.md) | 共享层的双端纯逻辑规则：`.mjs` 与 `.d.mts` 成对、不得依赖 `src/` 或 `server/`、不开严格模式的理由。 |
```

### 2. `docs/README.md:83` 的修订

现文（`## 写入规则` 第 5 条）：

> `src/components`、`src/services`、`src/hooks`、`src/types` 各有一份 README，是该层的写法规则；改这一层时同提交更新对应 README。

改为：

> `src/components`、`src/services`、`src/hooks`、`src/types`、`server`、`shared` 各有一份 README，是该层的写法规则；改这一层时同提交更新对应 README。

### 3. 核实结论

`docs/README.md` 中**没有任何一条**逐条登记既有四份层内 README（`grep -n "components/README\|services/README\|hooks/README\|types/README" docs/README.md` 零命中），四份只被第 83 行一句话概括。所以上面的「表格登记行」是**新开的先例**；若 #08 认为不必逐条登记，**至少第 83 行那句话必须扩成六份**，否则新写的两份 README 在文档地图里没有任何入口。
