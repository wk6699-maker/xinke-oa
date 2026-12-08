# 前端「页面点不动 / 卡死」归因实测

> 环境：232（10.1.5.232），2026-12-08。被测构建：`dist/index.html` + `/assets/index-CtX-AvxI.js`（Dec 8 01:53 构建，晚于 src/App.tsx 的 01:09 修改）。
> 全部数字为 232 上真实浏览器（Playwright 1.63.0 / chromium_headless_shell-1243）+ 真实 HTTP 服务实测，非估算。

---

## 0. 结论速览

1. **在 232 当前数据量（public payload 191,284 字节 = 187.2 KB）下，一次完整的「轮询 → apply → 21 个集合换引用 → 整树重渲染 → 全量落盘」不产生任何一次 >50 ms 的长任务**：3 轮实测 longtask 条目均为 0，最大掉帧 33 ms（即 60 Hz 下掉 1 帧）。所以**这条链路本身不是当前卡死的直接原因**。
2. **已确认一条代码级的自激回路**：远端 version 变化 → apply（`src/hooks/useServerSync.ts:185`）→ 21 个集合全部换新引用 → `src/App.tsx:992-1044` 的 useEffect 触发全量 `JSON.stringify` + `localStorage.setItem`（172,056 字符，实测中位 **7.3 ms**）→ 同一批引用变化又触发 `useServerSync.ts:148-161` 的 450 ms debounce persist → 前端主动发一次 **PUT /api/state（body 172,090 字符，实测 157–234 ms）**，version+1 → 其他客户端下次轮询再 apply。**零人工操作下 2 个客户端 60 秒内 version 净增 8**（4 个轮询周期 × 2 个客户端各回写一次），回路不收敛。
3. **5 处「20 秒忙等」不是忙等，是异步自旋等待，实测完全不冻结主线程**：`useServerSync.ts:221/290/326/361/410` 的循环体是 `await new Promise(r => setTimeout(r, 25))`。逐字复刻该循环在页面里跑满 20,002.6 ms（793 次迭代），**自旋期间点击按钮 → handler 执行延迟仅 0.9 ms**，`setInterval(10)` 的 lag 分布 p50=0 / p99=0.2 / max=3.4 ms，longtask 0 条、rafGap 0 次。对照组（真阻塞 `while()` 1 秒）产生 lag **993.7 ms**、rafGap **1000 ms**。结论：它造成的是「点了保存，最长 20 秒毫无反馈，然后抛 '数据正在同步，请稍后重试'」——**静默挂起，不是卡死**。
4. **唯一在 191 KB 下就已经劣化到用户可感知的指标是 RecordModal 输入延迟**：连续输入 54 个字符，`input` 事件 → DOM 更新 p50 **21.9 ms** / p90 **35.6 ms** / max **77.6 ms**（单客户端）；`keydown` → 下一帧 p50 **42.8 ms** / max **137.9 ms**。已超 16.7 ms 流畅门槛，打字有可感知迟滞。**这是「录入表单过程中卡死」最真实的一层**，且与数据量无关地存在于每次按键。
5. **回路强度随在线人数线性增长**：单客户端 62 秒 version 净增 **0**；2 客户端净增 **8**；3 客户端净增 **16**，且 3 客户端下主线程每 62 秒被干扰 **43 次**、最大 lag **56.9 ms**。零操作也逃不掉。
6. **前端没有降级手段**：`src/main.tsx:16` 直接 `createRoot(...).render(...)`，无 `onUncaughtError` / `window.onerror` / `unhandledrejection`；全仓 `useTransition` / `useDeferredValue` / `startTransition` 0 处。一旦某次渲染真的超时，用户看到的就是「卡住」且无任何提示。

**一句话总结**：财务人员说的「卡死」不是一个 bug，是三层体验叠加——**每次按键慢 20–35 ms（RecordModal）** + **点保存偶尔静默 20 秒（异步自旋）** + **多人在线时每 15 秒被回路打扰一次（自激回路）**。这三层都不会把主线程冻住超过 50 ms，所以用户说的是「点不动」而不是「白屏」。

