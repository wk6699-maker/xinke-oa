# 排错能力方案规格

日期：2026-12-08
依据：`.scratch/observability/` 地图 00 与子票 01–05；调研笔记 `.scratch/observability-research/` 下三份报告（fe-error-monitoring、be-observability、fe-freeze-attribution）。
实施版：`.scratch/runtime-diagnostics/spec.md`（同日的 `Type: spec`，`Status: ready-for-agent`）。**分工**：本文件回答「为什么值得做」——实测归因、开源选型证据、接口契约、决策溯源；实施版回答「做完长什么样」——外部行为、两个测试 seam、不测什么、测试先例、门禁约束。本文件缺的是测试决策与验收线，实施版缺的是论证过程，两者不重复。行为约定冲突时以实施版为准，实测数字冲突时以本文件为准。
状态：已落地（2026-12-09 核对）。实施版 `.scratch/runtime-diagnostics/spec.md` 的 11 张实施票（01–11）与验收中开出的 13 张缺陷/加固票（12–24）全部 resolved，合并提交 `b592d54`。
落地状态：批次 0（体验止血，P0-9/P0-10/P0-11）已落地 / 批次 A（后端止血）已落地 / 批次 B（结构化日志，`server/logging.mjs`）已落地 / 批次 C（前端采集层，`src/services/telemetry/` 八个模块）已落地 / 批次 D（端点与存储，`server/telemetry.mjs` + `server/telemetryRetention.mjs`）已落地 / 批次 E（诊断面板，`src/components/DiagnosticsPanel.tsx`）已落地 / 批次 F（sourcemap，`scripts/archive-sourcemaps.mjs`）已落地 / P2 未排期（按第 7 章「本规格不排工」）。
验证：232 上 `npm run gate` exit=0（196 文件 / 1385 通过），`tests/unit/telemetry/` 九个 spec 与 `telemetryRetention.spec.ts` 全绿。

## Problem Statement

生产环境财务人员录表单时会遇到「页面卡死、无响应，只能关掉重开」。团队拿不到任何现场证据：前端没有 `window.onerror`、没有 `unhandledrejection`、没有 Sentry 类 SDK，全仓 `src/` 里 `console.error` 0 处；后端 `server/` 下没有 `process.on('uncaughtException'|'unhandledRejection')`，6 处 `console.error` 全部只传 `error.message`，没有时间戳、没有 requestId、没有堆栈。

所以「卡死」目前是一个没有观测数据支撑的假设。本规格要解决的不是这一个 bug，而是**这类 bug 未来能不能被定位**：建立一套可复用的采集、存储、查看、验收能力，让下一次出问题时至少有现场。

硬约束（来自 Q1–Q9 决策，见第 12 章）：

- 财务数据一律不出服务器：只允许自托管或自研上报到本项目自己的 `/api/`，不接任何 SaaS。
- 不重构 `app_state` 单行全量存储。
- 不引入 OpenTelemetry 全家桶。
- 不改现有 Playwright / ego-browser 体系。
- 不做会话回放（rrweb）。
- 脱敏走白名单：只报错误类型、堆栈、路由名、耗时数字。

## 结论（TL;DR）

1. **不是架构选错，是缺口叠加；但叠加的方式和初稿想的不一样。** 232 上实测：191 KB 数据量下，整条「轮询 → apply → 整树重渲染 → 落盘」链路**一次 >50 ms 的长任务都没有**，最大掉帧 33 ms —— 所以「整树重渲染慢」在当前量级**不是**卡死原因，这是初稿写错的地方。
2. **用户说的「卡死」其实是三件不同的事，实测已经把它们分开：**
   - **「打字一顿一顿」= 表单输入延迟**。`input` → 下一帧 p50 **21.9 ms**、p90 35.6 ms、最坏 77.6 ms，超过 16.7 ms 一帧门槛。**这是 191 KB 下唯一已经劣化到用户可感知的指标**，且与在线人数无关（单客户端 21.9 vs 三客户端 20.5 ms），说明主因是 `RecordModal` 受控组件自身，不是回路。
   - **「点了保存半天没反应，最后报错」= 20 秒静默挂起**。`useServerSync.ts` 5 处异步自旋，逐字复刻实测跑满 **20,002.6 ms**，期间主线程 lag max 仅 **3.4 ms**（对照真阻塞 1 秒 → lag 993.7 ms）。**主线程没被占，是操作被挂起且零反馈。**
   - **「越用越慢，多人一起用更明显」= 自激回路**。单客户端 62 秒净增 **0**；2 客户端净增 **8**；3 客户端净增 **16**，主线程被干扰 **43 次**、最大 lag 56.9 ms。回路强度随在线人数线性增长。
3. **后端是另一回事：** 任何 handler 同步抛错都会让整个进程退出，systemd 5 秒后重启，这 5 秒内所有用户 502，而且**没有任何结构化日志记录这次崩溃**。
4. **排错能力的缺口不是「缺一个工具」，是缺三层：** 采集层（前端抓不到、后端不打日志）、关联层（没有 requestId，日志之间串不起来）、查看层（出事时没人知道去哪儿看）。
5. **开源集成只选一个：** 后端用 `pino` + `pino-http`（NDJSON 落 stdout，systemd 收进 journald，轮转免维护）；前端自研 150–250 行采集层。Sentry / GlitchTip / Highlight / OpenReplay / OpenTelemetry 全部不选，理由逐条见第 3 章。
6. **零依赖也能先拿到 80% 的价值：** 进程级钩子 + `--report-uncaught-exception` + event loop lag 三件加起来约 40 行新增，半天可上线，先止住「崩溃无记录」这个最大的黑洞。
7. **卡死本身无法在卡死当时上报**（主线程被占满时页面里的任何 JS 都跑不了）。唯一能 100% 捕获「用户被迫重开」的机制是**心跳 + 下次启动对账**，这是本方案里最不可替代的一条。

## 1. 卡死归因：实测之后的修正版结论

> 本章数字全部来自 232 上的真实浏览器实测（Playwright 1.63.0 / chromium_headless_shell-1243，2026-12-08），底稿见 `.scratch/observability-research/fe-freeze-attribution.md`。写规格初稿时的三处推断已被实测推翻，本章是修正后的版本。

### 1.0 先摆一个反直觉的事实

**在 232 当前数据量（下发 191,284 字节）下，代码里没有任何一个机制能制造出 >50 ms 的长任务（longtask）。** 唯一已经劣化到用户可感知的，是表单输入延迟（见 1.4）—— 它不是长任务，而是每次按键都多花 20–35 ms。

三轮实测，每轮都是「轮询 → 命中 version 变化 → apply → 21 个集合换引用 → 整树重渲染 → 全量落盘」的完整链路：

| 轮次 | GET | React commit | longtask（>50ms） | 最大掉帧 | localStorage 写入 |
| --- | --- | --- | --- | --- | --- |
| 1 | 44 ms | 4 次 | **0 条** | 33 ms（掉 1 帧） | 9.4 ms |
| 2 | 36 ms | 4 次 | **0 条** | 33 ms | 7.3 ms |
| 3 | 40 ms | 3 次 | **0 条** | 33 ms | 6.9 ms |

`PerformanceObserver` 的 `longtask` 条目**恒为 0**。所以「整树重渲染慢」在 191 KB 这个量级上**不是**卡死的原因 —— 这是初稿写错的地方。

同时必须纠正初稿的数据基线：`app_state.payload` 在库里确实是 562,420 字节，但 `server/access.mjs:11-35` 的 `publicPayload` 会剥掉 `inventory` / `supplierEntities` / `customerLifecycle` / `payroll` / `funds` / `recordNumbering` 六个字段，**浏览器实际只收到 191,284 字节**，再经 nginx gzip 后只传 **30,088 字节**。

| 量 | 字节 | 说明 |
| --- | --- | --- |
| 库内 payload | 562,420 | `app_state` 一行 |
| 下发 payload | 191,284 | `publicPayload` 剥离六字段后 |
| HTTP 响应体 | 191,350 | 含 `version` 等外层字段 |
| gzip 后传输 | 30,088 | nginx `gzip on` 生效 |