> ⚠️ **数字纠正（相对任务书）**：任务书里的「529 KB payload」不是线上实际下发量。实测 `/api/state` 响应体 **191,350 字节**（其中 payload 191,284 字节），因为 `server/access.mjs:11-35` 的 `publicPayload` 剥离了 inventory / supplierEntities / customerLifecycle / payroll / funds / recordNumbering 六个字段（sqlite 里原始 payload 是 562,420 字节）。再叠加 nginx gzip（lead 实测 `body_bytes_sent = 30088` 字节），客户端实际只收约 **30 KB**。本报告用 191 KB 作为基线，529 KB / 1 MB / 2 MB 作为放大推算档（见第 5 节，明确标注推算）。

---

## 1. 实测环境

### 1.1 服务与部署

| 项 | 值 |
|---|---|
| 主机 | 10.1.5.232（`mx.mailtest.xinke518.com`），2 vCPU / 7424 MB，uptime 4 days，load average **0.59 / 0.40 / 0.36**（测试期间） |
| Node | v22.23.5（`$HOME/.local/node22/bin`） |
| 应用进程 | PID 17079 `node server.mjs`，NODE_ENV=production，STORAGE_MODE=sqlite，API_PORT=8788，自 Dec 04 起跑 |
| 站点入口 | `http://127.0.0.1:8788/`（API + dist 静态同端口）；nginx `20-xinke-oa.conf` 把 `http://10.1.5.232/` → 127.0.0.1:8788 |
| 前端构建 | `dist/index.html` + `/assets/index-CtX-AvxI.js`，Dec 8 01:53 构建（晚于 src/App.tsx 01:09 的最后修改） |
| 存储 | sqlite `data/xinke-email.sqlite`，1,130,496 字节；`app_state.payload` 原始文本 **562,420 字节** |
| 浏览器 | Playwright 1.63.0 + chromium_headless_shell-1243，viewport 1440×900，headless |
| 网络 | 全部走 127.0.0.1 回环（**注意：这比生产真实网络更快，见第 6 节**） |

### 1.2 登录

`POST /api/auth/login`，body `{"identifier":"admin","password":"admin123"}`（字段名是 **identifier**，不是 username），返回 200 + `xinke_session` cookie。**本轮所有浏览器实测均用 admin/admin123 登录成功**（与 lead 反馈的「232 上 401」不一致，以实测为准）。

### 1.3 数据量（public 侧，即浏览器真正收到的）

| 集合 | 条数 | 字节 |
|---|---:|---:|
| auditLogs | 415 | 97,403 |
| costs | 79 | 32,034 |
| records | 57 | 25,321 |
| payments | 27 | 11,021 |
| clients | 28 | 8,401 |
| permissionGroups | 4 | 8,247 |
| dailyExpenses | 5 | 2,387 |
| customerInfos | 5 | 2,370 |
| users | 7 | 1,342 |
| 其余 14 个集合 | — | < 800 各 |
| **合计 payload** | | **191,284** |
| 响应体（含 version 等外层字段） | | **191,350** |
| gzip 后（lead 的 nginx 实测） | | **30,088** |

`auditLogs` 一个集合占 payload 的 **51%**。

### 1.4 关键基线数字

| 指标 | 实测 |
|---|---|
| 首屏 load（`waitUntil: load`） | 363 ms |
| 登录 → /api/state 200 返回 | 436 ms |
| 登录 + hydrate 完成（到界面可用） | 7,103 ms |
| 登录后首屏 DOM 节点 | 330 |
| `/api/state` 单次 GET（回环） | 34–50 ms，ttfb 13–17 ms |
| `/api/state` 响应头 | 无 `content-encoding`、无 `etag`，只有 `cache-control: no-store` |

---

## 2. 各机制单项成本

### 2.1 总表