下发量里 `auditLogs` 一个集合占 **51%**（415 条 / 97,403 字节），其次是 `costs` 79 条 32,034 字节、`records` 57 条 25,321 字节。

那用户说的「卡死」到底是什么？下面七个缺口里，**1.4 是「录入卡顿」的头号来源**（也是唯一在当前量级就已劣化的），1.2 是「点不动」的直接来源，1.3 是持续劣化的真凶，1.6 是「出事之后什么都不知道」的原因，1.7 让采到的堆栈没法用。

### 1.1 缺口一：前端零捕获

`src/main.tsx:16` 是唯一的挂载点，没有 options，没有任何钩子：

```tsx
ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

全仓 `src/` 中 `window.onerror`、`unhandledrejection`、`console.error` 各 0 处。

唯一的错误边界是 `src/components/DeferredModule.tsx:9` 的 `static getDerivedStateFromError()`，失败时只渲染「<name>加载失败，请刷新页面后重试。」+ 刷新按钮，**不上报、不记录**。它只包住 4 个懒加载页（`src/components/pages/FundsLedgerView.tsx:9`、`InventoryView.tsx:9`、`PayrollView.tsx:5`、`InvoiceLedgerView.tsx:10`）。

财务录入路径 —— `RecordModal.tsx`、`src/hooks/useRecordDomain.ts`（1002 行）、`src/hooks/useCostDomain.ts`（457 行）—— **没有任何错误边界**。这里抛出的异常会一路冒到 React 根，React 19 默认行为是卸载整棵树：用户看到的就是白屏或卡住的界面，控制台里的红字没人看得到，刷新后一切正常，于是没有任何记录留下。

### 1.2 缺口二：20 秒静默挂起（不是忙等，也不冻结主线程）

初稿把这段叫「零反馈忙等」，措辞是错的。`src/hooks/useServerSync.ts` 有 5 处结构相同的循环，行号 **220、289、325、360、409**：

```ts
const deadline = Date.now() + 20000;
while (inFlight.current || polling.current) {
  if (Date.now() > deadline) throw new Error("数据正在同步，请稍后重试");
  await new Promise((resolve) => setTimeout(resolve, 25));
}
```

循环体里有 `await`，每 25 ms **让出一次事件循环**。这是**异步自旋**，不是 `while(true){}` 那种忙等。因此：

- 主线程**不会**被占住，页面仍可滚动、仍响应 `requestAnimationFrame`、其他事件仍会派发。
- 但**当前这次操作被静默挂起最长 20,000 ms**：用户点了保存 / 删除客户 / 付款，在 `inFlight.current || polling.current` 为真期间，函数停在循环里，界面上除了 `setDeletingCustomer(true)` 之外**没有任何进度反馈**（无 spinner、无 toast），20 秒后直接抛「数据正在同步，请稍后重试」。

**用户感知是「点了没反应，等半天，然后报错」—— 这是「点不动」，不是「卡死」。** 这个区分很重要：它意味着这一条**可以立刻修**，而且修法不是优化性能，是补反馈（进循环前给按钮 disabled + spinner，超时文案改成可操作的提示）。

这条判断不是读代码推出来的，是实测反证出来的。把 `:220-224` 的循环**逐字复刻**到页面里跑满超时（实际跑了 **20,002.6 ms / 793 次迭代**），同时用三条独立探针量主线程：

| 场景 | `setInterval(10)` lag | longtask | rafGap > 20 ms | 点击→handler 延迟 |
| --- | --- | --- | --- | --- |
| A. 空闲基线（10 s） | p50 = 0 / p99 = 0.2 / max = 7.7 ms | 0 条 | 0 次 | — |
| **B. 20 s 自旋（源码逐字等价）** | **p50 = 0 / p99 = 0.2 / max = 3.4 ms** | **0 条** | **0 次** | **0.9 ms** |
| C. 对照：真阻塞 `while()` 1 s | p50 = 0 / p99 = **993.7** / max = **993.7 ms** | 0 条 | **1000 ms** | — |

自旋期间点击按钮，handler 在 **0.9 ms** 内执行；而对照组真阻塞 1 秒时 lag 直接顶到 993.7 ms。**这排除了「忙等冻结页面」的解释，也排除了「主线程被自旋占住」的修法方向。**

### 1.3 缺口三：自激回路（初稿完全没写，是本次最重要的发现）

远端 version 一变，客户端 apply，21 个集合全部换新引用，这会同时触发两件事：

1. `src/App.tsx:992-1044` 的 effect（依赖数组 21 项）全量 `JSON.stringify` + `localStorage.setItem`（`:1017`，172,056 字符，实测中位 **7.3 ms**）。
2. `src/hooks/useServerSync.ts:148-161` 的 450 ms debounce persist → 前端主动发一次 `PUT /api/state`（body 172,090 字符，实测 **157–234 ms**）→ 服务端 version + 1。

version + 1 又会让**其他**客户端在下一次轮询时命中变化、再次 apply、再次回写。**回路不收敛。**

```
[15 s 轮询] GET /api/state (191 KB)
      ↓ version 变了
[useServerSync.ts:185] apply(remote.payload)
      ↓
[appStateSnapshot.ts:73-194] 21 个集合全部换新引用
      ↓                              ↓
[App.tsx:1017] 落盘 7.3 ms      [useServerSync.ts:148-161] 450 ms debounce
                                     ↓
                              PUT /api/state (172 KB, 157–234 ms) → version + 1
                                     ↓
                              其他客户端下次轮询命中 → 回到第一步
```

实测（`m6.cjs`，每组 62 秒零人工操作）：

| 在线客户端数 | version 净增 | 观察者 GET | 观察者 PUT | commits | 最大 rafGap |
| --- | ---: | ---: | ---: | ---: | ---: |
| **1** | **0** | 5 | **0** | **0** | 0 |
| **2** | **8** | 4 | 4 | 16 | 33 ms |
| **3** | **16** | 5–6 | 4（其中一个客户端 **12 次**） | 17–24 | 33–67 ms |

**单客户端净增 0 —— 这条是回路的决定性证据：回路不是定时器自己制造的，是客户端互相触发的。** 一旦有第二个客户端，delta 立刻变 8；三个客户端变 16，强度随在线人数线性增长。

3 客户端时还观察到其中一个客户端 62 秒内发了 **12 次 PUT**（远超它自己的 4 次轮询），说明它在反复抢写（409 冲突后按 `serverStateSync.ts:56` 的 `attempts=4` 重试）。

回路对主线程的实际干扰（3 客户端在线、62 秒无操作）：事件循环 lag > 4 ms 共 **43 次**，最大 **56.9 ms**，rafGap 6 次最大 50 ms，commits 17 次。**财务人员什么都不做，只要别的客户端在线，本机每 62 秒就被干扰 43 次。**

这条回路的三个后果：

1. **写放大**：每次 apply 必然触发一次全量 172 KB 的 PUT。N 个在线客户端 → 每 15 秒 N 次全量回写，服务端每次都要 `readState`（`SELECT` + `JSON.parse` 562 KB）+ `writeState`（`JSON.stringify` + `UPDATE`）。
2. **持续重渲染**：财务人员什么都不做，只要**别的客户端在线**，本客户端每 15 秒必然经历一次完整 apply + 整树重渲染 + 落盘。
3. **与用户操作竞争**：填表时每 15 秒一次整树重渲染会打断输入；此时点保存，正好撞上 1.2 的自旋等待。

### 1.4 缺口四：表单输入延迟（191 KB 下唯一已经劣化的指标）

前面三条讲的都是「操作被挂起」或「后台被干扰」。但用户原话是「**录入表单过程中**页面会卡死」—— 录表单的核心动作是打字。实测打字延迟，这是全篇唯一一个**在当前数据量下就已经突破流畅门槛**的指标。

方法：登录 → 客户管理 → 打开「添加客户」模态框（DOM 610 节点）→ 聚焦第一个文本框 → 连续输入 54 个中英文字符（60 ms/字符），同时采集三条探针。

| 场景 | 探针 | n | p50 | p90 | max |
| --- | --- | ---: | ---: | ---: | ---: |
| **单客户端** | `keydown` → 下一帧 | 3 | **42.8 ms** | 137.9 ms | 137.9 ms |
| **单客户端** | `input` → `setTimeout(0)` | 40 | **21.9 ms** | 35.6 ms | 77.6 ms |
| 三客户端 | `keydown` → 下一帧 | 3 | 50.2 ms | 137.2 ms | 137.2 ms |
| 三客户端 | `input` → `setTimeout(0)` | 40 | 20.5 ms | 40.0 ms | 69.5 ms |

流畅输入的门槛是 16.7 ms（一帧）。**实测 p50 21.9 ms、p90 35.6 ms、最坏 77.6 ms —— 每一个字符的响应都已经超过一帧，连续输入时累积成明显的迟滞感。**

关键判据：**三客户端与单客户端差别不大**（p50 20.5 vs 21.9 ms，三客户端甚至略低）。如果输入延迟主要来自自激回路，多两个客户端应该显著变慢；实测没有。所以**输入延迟的主因不是回路，是 `RecordModal` 自身的受控组件成本** —— 每次按键触发 `setFormRecord` → `RecordModal` 重渲染。而 `formRecord` 的 `useState` 声明在 `src/hooks/useRecordDomain.ts:166`，该 hook 由 `src/App.tsx:406` 调用 —— **state 属于 App 组件**，所以一次按键会让 1736 行的 `App` 整体重渲染，而不是只重渲染 610 个节点的模态框。

这一条的意义在于：**它和数据量无关，只要打开表单打字就存在，而且是用户最容易感知的「卡」。** 优化它（受控输入下沉、`formRecord` 局部化、或改用非受控 + 提交时取值）的收益，在 191 KB 这个量级上比优化轮询更大。

### 1.5 缺口五：每 15 秒全量拉取 + 整树替换（当前量级不是主因，但是放大器）

`src/hooks/useServerSync.ts:202`：

```ts
const poll = setInterval(() => void pollNow(), 15000);
```

`pollNow()`（`:163-198`）在 `remote.version !== version.current` 时执行 `applyRef.current(merged)`，即 `src/App.tsx:763-782` 的 `applyServerData`，最终走到 `src/services/appStateSnapshot.ts:200` 的 `applyServerSnapshot`。

`appStateSnapshot.ts:73-98` 的 `APPLIERS` 对每个集合都是 `data.clients.map(...)` 这样**构造全新数组**再 `set` —— 一次 apply 必然产生 21 个集合的新引用，React 无法 bail out，`src/App.tsx`（1736 行）**必然整树重渲染**。191 KB 下这次重渲染只掉 1 帧（33 ms），但它是**线性成本**：payload 翻倍，它就翻倍。

另一个被低估的成本：`src/services/stateMerge.ts:6-8` 的 `storedDataEqual` 实现是 `JSON.stringify(l) === JSON.stringify(r)` —— **两次完整 stringify 再比字符串**，不是逐字段比较。它在 `useServerSync` 里被调用 7 次（`:136`、`:141`、`:150`、`:151`、`:186`、`:191`、`:225`），一次 apply 路径上最多命中 3 次。Node 侧 562 KB 全量实测 **23.86 ms**，前端 191 KB 折算约 8 ms × 最多 3 次。

### 1.6 缺口六：后端崩溃是静默的

`server.mjs:719`：

```js
const server = createServer((req, res) => router(req, res));
```

`server/router.mjs:172` 是裸调用：

```js
route.handler(req, res, pathname, match, deps);
```

没有 `try/catch`、没有 `await`。任何 handler 同步抛错 → 冒泡到 `'request'` 事件 → `uncaughtException` → Node 22 默认「printing the stack trace to stderr and exiting with code 1」→ 进程退出 → systemd `Restart=always` / `RestartSec=5` 五秒后重启。

**这五秒内所有用户都是 502，而且没有任何结构化记录。** `server/` 下 `process.on('uncaughtException'|'unhandledRejection')` 0 处，`server.on('error')`、`server.on('clientError')` 也都没有 —— 连 `EADDRINUSE` 都能打穿进程。

同样静默的还有：`server.mjs:596` 的 `cleanCustomerFiles()` 里 `catch {}` 完全吞错；`src/hooks/useServerSync.ts:193-197` 的 `pollNow` 失败 `catch {}`（注释「The next scheduled poll retries transient failures.」）；`useServerSync.ts:67-95` 的 `load()` 失败 `catch {}` 并把 `version.current` 置 0（注释「Keep local data usable when the state service is unavailable.」）。

### 1.7 缺口七：生产堆栈无法还原

`vite.config.ts` 全文 45 行，`build` 段只有 `chunkSizeWarningLimit: 1000` 与 `manualChunks`（react/react-dom/scheduler → `react-vendor`），**没有任何 `sourcemap` 配置**；232 上 `dist/assets/*.map` 计数为 0。

即使我们立刻加上错误捕获，报上来的堆栈也是 `index-CtX-AvxI.js:1:48213` 这种，无法定位到源码行号。**捕获能力必须与 sourcemap 一起上，否则采到的是一堆无法归因的噪声。**

### 1.8 结论：架构问题还是缺口叠加？

**是缺口叠加，但要按实测重新排序。**

先给一个可操作的分层结论 —— 用户嘴里的「卡死」其实是**三种不同体验**被概括成了一个词：

| 用户描述 | 实际是什么 | 实测证据 | 该修哪个 |
| --- | --- | --- | --- |
| 「打字一顿一顿的」 | 表单输入延迟 | `input` p50 21.9 ms / p90 35.6 ms（超 16.7 ms 一帧门槛） | 1.4 的受控输入下沉 |
| 「点了保存，半天没反应，最后报错」 | 20 秒静默挂起 | 自旋跑满 20,002.6 ms，期间主线程 lag max 3.4 ms | 1.2 的反馈补丁（P0-9） |
| 「越用越慢，多人一起用更明显」 | 自激回路 | 单客户端净增 0 → 3 客户端净增 16 / 62 s | 1.3 的短路（P0-10） |

单行全量状态存储确实有真实的成本问题（详见第 2 章 P2），但它在 191 KB 这个量级上还没有表现出「冻结主线程」的症状；它真正的危害是通过 1.3 的自激回路**把每一次读都变成一次写**，从而把成本放大了 N 倍（N = 在线客户端数）。

| 缺口 | 实测表现 | 对「卡死」的作用 | 能否立刻修 |
| --- | --- | --- | --- |
| **表单输入延迟** | 单客户端 `input` p50 **21.9 ms** / p90 35.6 / max 77.6；`keydown`→帧 p50 42.8 | **「录入卡顿」的头号来源**（191 KB 下唯一已劣化的指标） | 能（1–2 天，受控输入下沉） |
| 20 秒静默挂起 | 主线程 lag max 3.4 ms 不阻塞，但操作被挂起 20,002.6 ms | **「点不动」的直接来源** | 能（半天，补反馈而非优化性能） |
| 自激回路 | 单客户端净增 0；2 客户端 8 / 62 s；3 客户端 16 / 62 s，主线程被干扰 43 次 | **持续劣化的真凶** | 能（1 天，见下） |
| 15 秒全量拉取 + 整树替换 | 191 KB 下掉 1 帧（33 ms） | 放大器（随数据量线性） | 能（1 天，版本比对短路 + 分域订阅） |
| 后端静默崩溃 | 崩溃无记录、5 秒 502 | 让「偶发」变成「查不到」 | 能（半天，见第 8 章批次 A） |
| 前端零捕获 | 出错即白屏，无记录 | **无法自愈** | 能（1–2 天） |
| 无 sourcemap | 堆栈无法还原 | 采到也没法用 | 能（半天） |
| 单行全量存储 | 库内 562 KB；一次编辑写 ≈ 4 倍 ≈ 2 MB 且全部 fsync | 慢变量，随数据增长恶化 | 不能立刻修，需单独排期 |

**自激回路的最小修法**（不属于本轮交付，但必须写进规格，因为它决定了遥测数据有多脏）：persist 前比对「本次要写的内容」与「上次从服务端收到的 baseline」，相同就跳过 PUT。`useServerSync.ts:136` 已经有 `storedDataEqual` 在算这件事，只是没用在「要不要发 PUT」这个决策上。

### 1.9 最大未知数：生产的真实数据量

232 只是测试库，`auditLogs` 415 条。**生产 MySQL 的 `app_state.payload` 有多大，我们不知道** —— 这是本规格最重要的一条开放问题。

按实测的 191 KB 基线线性外推（注意：**以下全部是推算，未实测**）：

| 机制 | 191 KB（实测） | 529 KB | 1 MB | 2 MB |
| --- | --- | --- | --- | --- |
| `JSON.parse` | ~3 ms | ~9 ms | ~17 ms | ~34 ms |
| `JSON.stringify` | ~6 ms | ~17 ms | ~32 ms | ~64 ms |
| `storedDataEqual`（×1） | ~8 ms | ~24 ms | ~45 ms | ~90 ms |
| 落盘 `setItem` | 7.3 ms | ~20 ms | ~40 ms | ~80 ms |

若生产 payload 到 MB 级，一次 apply 路径上「parse + 3×equal + stringify + 落盘」累计就能超过 200 ms —— 那时「整树重渲染」才会真的变成卡死。**所以落地遥测的第一价值，就是让我们拿到生产的真实 payload 大小与长任务分布，而不是继续猜。**

**落地动作**：P1-9 的第一件事就是把生产的 `/api/state` 响应体大小记进日志（只记字节数，不记内容），并在诊断面板里显示。这个数字一拿到，P2 的排期紧迫度就不用再猜了。

## 2. 能力清单与优先级

按「不做会继续丢现场」→「做了直接省排障时间」→「架构级，单独排期」三档。

### P0 — 不做就继续丢现场（逐项 0.5–2 天，合计约一周）

| # | 能力 | 落点 | 验收方式 |
| --- | --- | --- | --- |
| P0-1 | 进程级崩溃钩子：`uncaughtExceptionMonitor` + `unhandledRejection` | `server.mjs` 文件头 +10 行 | 制造未捕获异常，日志有完整堆栈，进程按预期退出 |
| P0-2 | `server.on('error')` / `server.on('clientError')` | `server.mjs:719` 之后 +6 行 | 端口占用时进程不死，日志有 `EADDRINUSE` |
| P0-3 | 请求级兜底：`try { router(req,res) } catch` 返回 500 | `server.mjs:719` 改 1 行 | handler 同步抛错时返回 500 且进程存活 |
| P0-4 | 崩溃现场诊断报告：`--report-uncaught-exception --report-directory` | `infra/xinke-oa.service` 的 `ExecStart` | 崩溃后目录下出现 `report.*.json` |
| P0-5 | systemd 重启上限显式化：`StartLimitIntervalSec=60` + `StartLimitBurst=10` | 同上 | `systemctl show -p NRestarts` 可查，且不会因默认 5 次/10 秒永久停住 |
| P0-6 | 前端全局捕获：`window` 的 `error` + `unhandledrejection` + React 19 三钩子 | `src/main.tsx:16` + 新建 `src/services/telemetry.ts` | 抛异常时有结构化记录，且不打断用户 |
| P0-7 | 心跳 + 下次启动对账 | 同上 | 强杀标签页后重开，能报出「上次异常结束」 |
| P0-8 | sourcemap 产出但不部署到静态目录 | `vite.config.ts` + 部署脚本 | `dist/assets/*.map` 存在但 `/assets/*.map` 返回 404 |
| P0-9 | 20 秒静默挂起的反馈补丁：进自旋前给按钮 disabled + spinner，超时文案改成可操作提示 | `src/hooks/useServerSync.ts` 的 5 处（220/289/325/360/409） | 制造一次冲突，用户能看到「正在同步，请稍候」而不是界面无反应 |
| P0-10 | 自激回路短路：persist 前比对「本次内容」与「上次收到的 baseline」，相同则跳过 PUT | `src/hooks/useServerSync.ts:148-161` | 2 个客户端零操作 60 秒，服务端 version 不再增长 |
| P0-11 | 表单受控输入下沉：`formRecord` 的 `useState` 现在在 `src/hooks/useRecordDomain.ts:166`，而该 hook 在 `src/App.tsx:406` 被调用 —— 所以每次按键的 `setFormRecord` 都会让 1736 行的 `App` 重渲染。改为输入状态局部化到 `RecordModal` 内部，提交时才向上抛 | `src/hooks/useRecordDomain.ts:166` + `src/components/RecordModal.tsx`（22 处 `formRecord` 引用） | 打开「添加客户」连续输入 54 字符，`input` → 下一帧 p50 从 21.9 ms 降到 16.7 ms 以内 |

> 对应关系：**P0-9 / P0-10 / P0-11 属于第 8 章的「批次 0：体验止血」**，它们修的是实测发现的真实缺陷，不是采集能力，可以独立先行；P0-1…P0-8 属于批次 A–F。

### P1 — 一周内（投入小、直接省排障时间）

| # | 能力 | 落点 | 验收方式 |
| --- | --- | --- | --- |
| P1-1 | `pino` + `pino-http`，requestId 用 `randomUUID` | `server.mjs` 装配层 | 每条日志带 `reqId`，可跨 handler 串联 |
| P1-2 | event loop lag 常驻采样 | `server.mjs` | 每 60 秒输出 p50/p99/max |
| P1-3 | 慢请求记录（>1s 打 warn） | `pino-http` 的 `res.on('finish')` | 造一个 2 秒接口，日志有 warn |
| P1-4 | `server.requestTimeout = 55000` | `server.mjs` | 与 nginx 的 60s 对齐，Node 不再比 nginx 活得久 |
| P1-5 | 前端 `POST /api/telemetry` 端点 | 新建 `server/handlers/telemetry.mjs` + router 加 1 条 | `curl` 能写入 JSONL |
| P1-6 | 长任务观测（`PerformanceObserver` longtask） | 前端采集层 | Chrome 下 >50ms 任务有记录；不支持时静默跳过 |
| P1-7 | 慢请求前端侧记录（`apiFetch` 加耗时） | `src/services/apiClient.ts` | >3s 的请求进上报队列 |
| P1-8 | 诊断面板：右上角隐藏入口，管理员可见 | `src/components/AppTopBar.tsx` 的 `.account-menu-popover` | `session.role === "管理员"` 时出现「诊断信息」 |
| P1-9 | 生产真实数据量摸底：记录 `/api/state` 响应体大小、`payloadBytes`、longtask 分布 | 遥测 + 服务端日志 | 拿到生产 payload 的实际字节数，替换第 1.9 章的推算 |

### P2 — 架构级，单独排期（本规格不排工）

| # | 问题 | 现状 | 建议方向 |
| --- | --- | --- | --- |
| P2-1 | 单行全量状态写放大 | 一次编辑写 undo + redo + 溢出页 + binlog ≈ payload 的 4 倍 ≈ 2 MB，全部 fsync | `binlog_row_image=minimal`；长期按业务域拆表 |
| P2-2 | 轮询全量拉取 | 每 15 秒一次 191 KB（gzip 后 30 KB） | `If-None-Match` 走 304；或 SSE / 长轮询 |
| P2-3 | `readJsonBody` 上限不一致 | 默认 1 MB vs `STATE_MAX_BYTES` 5 MB | 两者对齐，并加 800 KB 告警 |
| P2-4 | 21 个集合整树替换 | 每次 apply 必然 21 个新引用 | 按域拆分订阅，`React.memo` 边界下沉 |
| P2-5 | OpenTelemetry | 未引入 | 暂不引入，理由见 3.3 |

## 3. 开源集成决策

### 3.1 选了什么

**后端：`pino` 10.4.0 + `pino-http` 11.0.0。**

- 选它的理由**不是性能**（虽然官方基准里 pino 确实比 winston 快约 2.4 倍），而是 **NDJSON 能被 `journalctl` + `jq` 直接消费**。pino 默认输出到 stdout，systemd 自动收进 journald，轮转、压缩、按 boot 索引全部免维护 —— 这正好避开了「自己写文件 + 自己配 logrotate」的一整类运维问题。
- `pino-http` 的接入点极其干净：在 `server.mjs:719` 外面套一层，**不需要改 183 行的 `server/router.mjs`**。
- 体积：`pino` 705,711 B / 11 个直接依赖；`pino-http` 85,685 B / 4 个直接依赖（npm registry，2026-12-08）。相比 `@opentelemetry/sdk-node` 的 554,585 B / 24 个依赖 + `auto-instrumentations-node` 的 117,879 B / 49 个依赖，小一个数量级。
- 官方基准（10000 次 info）：Pino 114.801 ms vs Winston 270.249 ms vs Bunyan 377.434 ms；`pino-http` 在 autocannon 100 连接 × 10 pipeline 下 21,496 req/sec（无 logger 46,139），约为裸 http 的一半，但比手写 NDJSON 快 2.8 倍（http-ndjson 7,730.73）。
- 风险：pino 是纯 ESM 友好的，本项目也是纯 ESM，无兼容问题。

**前端：自研采集层，不引第三方 SDK。**

- 所需的浏览器 API 全是 Baseline：`window` 的 `error` 事件（2015-07 起）、`unhandledrejection`、`fetch({keepalive})`、React 19 `createRoot` 的三个钩子（`onUncaughtError` / `onCaughtError` / `onRecoverableError`，`@types/react-dom@19.3.0` 的 `client.d.ts` 已确认类型定义）。
- 工作量：采集层 150–250 行，后端端点 80–120 行，1–2 天可跑通。
- 为什么不用现成 SDK：见 3.2，每一家都有一条硬约束过不去。

### 3.2 不选谁，为什么

| 方案 | 不选的理由 | 一手证据 |
| --- | --- | --- |
| **Sentry self-hosted** | 资源要求超出单机 VPS：4C/16GB RAM + 16GB swap + 20GB 盘，且 ClickHouse 要求 x86-64-v3 指令集 | 官方 self-hosting 文档的硬件要求 |
| **Sentry SaaS** | 数据只落在 US/EU，违反「财务数据不出服务器」 | 官方数据驻留说明 |
| **GlitchTip** | 本身可行（MIT、512MB RAM 起 + Postgres、兼容 Sentry SDK），但**没有 session replay**，且引入一整套 Postgres 只为看错误列表，对 1–2 人的团队是净负担 | 官方仓库 README 的功能对照表 |
| **Highlight.io** | 官网已 308 跳转到 launchdarkly.com，项目事实上已停止独立发展 | `curl -I https://highlight.io` 实测 |
| **OpenReplay** | AGPLv3 许可 + 2 vCPU / 8GB / 50GB 的资源要求，且核心价值是 session replay —— 而 Q5 已明确不做回放 | 官方仓库 LICENSE 与部署文档 |
| **rrweb / PostHog** | 会话回放属数周级投入，且会采集 DOM 文本，与白名单脱敏直接冲突 | — |
| **OpenTelemetry** | ESM 需要 `--experimental-loader`，`auto-instrumentations-node` 49 个依赖做 monkey-patch，单机场景官方自己说可以不带 collector —— 投入产出比低于「先把日志和 event loop lag 做起来」 | 官方 Node.js 入门文档 |

### 3.3 为什么现在不上 OpenTelemetry

不是因为它不好，是因为**顺序问题**。OTel 的价值在「多服务、跨进程追踪」，本项目是单进程 + 单库。在连「崩溃时记一条带堆栈的日志」都还没有的情况下上 OTel，等于给空房子装中央空调。等 P0/P1 全部落地、并且真的出现跨服务排查需求时再评估。

## 4. 接口契约

### 4.1 前端 → 后端：`POST /api/telemetry`

**请求**

```http
POST /api/telemetry
Content-Type: application/json
Cookie: xinke_session=...（或 Authorization: Bearer ...）
```

```json
{
  "events": [
    {
      "kind": "error",
      "at": "2026-12-08T03:41:22.118Z",
      "route": "/funds/records",
      "message": "Cannot read properties of undefined (reading 'amount')",
      "stack": "TypeError: ...\n    at RecordModal (index-CbK3FQaz.js:1:48213)",
      "source": "window.onerror",
      "userAgent": "Mozilla/5.0 ...",
      "appVersion": "2026-12-08T02:10:00Z"
    }
  ]
}
```

字段约束（服务端强制校验，不合规整条丢弃）：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `kind` | string | 是 | 枚举：`error` / `rejection` / `longtask` / `slow-request` / `heartbeat` / `crash-recovered` / `user-report` |
| `at` | string | 是 | ISO 8601；服务端以自身时间为准，客户端时间只作参考字段 |
| `route` | string | 是 | **只允许 pathname**，不含 query / hash；长度 ≤ 200 |
| `message` | string | 是 | 长度 ≤ 500，超出截断 |
| `stack` | string | 否 | 长度 ≤ 8000，超出截断；只保留前 20 帧 |
| `source` | string | 是 | 采集来源标识，用于区分同一错误的不同捕获路径 |
| `durationMs` | number | 否 | 仅 `longtask` / `slow-request` 使用 |
| `meta` | object | 否 | 扁平键值，值只能是 string/number/boolean，最多 10 个键，键名见第 5 章白名单 |

**响应**

- `204 No Content` —— 成功，无 body（前端不等响应，失败也不重试）。
- `400` —— 载荷不合法。
- `401` —— 未登录。
- `413` —— 超过 64 KB（单次请求体上限，见 4.4）。
- `429` —— 超过单会话速率上限。

**前端调用方式**

```ts
fetch("/api/telemetry", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ events }),
  credentials: "include",
  keepalive: true,   // 关键：页面卸载时仍能发出
});
```

用 `fetch({keepalive: true})` 而不是 `navigator.sendBeacon`。MDN 的 `sendBeacon` 文档原文：「The total size of queued data is limited to 64 KiB (65,536 bytes)」，并且它的 NOTE 明确指路：「For use cases that need the ability to send requests with methods other than POST, or to change any request properties, or that need access to the server response, instead use the `fetch()` method with `keepalive` set to true.」我们要读响应来判断是否被限流，也需要自定义头，所以 `fetch` 是更合适的那一个。

### 4.2 诊断面板 → 后端：`GET /api/telemetry/recent`

**请求**：`GET /api/telemetry/recent?limit=50`（`limit` 上限 200，默认 50）

**鉴权**：复用 `server/access.mjs` 的 `permissionSet(payload, userId)`；只有返回的集合包含 `'*'`（管理员）才允许访问，其他角色一律 `403`。

**响应**

```json
{
  "events": [ /* 结构同 4.1 的 event，按时间倒序 */ ],
  "serverTime": "2026-12-08T03:45:00.000Z",
  "truncated": false
}
```

**数据来源**：读取当天的 JSONL 文件尾部 N 行，逆序解析。不建索引、不做全文检索 —— 需要复杂查询时走 SSH + `jq`（见第 7 章）。

### 4.3 服务端日志事件契约

`pino` 输出的每条日志至少包含：

| 字段 | 说明 |
| --- | --- |
| `level` | pino 标准级别（10/20/30/40/50） |
| `time` | 毫秒时间戳 |
| `reqId` | `randomUUID()`，由 `pino-http` 的 `genReqId` 生成 |
| `msg` | 人读消息 |
| `method` / `url` / `statusCode` / `responseTime` | 仅 HTTP 请求日志 |

**禁止项**：任何日志行都**不得**包含 `payload` 全文。需要知道大小时只记 `payloadBytes` / `version` / `durationMs` 三个数字。

`reqId` 用 `AsyncLocalStorage` 做零传参传播：`pino` 的 `mixin: () => ({ reqId: als.getStore() })`，handler 里不用改任何函数签名。

### 4.4 限流与容量

| 约束 | 值 | 理由 |
| --- | --- | --- |
| 单次请求体上限 | 64 KB | 与 `sendBeacon` 队列上限对齐，留出余量 |
| 单会话每分钟事件数 | 60 | 防止错误风暴打满磁盘 |
| 单会话总量上限 | 500 条 / 次页面生命周期 | 同上 |
| 同指纹去重 | 同 `message` + `stack` 首行的指纹，5 分钟内只报 1 次 | 防止同一错误在渲染循环里刷屏 |
| 采集层自身异常 | 静默吞掉，绝不上报「上报失败」 | 避免递归 |

## 5. 脱敏规则（白名单）

**默认拒绝，白名单放行。** 采集层在序列化之前就丢弃不在白名单里的字段，不是「采集后过滤」。

| 允许 | 禁止 |
| --- | --- |
| 错误类型名、message（截断 500） | 任何表单字段值（`input.value`、`textarea.value`、`select.value`） |
| 堆栈（截断 8000，前 20 帧） | 任何 DOM 文本内容（`textContent`、`innerText`） |
| 路由 pathname | query string、hash、referrer |
| 耗时数字（ms） | 金额、客户名、身份证、卡号、手机号 |
| 浏览器 UA 字符串 | Cookie、Authorization 头的值 |
| 应用版本标识 | 用户 ID、用户名 |
| 事件类型枚举值 | localStorage / sessionStorage 的任何内容 |

补充规则：

1. **URL 只留 pathname**：`new URL(location.href).pathname`，不保留 `search` 与 `hash`。财务报表页的 URL 里可能带客户 ID。
2. **堆栈里的绝对路径要脱敏**：`http://host/assets/xxx.js` → `assets/xxx.js`。
3. **服务端二次校验**：`server/handlers/telemetry.mjs` 收到事件后，对 `route` 字段再跑一次 pathname 提取；对 `meta` 的键做白名单检查（只允许 `component`、`boundary`、`attempt`、`status` 四个键），不合规的键直接丢弃。
4. **写入前再做一次长度截断**：防止前端被绕过。