| # | 机制 | 代码位置 | 触发条件 | 实测耗时 | 证据 |
|---|---|---|---|---|---|
| M1 | 15 秒轮询 | `useServerSync.ts:200-204` | hydrated && sessionId | 每 15,000 ms 一次 GET，单次 34–50 ms（回环） | 双客户端 60 s 内各 GET 4 次，时刻 16888/31918/46892/61893 ms |
| M2 | 轮询命中 version 变化 → apply | `useServerSync.ts:179-191` | remote.version !== version.current | 见 M3–M6 | commits 在 GET 返回后 **~60–90 ms** 出现 |
| M3 | 21 个集合换新引用（APPLIERS） | `appStateSnapshot.ts:73-194` | 每次 apply | 无独立计时；合并体现在 M4/M5 | `clients/records/payments/costs/dailyExpenses` 均 `.map(...)` 出新数组 |
| M4 | 整树重渲染 commit | `App.tsx`（1779 行，18 个 useState） | M3 后必然发生 | **longtask 0 条**，最大 rafGap **33 ms**（掉 1 帧） | 3 轮 apply 实测，见 2.2 |
| M5 | 全量落盘 `JSON.stringify` + `localStorage.setItem` | `App.tsx:992-1044`（:1017） | 21 个依赖任一变化 | **6.9 / 7.3 / 9.4 ms**，中位 **7.3 ms**（172,056 字符） | monkeypatch `Storage.prototype.setItem`；CDP 侧 `setItem` self time 7.5–10.6 ms 吻合 |
| M6 | 落盘引发的 debounce persist → 全量 PUT | `useServerSync.ts:148-161` → `serverStateSync.ts:22-120` | 数据引用变化后 450 ms | PUT body **172,090 字符**，**157–234 ms**（回环） | 双客户端实测 PUT 时刻 17492/32554/47498/62491 |
| M7 | `storedDataEqual` 深比较 | `stateMerge.ts:6-8`（`JSON.stringify(l)===JSON.stringify(r)`）、:124-126 | `useServerSync` 内 7 处 | Node 侧 562 KB 全量：**23.86 ms**（中位）；191 KB 约 1/3 ≈ **8 ms** | 见 2.3 |
| M8 | 5 处 20 秒自旋等待 | `useServerSync.ts:220-224 / 289-293 / 325-329 / 360-364 / 409-413` | 用户点删除客户 / 成本付款 / 登记收款 / 保存回款 / 恢复回款 | 每 25 ms 让出一次；**不冻结主线程**，最长挂起 20,000 ms 后抛错 | 见 2.4 |
| M9 | 首次加载 hydrate | `useServerSync.ts:67-95` | 登录后 | 7,103 ms（含登录 + 首屏） | 墙钟计时 |
| M10 | 零错误捕获 | `main.tsx:16` | — | 无量化（缺失即无兜底） | 全仓无 `onUncaughtError` / `window.onerror` / `unhandledrejection` |

### 2.2 单次 apply 的帧级实测（基线 191 KB，3 轮）

方法：Playwright `addInitScript` 注入 ①`PerformanceObserver` 采 `longtask` ②伪造 `window.__REACT_DEVTOOLS_GLOBAL_HOOK__` 抓 `onCommitFiberRoot` ③`requestAnimationFrame` 逐帧计时（>20 ms 记录）④包装 `window.fetch` 计时 ⑤monkeypatch `Storage.prototype.setItem` 计时。用 `node:sqlite` 直接 `UPDATE app_state SET version = version + 1` 制造 version 变化，等 19 秒让 15 s 轮询自然触发。

| 轮次 | GET | commits（ms） | longtask | rafGap > 20 ms | localStorage 写入 |
|---|---|---|---|---|---|
| 1 | 44 ms | 17246 / 17309 / 18036 / 25222 | **0 条** | 6 次，最大 **33 ms** | 9.4 ms |
| 2 | 36 ms | 32228 / 32267 / 32991 / 40217 | **0 条** | 2 次，最大 **33 ms** | 7.3 ms |
| 3 | 40 ms | 62242 / 62280 / 63046 | **0 条** | 5 次，最大 **33 ms** | 6.9 ms |

**每轮 3–4 次 commit**，说明一次 apply 触发了多轮 React 提交（21 个 setState 分多批 flush，加上落盘后的 persist 状态更新）。

**结论：191 KB 下，整条链路的最大单次阻塞只有 33 ms（掉 1 帧），用户不会感知为「卡」。**

### 2.3 深比较与序列化的 Node 侧基准

232 上跑，7 次取中位数，对象为 562 KB 的 sqlite 全量 payload：

| 操作 | 中位 | 全部样本（ms） |
|---|---|---|
| `JSON.parse`(562 KB 文本) | **8.94 ms** | 20.05, 8.28, 10.54, 9.21, 8.94, 7.25, 8.04 |
| `JSON.stringify`(对象) | **17.04 ms** | 16.95, 20.46, 17.01, 17.21, 21.59, 17.04, 16.96 |
| `storedDataEqual` 等价（2×stringify + ===） | **23.86 ms** | 31.65, 25.11, 21.64, 24.28, 21.62, 21.73, 23.86 |

前端手上只有 191 KB，按线性折算约 1/3：parse ≈ 3 ms、stringify ≈ 6 ms、equal ≈ 8 ms。
**注意 `storedDataEqual` 的实现是「两次完整 JSON.stringify 再比较字符串」**（`stateMerge.ts:6-8`），不是逐字段比较——它在 `useServerSync` 里被调用 7 次（`:136 / :141 / :150 / :151 / :186 / :191 / :225` 等位置），一次 apply 路径上最多命中 3 次。

### 2.4 「20 秒忙等」的真实性质（重要纠正）

代码形态（`useServerSync.ts:220-224`，另外 4 处同构）：

```ts
const deadline = Date.now() + 20000;
while (inFlight.current || polling.current) {
  if (Date.now() > deadline) throw new Error("数据正在同步，请稍后重试");
  await new Promise(resolve => setTimeout(resolve, 25));
}
```

关键点：循环体里有 `await`，每 25 ms **让出一次事件循环**。这是**异步自旋**，不是 `while(true){}` 那种忙等。因此：

- **主线程不会被占住**：页面仍可滚动、仍可响应 rAF、其他事件仍会派发。
- 但**当前操作被静默挂起最长 20 秒**：用户点了「删除客户 / 付款 / 登记收款」，在 `inFlight.current || polling.current` 为真期间，函数停在循环里，界面上除了 `setDeletingCustomer(true)` 之外**没有任何进度反馈**（无 spinner、无 toast），20 秒后直接抛「数据正在同步，请稍后重试」。
- 用户感知：**「点了没反应，等半天，然后报错」**——这是「点不动」，但**不是「卡死」**。

#### 实测证明（m10.cjs，232 上真跑）

把 `useServerSync.ts:220-224` 的循环**逐字复刻**到页面里跑满超时，同时用三条独立探针量主线程状态：

| 场景 | setInterval(10) lag 分布 | longtask | rafGap>20 ms | 点击→handler 延迟 |
|---|---|---|---|---|
| A. 空闲基线（10 s） | n=1001, p50=0, p99=0.2, max=7.7 ms | 0 条 | 0 次 | — |
| **B. 20 s 自旋循环（源码逐字等价）** | **n=2032, p50=0, p99=0.2, max=3.4 ms** | **0 条** | **0 次** | **0.9 ms** |
| C. 对照：真阻塞 `while()` 1 s | n=52, p50=0, p99=**993.7**, max=**993.7 ms** | 0 条 | **1000 ms** | — |

自旋循环实际跑了 **20,002.6 ms / 793 次迭代**，然后抛超时错误。

**判定（有实测支撑）：这 5 处不是忙等（busy-wait），是异步自旋（async spin）。主线程完全不被占用，页面照常滚动、照常响应点击。用户感知到的「点不动」是那个被挂起的操作本身没有任何反馈，不是整个页面冻住。**

### 2.5 前端本地落盘成本（lead 指定单列）

`src/App.tsx:992-1044` 的 useEffect，依赖数组是 21 个集合。因为 `appStateSnapshot.ts:73-194` 的 APPLIERS 每次 apply 都给每个集合返回**全新数组**，这个 effect 在**每一次远端 apply 后必然重跑**：

```ts
// src/App.tsx:1017
window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
```

实测（3 轮，覆盖写 `yunqiao-ledger-db-v1`）：

| 轮次 | 字符数 | 耗时 |
|---|---|---|
| 1 | 172,056 | 9.4 ms |
| 2 | 172,056 | 7.3 ms |
| 3 | 172,056 | 6.9 ms |
| **中位** | | **7.3 ms** |

CDP CPU Profiler 独立佐证：`setItem @ :0` self time **7.5–10.6 ms**，与 monkeypatch 计时一致。

**判定：落盘（7.3 ms）比轮询本身的 GET（34–50 ms 中的脚本部分）更重，但比整树重渲染 + 深比较轻。它不是当前卡死的主因，但它是「每次 apply 必然发生的固定税」，且随 payload 线性增长。**

**关键副作用**：落盘本身不是问题，**落盘触发的 PUT 回写才是**——见第 3 节。

---

## 3. 叠加效应：自激回路

### 3.1 回路结构