这条红线的来源是 Q6 决策（A 白名单），也对应 AGENTS.md 里「财务数据」的敏感性 —— 上报通道绝不能成为数据外流的旁路。

## 6. 存储、格式、保留期

### 6.1 存储位置

```
/home/xinke-oa/shared/var/telemetry/YYYY-MM-DD.jsonl
```

**为什么放 `shared` 而不是 `current`**：`current` 是部署目标目录，`scripts/deploy-production.ps1` 的远端脚本对它做 `cp -a` 覆盖。虽然它只覆盖不删除（`var/` 侥幸能活下来），但把**日志**放在**发布产物目录**里是错的语义，任何一次「清理后重发」都会顺手带走现场。`shared` 是持久数据区（`EnvironmentFile=/home/xinke-oa/shared/.env` 已经在那儿），崩溃报告目录 `--report-directory=/home/xinke-oa/shared/reports` 也打算放那儿（P0-4），两者同源，运维只需要记一个路径。

注意仓库里有**两个** `shared`，别搞混：

| 路径 | 是什么 | 部署会碰吗 |
| --- | --- | --- |
| `/home/xinke-oa/shared` | 持久数据区（`.env`、日志、崩溃报告） | **不会** |
| `/home/xinke-oa/current/shared` | 代码里的 `shared/` 模块目录（`src` 与 `server` 共用的常量等） | 会，`cp -a` 覆盖 |