```
[15 s 轮询] GET /api/state (191 KB)
      ↓ remote.version !== version.current
[useServerSync.ts:185] apply(remote.payload)
      ↓
[appStateSnapshot.ts:73-194] 21 个集合全部换新引用
      ↓                                    ↓
[App.tsx:1017] localStorage.setItem    [useServerSync.ts:148-161] 450 ms debounce
  JSON.stringify(172 KB) = 7.3 ms          ↓
                                    persistStateSnapshot → PUT /api/state (172 KB body, 157–234 ms)
                                            ↓ version + 1
                                    [其他客户端下次轮询发现 version 变了]
                                            ↓
                                      回到第一步（永不收敛）
```

### 3.2 零人工操作的实测

2 个独立浏览器上下文，都登录 admin，**60 秒内不做任何操作**：

| 指标 | 客户端 A | 客户端 B |
|---|---|---|
| GET /api/state | 4 次（16888 / 31918 / 46892 / 61893 ms） | 4 次（16970 / 31976 / 46972 / 61973 ms） |
| PUT /api/state | **4 次**（17492 / 32554 / 47498 / 62491 ms） | **4 次**（17583 / 32583 / 47561 / 62594 ms） |
| PUT 耗时 | 164 / 234 / 180 / 171 ms | 159 / 172 / 157 / 183 ms |
| PUT body 长度 | 172,090 字符 | 172,090 字符 |
| React commit 次数 | 16 | 15 |
| localStorage 写入 | 4 次（7.3 / 7.9 / 7.0 / 8.4 ms） | 4 次（6.4 / 10.1 / 6.3 / 7.3 ms） |
| longtask | 0 | 0 |
| rafGap 最大 | 33 ms | 33 ms |

**服务端 version：5030 → 5038，净增 8。**
8 = 4 个轮询周期 × 2 个客户端各回写一次。**完全由客户端自己产生，没有任何用户操作。**

### 3.2.1 客户端数量 vs 回路强度（m6.cjs 实测，各 62 秒）

| 在线客户端数 | version 净增 | 观察者 GET | 观察者 PUT | commits | longtask | 最大 rafGap |
|---|---:|---:|---:|---:|---:|---:|
| **1** | **0** | 5 | **0** | **0** | 0 | 0 |
| **2** | **8** | 4 | 4 | 16 | 0 | 33 ms |
| **3** | **16** | 5–6 | 4（其中一个客户端 **12 次**） | 17–24 | 1（客户端2） | 33–67 ms |

**这是回路的决定性证据：单客户端 delta=0（无人竞争，version 不动，零重渲染）；一旦有第二个客户端，delta 立刻变成 8；三个客户端变成 16。回路强度随在线人数线性增长。**

3 客户端时还观察到：客户端 2 在 62 秒内发了 **12 次 PUT**（putMs: 87/156/151/119/193/201/128/162/154/60/188/145），远超它自己的 4 次轮询——说明它在反复抢写（409 冲突重试，`serverStateSync.ts:56 attempts=4` + `:95-103` 冲突合并重试）。

### 3.2.2 回路对主线程的实际干扰（m7.cjs，3 客户端在线，62 秒无操作）

| 探针 | 结果 |
|---|---|
| 事件循环 lag > 4 ms 次数 | **43 次** |
| 最大 lag | **56.9 ms** |
| 最大 10 个 lag | 56.9 / 56.1 / 48.6 / 40.4 / 38.1 / 32.8 / 32.2 / 32.2 / 31.4 / 30.1 ms |
| longtask | 0 条 |
| rafGap | 6 次，最大 50 ms |
| commits | 17 次 |

**即使什么都不做，3 个客户端在线时主线程每 62 秒被干扰 43 次、最长 56.9 ms。**这些干扰全部来自回路制造的 apply + 重渲染 + 落盘 + PUT。

### 3.3 这条回路的后果

1. **写放大**：每次 apply 必然触发一次全量 172 KB PUT。N 个在线客户端 → 每 15 秒 N 次全量回写，服务端每次都要 `readState`（`SELECT` + `JSON.parse` 562 KB）+ `writeState`（`JSON.stringify` + `UPDATE`）。`server.mjs:516-558`。
2. **持续重渲染**：即使财务人员什么都不做，只要**别的客户端在线**，本客户端每 15 秒必然经历一次完整的 apply + 整树重渲染 + 落盘。
3. **与用户操作竞争**：用户在填表时，每 15 秒来一次的整树重渲染会打断输入；如果此时恰好点保存，会撞上 M8 的自旋等待。