配套改动：

1. `infra/xinke-oa.service` 的 `ReadWritePaths` 加上 `/home/xinke-oa/shared/var`。（当前 `ProtectSystem=full` 只把 `/usr`、`/boot`、`/efi`、`/etc` 设为只读，`/home` 本身可写，所以不加也能跑；但显式声明能让「服务为什么能写这里」这件事有据可查，也防止将来有人把 `ProtectSystem` 提到 `strict` 时静默失败。）
2. 部署脚本在远端 `mkdir -p /home/xinke-oa/shared/var/telemetry`（幂等，只加一行）。
3. 仓库里**不建** `var/` 目录 —— 它只存在于服务器上，因此 `.gitignore` 也不需要新增条目（当前 `.gitignore` 里确实没有 `var/`，也不必加）。

### 6.2 格式：JSONL，按天切

每行一个 JSON 对象，就是 4.1 的 event 加上服务端补充的三个字段：

```json
{"at":"2026-12-08T03:41:22.118Z","recvAt":"2026-12-08T03:41:22.401Z","reqId":"3f2a...","kind":"error","route":"/funds/records","message":"...","stack":"...","source":"window.onerror","durationMs":null,"meta":{"component":"RecordModal"}}
```

- 按天切文件，文件名就是日期。跨天时按 `recvAt`（服务端时间）判断，不信任客户端 `at`。
- 追加写，不重写。写入用 `fs.appendFile`，失败只记一条 `console.error`，绝不让遥测把主流程拖挂。