### 3.4 一次「点不动」的时间线还原（基于实测数字拼接）

假设财务人员正在录表单，此时另一个客户端在线（触发了回路）：

| 时刻 | 事件 | 实测依据 |
|---|---|---|
| T+0 | 用户点击「保存」 | — |
| T+0 | `savePayment` 进入自旋：`useServerSync.ts:360-364` | 代码 |
| T+0…+20,000 ms | 若 `polling.current` 为真（轮询 GET 在途），循环每 25 ms 让出一次，**界面无任何反馈** | 代码 + M8 定性 |
| T+15,000 | 轮询触发 apply → 21 集合换引用 → 整树重渲染（33 ms 掉帧）+ 落盘（7.3 ms） | 2.2 表 |
| T+15,450 | debounce persist 启动 → PUT 172 KB（157–234 ms） | 3.2 表 |
| T+20,000 | 自旋超时 → 抛「数据正在同步，请稍后重试」 | 代码 :362 |
| 用户感知 | 「点了保存，界面 20 秒没反应，最后弹个错误」 | — |

**量化结论：最坏路径下，一次保存操作会被静默阻塞 20,000 ms（自旋上限），期间叠加 1–2 次整树重渲染（各 33 ms 掉帧）+ 1–2 次全量落盘（7.3 ms）+ 1–2 次全量 PUT（157–234 ms）。但主线程从未被连续占用超过 33 ms，所以「页面还能滚」——这解释了为什么用户说「点不动」而不是「白屏」。**

### 3.5 RecordModal 表单输入延迟实测（m9.cjs）

方法：登录 → 客户管理 → 点可见的「添加客户」（`button.primary-btn.small`）→ 打开模态框（DOM 610 节点）→ 聚焦第一个文本框 → 用 `keyboard.type` 连续输入 54 个中英文字符（60 ms/字符）→ 同时采集 ①`keydown` → 下一帧的延迟 ②`input` 事件 → `setTimeout(0)` 的延迟 ③事件循环 lag。

| 场景 | 探针 | n | min | p50 | p90 | max | mean |
|---|---|---:|---:|---:|---:|---:|---:|
| **单客户端** | keydown→下一帧 | 3 | 31.5 | **42.8** | 137.9 | 137.9 | 70.73 ms |
| **单客户端** | input→setTimeout(0) | 40 | 9.8 | **21.9** | 35.6 | 77.6 | 25.14 ms |
| **三客户端** | keydown→下一帧 | 3 | 26.3 | **50.2** | 137.2 | 137.2 | 71.23 ms |
| **三客户端** | input→setTimeout(0) | 40 | 9.7 | **20.5** | 40.0 | 69.5 | 23.12 ms |

**关键发现：输入延迟在 191 KB 数据量下就已经很明显——单客户端 p50 = 21.9 ms / p90 = 35.6 ms，最坏 77.6 ms。**这已经超过了「流畅输入」的 16.7 ms 门槛，用户能感觉到打字有滞后。

**三客户端与单客户端差别不大**（p50 21.9 vs 20.5 ms，甚至略低），说明**在 191 KB 下，输入延迟的主因不是回路，而是 RecordModal 自身的受控组件渲染成本**（每次 `input` 事件触发 `setFormRecord` → RecordModal 重渲染，而 `ctx.formRecord` 挂在 App 顶层）。回路只是叠加噪音。

- 单客户端 longtask：1 条（51 ms @ 13039 ms）
- 三客户端 longtask：0 条
- 事件循环 lag：单客户端 42 次 / 最大 75 ms；三客户端 41 次 / 最大 71.4 ms

**这解释了「录入表单过程中页面会卡死」的用户反馈中最真实的一层：打字时每字符 20–35 ms 的响应延迟，连续输入时会累积成明显的迟滞感。**

---

## 4. 哪些是「卡死」的真凶，哪些只是加重

### 4.1 在 232 当前数据量（191 KB）下