### 6.3 保留期与轮转

照抄仓库里已有的 `infra/xinke-oa-slow-logrotate` 模板（保留期改成 30 天）：

```
/home/xinke-oa/shared/var/telemetry/*.jsonl {
    daily
    maxsize 20M
    rotate 30
    missingok
    notifempty
    compress
    delaycompress
    copytruncate
}
```

30 天足够覆盖「用户报障 → 我们去查」的典型周期，也把磁盘占用压在百 MB 量级（按每天 1 MB 估算）。

### 6.4 容量估算

按财务 5 人、每人每天 200 条事件、单条约 500 B 估算：`5 × 200 × 500 B = 500 KB/天`，30 天约 15 MB（压缩后更少）。即使错误风暴打满限流上限（60 条/分钟/会话），也有 64 KB 请求体上限与 500 条总量上限兜底。

## 7. 查看入口

### 7.1 SSH + grep（主入口，零开发）

下面用 `$OA` 代指目标机（生产是 `/home/xinke-oa` 所在那台；在 232 上验证时把 `/home/xinke-oa` 换成 `~/xinke-oa`，路径前缀不同但命令一样）：

```bash
# 今天的全部事件
ssh "$OA" 'cat /home/xinke-oa/shared/var/telemetry/$(date +%F).jsonl' | jq .

# 只看错误，按时间倒序
ssh "$OA" 'cat /home/xinke-oa/shared/var/telemetry/2026-12-08.jsonl' \
  | jq -r 'select(.kind=="error") | "\(.recvAt)\t\(.route)\t\(.message)"' | sort -r

# 某个路由的全部记录
... | jq 'select(.route=="/funds/records")'

# 崩溃恢复记录（用户被迫重开）
... | jq 'select(.kind=="crash-recovered")'

# 最近 30 分钟的长任务，按耗时倒序
... | jq -r 'select(.kind=="longtask") | "\(.durationMs)\t\(.recvAt)\t\(.route)"' | sort -rn | head -20
```

服务端日志走 journald：

```bash
# 本次启动以来的 error 级日志
ssh "$OA" 'journalctl -u xinke-oa -b -p err --no-pager | tail -50'

# 按 reqId 串起一次请求的全部日志（jq 里过滤 _PID 之外的字段）
ssh "$OA" 'journalctl -u xinke-oa -b -o json --no-pager \
  | jq -c "select(.MESSAGE | fromjson? | .reqId == \"3f2a...\")"'

# 重启次数（判断「有没有在偷偷崩」）
ssh "$OA" 'systemctl show xinke-oa -p NRestarts'

# 崩溃现场报告（P0-4 产出）
ssh "$OA" 'ls -lt /home/xinke-oa/shared/reports | head'
```

**为什么主入口是 SSH 而不是面板**：Q8 已经定案。面板只在「出事了想快速看一眼」时有用；真正的排查（跨天、跨用户、按耗时排序、和 journald 日志对齐）在终端里用 `jq` 做，比在浏览器里点十下快得多，而且不需要为它写任何查询接口。

### 7.2 诊断面板（辅助入口，管理员可见）