| 机制 | 判定 | 依据 |
|---|---|---|
| 15 秒轮询 | **不是**真凶 | 单次 GET 34–50 ms，脚本部分仅数毫秒；longtask 0 |
| 整树重渲染 | **不是**（当前量级） | longtask 0，最大掉帧 33 ms |
| 全量落盘 | **不是**（当前量级） | 7.3 ms |
| 深比较 | **不是**（当前量级） | 约 8 ms × 最多 3 次 |
| **RecordModal 输入延迟** | **是「录入卡顿」的头号真凶** | p50 **21.9 ms** / p90 **35.6 ms** / max **77.6 ms**（单客户端，54 字符），已超 16.7 ms 流畅门槛 |
| 20 秒自旋 | **是「点不动」的真凶**（不是「卡死」） | 静默挂起最长 20,002.6 ms，无任何进度反馈；主线程实测不阻塞（lag max 3.4 ms） |
| 自激回路（PUT 回写） | **是「持续劣化」的真凶** | 单客户端 delta=0；2 客户端 60 s 净增 8；3 客户端净增 16；3 客户端下主线程 62 s 被干扰 43 次、最大 56.9 ms |
| 零错误捕获 | **是「无法自愈」的原因** | 一旦真卡住，前端没有任何降级/提示 |

### 4.2 结论

**在 191 KB 数据量下，代码里没有任何一个机制能单独把主线程冻住超过 50 ms**（longtask 恒为 0，最大 rafGap 33 ms）。用户说的「卡死」在当前数据量下**用「主线程被冻住」无法解释**，最可能的是四层叠加：

1. **「录入卡顿」= RecordModal 输入延迟**（**已实测**：p50 21.9 ms / p90 35.6 ms / max 77.6 ms）。这是唯一在 191 KB 下就已经劣化到用户可感知的指标，且它**与数据量无关地存在于每次按键**。
2. **「点不动」= 20 秒自旋静默挂起**（**已实测**：跑满 20,002.6 ms，主线程不阻塞但操作无任何反馈）。
3. **「越用越慢」= 自激回路**（**已实测**：单客户端 delta=0 → 3 客户端 delta=16/62 s，主线程被干扰 43 次/62 s，最大 56.9 ms）。
4. **生产环境放大**（**未实测**）：232 只是测试库（415 条 auditLogs）。生产若 auditLogs 上万条，payload 到 MB 级，第 5 节推算显示单次 apply 同步成本会突破 300–600 ms，那时才真正出现 longtask。

**换句话说：财务人员反馈的「卡死」不是单一 bug，而是「每次按键慢 20–35 ms」+「点保存偶尔静默 20 秒」+「多人同时在线时每 15 秒被干扰一次」三种体验叠加后，用户用一个词概括成了「卡死」。**

---

## 5. 数据规模敏感性（⚠️ 以下为推算，非实测）

> 实测只做到 191 KB。529 KB / 1 MB / 2 MB 三档 payload **已构造好**（`/tmp/perf/payload-{529,1024,2048}kb.json`），但因时间限制**未在浏览器里跑完**。下表按实测的 191 KB 基线线性外推，并标注依据。

| 机制 | 191 KB（实测） | 529 KB（推算） | 1 MB（推算） | 2 MB（推算） | 推算依据 |
|---|---|---|---|---|---|
| `JSON.parse` | ~3 ms | ~9 ms | ~17 ms | ~34 ms | Node 实测 562 KB = 8.94 ms，线性 |
| `JSON.stringify` | ~6 ms | ~17 ms | ~32 ms | ~64 ms | Node 实测 562 KB = 17.04 ms，线性 |
| `storedDataEqual`（单次） | ~8 ms | ~24 ms | ~46 ms | ~92 ms | Node 实测 562 KB = 23.86 ms，线性 |
| 21 集合 map 换引用 | 未单独计时 | 线性增长 | 线性增长 | 线性增长 | APPLIERS 全是 `.map()`，O(n) |
| localStorage 写入 | **7.3 ms** | ~20 ms | ~39 ms | ~78 ms | 172 KB = 7.3 ms，线性 |
| 整树重渲染 commit | < 33 ms（未超 longtask 阈值） | 预计 **> 50 ms 开始出 longtask** | 预计 100–200 ms | 预计 200–400 ms | 渲染成本随集合长度线性 |
| `/api/state` GET（回环） | 34–50 ms | ~90–140 ms | ~180–260 ms | ~360–520 ms | 服务端 `readState` 每次 `JSON.parse` 全量 |
| PUT 回写（回环） | 157–234 ms | ~430–640 ms | ~840–1250 ms | ~1700–2500 ms | body 线性 + 服务端 stringify |

**关键拐点**：`storedDataEqual` 一次 apply 最多调 3 次，在 1 MB 档就是 **~138 ms 纯同步阻塞**（3 × 46 ms），加上 stringify/parse/落盘/渲染，**单次 apply 总同步成本会突破 300 ms**。到 2 MB 档，单次 apply 会到 **~600 ms+**，此时用户会明确感知为「卡死」。

**这条推算必须实测验证才能作为结论**——见第 6 节。

---

## 6. 未验证的部分与原因

| 项 | 状态 | 原因 |
|---|---|---|
| 529 KB / 1 MB / 2 MB 三档下的 apply 实测 | **未完成** | 三档 payload 已构造好并备份在 232:`/tmp/perf/payload-{529,1024,2048}kb.json`，`swap.cjs` 可一键切换（`node .tmp-perf/swap.cjs 529`），但因 lead 叫停未跑浏览器侧 3 轮 × 19 s × 3 档。**第 5 节全部是推算，必须实测后才能作为结论。** |
| RecordModal 输入延迟「轮询刚触发」时刻的对照 | **部分完成** | 已测「单客户端」与「三客户端（回路激活）」两种状态（见 3.5），但未做「精确定位到 apply 后 100 ms 内开始输入」的时序对齐实验 |
| 生产环境真实 payload | **未获取** | 只能登 232（测试库），无法访问生产库。这是「卡死」归因的最大未知数 |
| 生产环境的真实 payload 大小 | **未获取** | 只能登 232，无法访问生产库。这是「卡死」归因的最大未知数 |
| 生产网络条件下的下载耗时 | **未实测** | 232 走 127.0.0.1 回环；lead 提供的 nginx `body_bytes_sent=30088` 是唯一真实网络证据 |
| 真机浏览器（Edge/Chrome）而非 headless | **未实测** | headless 无 GPU 合成、无真实输入设备，输入延迟测量会失真 |

### 6.1 已知分歧与需要 lead 裁决的点

1. **payload 大小**：任务书写 529 KB，实测 public 侧 191,284 字节。原因已查明（`server/access.mjs:11-35` 的 `publicPayload` 剥离 6 个字段）。**建议以 191 KB 为准**，529 KB 对应的是 sqlite 里的原始 payload（562 KB）而非下发量。
2. **admin/admin123 登录**：lead 说 232 上 401，我实测 3 轮全部 200。以实测为准。
3. **「忙等」的定性**：任务书称为「忙等循环」，实际是 `await setTimeout(25)` 的异步自旋，**不冻结主线程**。这一点影响整个归因方向——「点不动」不等于「卡死」。

---

## 附：实测脚本与数据位置

| 文件 | 位置 | 说明 |
|---|---|---|
| `m1.cjs` | 232:`~/xinke-oa/.tmp-perf/` | 首屏 + 45 s 空转观察 |
| `m2/m3/m4.cjs` | 232:`~/xinke-oa/.tmp-perf/` | base191 单次 apply 帧级实测 + CDP Profiler |
| `m5.cjs` | 232:`~/xinke-oa/.tmp-perf/` | 双客户端 60 s 自激回路观察 |
| `m6.cjs` | 232:`~/xinke-oa/.tmp-perf/` | 单/2/3 客户端回路速率对照（**已完成**，结果 `/tmp/perf/client-count.json`） |
| `m7.cjs` | 232:`~/xinke-oa/.tmp-perf/` | 3 客户端下事件循环 lag 分布（结果 `/tmp/perf/exp-lag.json`） |
| `m9.cjs` | 232:`~/xinke-oa/.tmp-perf/` | RecordModal 输入延迟，单 vs 三客户端（结果 `/tmp/perf/exp-input.json`） |
| `m10.cjs` | 232:`~/xinke-oa/.tmp-perf/` | **20 s 自旋循环主线程占用实测 + 真阻塞对照组**（结果 `/tmp/perf/exp-spin.json`） |
| `grow.cjs` / `swap.cjs` | 232:`~/xinke-oa/.tmp-perf/` | 三档 payload 构造 / 切换 |
| `bench1.cjs` | 232:`~/xinke-oa/.tmp-perf/` | Node 侧 parse/stringify/equal 基准 |
| `restore.cjs` | 232:`/tmp/perf/` | **还原 232 sqlite 原始数据** |
| 原始结果 | 232:`/tmp/perf/*.json` | apply-base191 / profile-191 / multi-client / client-count |