- **入口位置**：`src/components/AppTopBar.tsx:96` 的 `.account-menu-popover` 里，在「修改密码」与「退出登录」之间加一个按钮。
- **可见性**：`session.role === "管理员"` 时才渲染。先例见 `src/components/pages/UsersView.tsx:14` 的 `canManage={session.role === "管理员"}`。
- **内容**：最近 50 条事件（时间、类型、路由、message 首行），一个「复制现场」按钮把当前列表序列化成 JSON 放进剪贴板，一个「上报当前页面状态」按钮让用户主动描述问题（对应 Q5 的信号 ⑦）。
- **不做**：图表、趋势、聚合统计。面板的定位是「出事时快速看一眼 + 一键把现场交出来」，不是 APM 仪表盘。

## 8. 落地清单（按批次）

批次 0 是体验止血，与遥测能力无关，**可以独立先行**；批次 A–F 按依赖顺序排列，A 不依赖任何前端改动，可先上。

### 批次 0：体验止血（3–4 天，可独立于遥测先行）

这三条对应 P0-9 / P0-10 / P0-11，是本次实测发现的真实缺陷，与「采集能力」是两件事。**它们不改架构、不加依赖，但直接改善用户当天的体感。**

1. **P0-9 反馈补丁**：`src/hooks/useServerSync.ts` 的 5 处自旋（`:220`、`:289`、`:325`、`:360`、`:409`）进循环前把对应按钮置 disabled 并显示 spinner，超时文案从 `"数据正在同步，请稍后重试"` 改成带下一步动作的提示。**不改超时时长，只补反馈。**
2. **P0-10 回路短路**：`src/hooks/useServerSync.ts:148-161` 的 persist 在发 PUT 前，先用已有的 `storedDataEqual`（`src/services/stateMerge.ts:6-8`）比对「本次要写的内容」与「上次从服务端收到的 baseline」，相同就跳过。
3. **P0-11 受控输入下沉**：`formRecord` 的 `useState` 从 `src/hooks/useRecordDomain.ts:166` 移到 `RecordModal` 内部（该文件 22 处引用），提交时才向上抛最终值。

验收：第 9 章第 10 条（输入延迟回归）+ 第 11 条（自激回路消失）。复跑脚本在 232 的 `~/xinke-oa/.tmp-perf/`（`m9.cjs` 输入延迟、`m6.cjs` 回路强度、`m10.cjs` 自旋反证）。

### 批次 A：后端止血（半天）

1. `server.mjs` 文件头加 `process.on('uncaughtExceptionMonitor')` 与 `process.on('unhandledRejection')`，记录后让进程按官方推荐的方式退出（不试图恢复）。
2. `server.mjs:719` 改成 `try { router(req, res) } catch (error) { /* 记日志 + 返回 500 */ }`。
3. `:719` 之后加 `server.on('error')` 与 `server.on('clientError')`。
4. `infra/xinke-oa.service` 的 `ExecStart` 加 `--report-uncaught-exception --report-directory=/home/xinke-oa/shared/reports`；加 `StartLimitIntervalSec=60` 与 `StartLimitBurst=10`。
5. `server.requestTimeout = 55000`。

验收：故意让一个 handler 抛错，`curl` 拿到 500，进程存活，`journalctl` 里有完整堆栈与 `reqId`。

### 批次 B：结构化日志（一天）

1. 装 `pino` + `pino-http`。
2. `server.mjs` 装配层包一层 `pinoHttp({ genReqId: () => randomUUID() })`。
3. `AsyncLocalStorage` + `mixin` 让 `reqId` 零传参贯穿。
4. 把 6 处 `console.error` 换成 `log.error({ err }, msg)`（传 error 对象而不是 `error.message`，才能带堆栈）。
5. `monitorEventLoopDelay({ resolution: 20 })` 常驻，每 60 秒输出 p50/p99/max 后 `reset()`。**必须常驻** —— 232 实测表明「进出重活时 enable/disable」会永远读到 0 或 NaN。

验收：`journalctl -u xinke-oa -o json | jq` 能按 `reqId` 串起一次请求的全部日志。

### 批次 C：前端采集层（1–2 天）

1. 新建 `src/services/telemetry.ts`（**不能放 `src/` 根**，`scripts/check-boundaries.mjs` 只允许 `App.tsx` 与 `main.tsx` 在根）。
2. `src/main.tsx:16` 的 `createRoot` 加 `onUncaughtError` / `onCaughtError` / `onRecoverableError` 三个钩子。
3. 注册 `window.addEventListener('error')` 与 `'unhandledrejection'`。
4. `PerformanceObserver` 观测 `longtask`（`supportedEntryTypes` 不含时静默跳过）。
5. `src/services/apiClient.ts` 加耗时记录，>3s 时入队。
6. 心跳：每 10 秒写 `localStorage['xinke-hb'] = Date.now()`；启动时读上一次的值，若距上次心跳超过阈值且没有正常关闭标记，报一条 `crash-recovered`。
7. 页面离开用 `visibilitychange`（`visibilityState === 'hidden'`）触发 flush，**不用** `beforeunload` / `pagehide` —— MDN 原文：「this event is not reliably fired by browsers, especially on mobile」。
8. 上报队列：内存队列 + 5 秒 flush + 页面隐藏时立即 flush；`fetch({keepalive: true})`。

验收：控制台抛一个未捕获异常，5 秒内 `/home/xinke-oa/shared/var/telemetry/YYYY-MM-DD.jsonl` 出现对应记录，字段符合第 5 章白名单。

### 批次 D：端点与存储（一天）

1. 新建 `server/handlers/telemetry.mjs`：鉴权（复用 `currentSession`）→ 校验 → 脱敏二次检查 → `appendFile`。
2. `server/router.mjs` 的 `buildRoutes()` 数组加两条：`POST /api/telemetry`、`GET /api/telemetry/recent`。
3. `scripts/deploy-production.ps1` 的远端脚本加一行 `mkdir -p /home/xinke-oa/shared/var/telemetry`。
4. 新增 `infra/xinke-oa-telemetry-logrotate`（安装到 `/etc/logrotate.d/xinke-oa-telemetry`）。
5. `infra/xinke-oa.service` 的 `ReadWritePaths` 追加 `/home/xinke-oa/shared/var`。
6. 仓库里**不建** `var/`，`.gitignore` **不加**条目（这个目录只存在于服务器上）。

验收：`curl` 打端点能写入；非管理员访问 `/recent` 返回 403。

### 批次 E：诊断面板（一天）

1. `src/components/AppTopBar.tsx` 的 popover 里加按钮（管理员可见）。
2. 新建 `src/components/DiagnosticsPanel.tsx`，拉 `GET /api/telemetry/recent?limit=50`。
3. 「复制现场」按钮 → `navigator.clipboard.writeText(JSON.stringify(events, null, 2))`。
4. 在 `docs/README.md` 登记新组件与新文档。

验收：管理员登录后能看到最近事件；普通财务账号看不到入口，直接访问接口返回 403。

### 批次 F：sourcemap（半天）

1. `vite.config.ts` 加 `build.sourcemap: 'hidden'`（产出 `.map` 但不在 bundle 里留引用）。
2. 部署脚本把 `dist/assets/*.map` 上传到 `/home/xinke-oa/shared/sourcemaps/<timestamp>/`，**不进** `dist/`。
3. `server/static.mjs` 无需改动 —— `.map` 不在 `dist` 里，自然不会被打到。

验收：`curl https://oa.xinke518.com/assets/<hash>.js.map` 返回 404；本地有对应的 `.map` 可用于还原堆栈。

> **实施时的偏离（2026-12-09，票 09 记录）**：第 3 条的前提不成立，`server/static.mjs` 实际改了 +39/−8。
>
> 原因：`build.sourcemap: 'hidden'` 只是不在 bundle 末尾写 `//# sourceMappingURL=`，**`.map` 文件照样产出在 `dist/assets/` 里**。原来的 `serveStatic` 逻辑是「路径在 dist 内且文件存在 → 发文件；否则 → 发 index.html」，所以 `.map` 会被当成普通静态文件原样发给任何请求者，压缩前源码直接公开——不是「不会被打到」，而是「正好被打到」。
>
> 改法：判定顺序改成四条，`.map` 拦截**排在「文件是否存在」之前**（因为产出的 `.map` 是真实存在的文件，靠「缺失才 404」拦不住）：① 路径落在 dist 外 → 404；② 扩展名是 `.map` → 404；③ `assets/` 下缺失 → 404；④ 其余缺失 → fallback 到 `index.html`（SPA 路由的命脉，不能砍）。第 ①③ 条同时把原来的「路径穿越/构建产物缺失一律 fallback 到 index.html」改成明确的 404，避免把 404 伪装成 200。
>
> 验收不变（`.map` 请求返回 404），只是拦截点从「部署时不放进 dist」改成了「服务端永不外发」。232 实测 19 个变体全部 404（大小写 3 种、URL 编码 4 种、`//`、`..`、`?`/`#`、`%00`、尾斜杠、尾空格）。

## 9. 232 上的四类故障验收

全部在 232（`10.1.5.232`，`ssh xinke-232`）执行。前置条件（均已实测可用）：

- Node 不在 PATH 里，任何非交互命令都要前置：`PATH=$HOME/.local/node22/bin:$PATH`。
- 仓库副本在 `~/xinke-oa`（无 `.git`，是同步副本），存储是 SQLite `data/xinke-email.sqlite`。
- API 端口 **8788**（不是生产机的 8787），nginx 把 `http://10.1.5.232/` 代理到它。
- 登录用 `POST /api/auth/login`，**body 字段名是 `identifier` 不是 `username`**：

```bash
curl -s -X POST http://127.0.0.1:8788/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"identifier":"admin","password":"admin123"}' -c /tmp/c.txt
```

- 口令 `admin/admin123` 在 232 当前这份库上**实测可登录**（2026-12-08）。注意：用 `username` 当字段名会返回 401，这是字段名错，不是口令错。

| # | 故障 | 制造方式 | 预期证据 |
| --- | --- | --- | --- |
| 1 | **未捕获异常** | 浏览器控制台执行 `setTimeout(() => { throw new Error("probe-sync") }, 0)` | JSONL 里 `kind:"error"`、`source:"window.onerror"`、`message` 含 `probe-sync`、`route` 为当前 pathname、`stack` 有前 20 帧 |
| 2 | **Promise 拒绝** | `Promise.reject(new Error("probe-reject"))` | JSONL 里 `kind:"rejection"`、`source:"unhandledrejection"` |
| 3 | **接口 500** | 临时让某个 handler 抛错，或 `curl -X PUT /api/state` 带坏载荷 | 服务端 journald 有 `statusCode:500` 与 `reqId`；前端 `kind:"slow-request"` 或 `error`；`curl` 收到 500 且 `systemctl is-active` 仍为 `active` |
| 4 | **主线程阻塞 3 秒** | 控制台执行 `const t = Date.now(); while (Date.now() - t < 3000) {}` | JSONL 里 `kind:"longtask"`、`durationMs` ≥ 3000（该条目由浏览器在**阻塞结束后**才派发给 `PerformanceObserver`，再由队列 flush 发出，所以落盘时间会晚 3 秒以上，这是正常的）；若浏览器不支持 longtask，则退化为：阻塞期间心跳停止，重开后出现 `kind:"crash-recovered"` |

**共同验收线**（对应 Q9）：四类故障**每一类**都能在诊断面板与 JSONL 文件里查到带时间、路由、堆栈（或耗时）的记录。缺任何一类即视为不通过。

补充验收（不属四类，但同样必须通过）：

| # | 场景 | 预期 |
| --- | --- | --- |
| 5 | 崩溃恢复 | 强杀标签页后重开，出现 `kind:"crash-recovered"` |
| 6 | 脱敏 | 在带 query string 的页面触发错误，JSONL 里 `route` **不含** query |
| 7 | 限流 | 循环触发同一错误 100 次，5 分钟内只落 1 条 |
| 8 | 非管理员 | 用财务账号 `GET /api/telemetry/recent` 返回 403 |
| 9 | 源映射不外泄 | `curl https://oa.xinke518.com/assets/<hash>.js.map` 返回 404 |
| 10 | 表单输入延迟回归 | P0-11 落地后重跑 `~/xinke-oa/.tmp-perf/m9.cjs`：打开「添加客户」连打 54 字符，`input` → 下一帧 **p50 ≤ 16.7 ms**（基线 21.9 ms）、p90 ≤ 25 ms（基线 35.6 ms）。这是「录入卡顿」唯一可量化的验收线 |
| 11 | 自激回路消失 | P0-10 落地后重跑 `~/xinke-oa/.tmp-perf/m6.cjs`：2 个客户端零操作 62 秒，服务端 version **净增 0**（基线 8） |

## 10. 不在范围内

1. 不重构 `app_state` 单行全量存储（P2-1，需单独排期）。
2. 不引入 OpenTelemetry 全家桶（理由见 3.3）。

3. 不改现有 Playwright / ego-browser 体系。
4. 不做会话回放（rrweb / PostHog）。
5. 不接任何 SaaS 或境外服务。
6. 本轮不修「卡死」的根因 —— 本规格只保证下次能拿到现场。
7. 不做 APM 级别的图表、趋势、告警通知。
8. 不修自激回路（P0-10 只做「相同就不发 PUT」的最小短路；轮询改 SSE / 304、按域拆订阅都归 P2）。

## 11. 开放问题

| # | 问题 | 待谁定 |
| --- | --- | --- |
| 0 | **生产环境的 `/api/state` 到底多大？** 232 是 191 KB（415 条 auditLogs），生产可能到 MB 级。第 1.9 章的放大推算是线性的，真实斜率取决于这个数字 | **P1-9 落地后自动回答**，不用等人定 |
| 1 | 心跳间隔取 10 秒是否合适？（间隔越短捕获越准，localStorage 写入越频繁） | 落地时按实测调 |
| 2 | `crash-recovered` 的判定阈值：距上次心跳超过多少秒算「异常结束」？ | 同上 |
| 3 | 诊断面板是否需要「上报当前页面状态」的自由文本输入？ | 需产品确认（涉及 PII 输入） |
| 4 | sourcemap 归档保留几份？ | 落地时按磁盘余量定 |
| 5 | 表单输入延迟的目标线：p50 ≤ 16.7 ms（一帧）是否够？财务录入是连续打字，p90 可能比 p50 更贴近体感 | 落地 P0-11 后按实测与用户反馈调 |
| 6 | 自激回路的 P0-10 短路够不够？3 客户端时仍有 409 重试导致的 12 次 PUT | 观察一周，若仍增长则提前做 P2-2 |

## 12. 决策来源

本规格的边界由 Q1–Q9 九条决策锁定（2026-12-08 确认，全部采纳推荐答案）：

| 问题 | 决策 |
| --- | --- |
| Q1 地图终点 | 只产出规格，不要求本轮修掉卡死根因 |
| Q2 财务数据 | 一律不出服务器，只允许自托管或自研上报到自己的 `/api/` |
| Q3 卡死现场细节 | 用户无细节，转为建通用能力 |
| Q4 Out of scope | 不重构单行全量存储、不引入 OTel 全家桶、不改 Playwright 体系 |
| Q5 信号清单 | 要：JS 未捕获错误、React 错误边界覆盖表单弹窗层、未处理 Promise / 网络失败、longtask > 50ms、慢请求耗时、用户主动上报；不要会话回放 |
| Q6 脱敏 | 白名单：只报错误类型 / 堆栈 / 路由名 / 耗时数字 |
| Q7 存储 | JSONL 按天切、保留 30 天 + logrotate |
| Q8 查看入口 | SSH grep + 右上角隐藏诊断入口（管理员可见）；不做每日邮件汇总 |
| Q9 验收 | 在 232 上人为制造 4 类故障（抛异常、Promise 拒绝、接口 500、主线程阻塞 3 秒），每类都能在诊断面板与日志文件里查到带时间、路由、堆栈的记录 |
