<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-BLOCKED-BY: 05 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-67a9cd08-5989105 -->
<!-- DSH-CREATED: 2026-12-08T12:05:06.462Z -->
# 06: 前端错误事件接入：四类来源带 route 与 buildId 落进同一套日志

**What to build:** 在 #05 已打通的 `POST /api/telemetry` 路径上加事件维度。**端点沿用 #05 的 `/api/telemetry`，不要新开 `/client/events`** —— 那是票面旧版本写错的，spec:8 只定义了这一个上报端点，所有事件（错误、性能、心跳）都走它，靠 `kind` 字段区分。

把前端错误按来源分成四类，映射到 spec:9 的 `Event` 结构里的 `kind` 与 `source`：

| 来源 | `kind` | `source` |
|---|---|---|
| React 错误边界捕获 | `error` | `errorBoundary` |
| `unhandledrejection` | `rejection` | `unhandledrejection` |
| `window` 的 `error` 事件 | `error` | `windowError` |
| `console.error` 包装 | `error` | `consoleError` |

每条事件带 `route`（**只留 pathname**，≤200）、`message`（≤500）、`stack`（≤8000，**只留前 20 帧**）、`meta.component`（组件名）、`meta.boundary`（边界名，仅 errorBoundary 有）。`meta` 的键受 spec:20 白名单限制，只允许 `component` / `boundary` / `attempt` / `status`，**不合规的键直接丢弃**。

`buildId`：构建时注入的应用版本标识，用于 #09 区分构建。放进 `meta` 之外——它是事件的一等字段，不塞进受白名单限制的 `meta`。

**`autoTrack` 默认关，且开启后也不发事件、只做内存计数**（2026-12-08 按实际实现修正，原写「1 秒内多次埋点合并为一条」）。理由：`autoTrack` 是埋点（analytics）不是错误事件（telemetry），若合并成一条写进 `var/telemetry/`，会把用户操作序列混进故障排查日志、稀释信噪比，也与 spec 里 `kind` 是错误类枚举冲突；而且「合并成一条」同样做不到「不记内容」——埋点名本身就是内容。现在的契约：默认关时 `track === undefined`；开启后 1 秒节流，窗口内多次调用只累加计数，`autoTrackStats()` 返回 `{count, lastAt}`，`collector.size() === 0`、`transport.batches` 为空，stats 的 JSON 里不含埋点名。

**不要做**：不接 #07 的性能与心跳、不接 #08 的面板、不做 `configId`（spec 里没有这个概念，`buildId` 已足够区分构建）。

**Blocked by:** 05

**Status:** resolved

- [x] 四类来源各自能在日志里被区分（`source` 字段不同，`kind` 按上表）
- [x] 每条事件带 `route`、`meta.component`、`buildId`，能定位到出错页面
- [x] `route` 只留 pathname：传 `/a/../b?x=1` 时落盘只有 `/b`（spec:19、spec:182 的路径穿越用例）
- [x] `stack` 超 8000 截断、只留前 20 帧；`message` 超 500 截断
- [x] `meta` 含白名单外的键时该键被丢弃，不是整条事件被拒
- [x] `autoTrack` 默认关闭；开启后只做内存计数、不发事件、不记内容
- [x] 事件与 #05 的错误写在同一套 `var/telemetry/` NDJSON 里，可被同一个 jq 过滤
- [x] 单测覆盖四类映射、截断、白名单丢弃、节流
- [x] 门禁全绿

## 验收记录（2026-12-08 收口）

提交 `db980ac`（`ticket/06-error-events`），合并 `9d7426c`。gate exit=0，185 files / 1218 passed | 1 skipped。

**buildId 真实值 = `db980ac`**（`git rev-parse --short HEAD`）。产物确认：`grep -o '.\{0,40\}db980ac.\{0,40\}' dist/assets/index-Be_R8jOM.js` → `function Ex(){return"db980ac"}`，`__BUILD_ID__` 残留计数 **0**。两路兜底也测了：`BUILD_ID=ci-build-20261208 npm run build` 产物出现 `return"ci-build-20261208"`（环境变量优先）；把 worktree 复制到无 `.git` 的目录再 `vite build`，exit=0 不抛，产物保留 `typeof __BUILD_ID__=="string"&&__BUILD_ID__?...`（未注入时安全降级）。

**232 端到端实测**（临时实例 18999 + 库副本，8788 全程未碰，收尾复查 `GET /` → 200、systemd active）：Playwright 登录 admin/admin123，页内触发三类来源 → POST **204**，落盘 `var/telemetry/2026-12-08.jsonl` 三条事件全带 `"buildId":"db980ac"`、`"route":"/"`，`source` 分别为 `windowError` / `unhandledrejection` / `consoleError`。路径穿越 + 白名单：传 `route:"/a/../b?x=1"`、meta 塞 `formValue`/`cookie`/`customerName` → 落盘 `"route":"/b"`，`meta` 只剩 `{"component":"ProbePanel"}`，整条事件没被拒（204）。同一文件一条 jq 出全部四类。

**一处未做浏览器实测的偏离**：React 边界（`errorBoundary`）那一路在浏览器里得真实组件抛错才触发，没有为了它往 App 里塞抛错代码（`src/components/` 不在本票 inScope），改由 `install.spec.ts:169` 单测守住映射——三钩子 `source` 同为 `errorBoundary`，靠 `meta.boundary` 取 `root`/`error-boundary`/`recoverable` 区分。

## Comments

### local — 2026-12-08T14:55:49.277Z
票面正文已按实际实现修正 `autoTrack` 的口径（第 24 行与第 37 行两处）。

原文写「1 秒内多次埋点合并为一条」，实现改成了**只做内存计数、不发事件**——这是队长在派发时定的口径，理由是：`autoTrack` 是埋点（analytics）不是错误事件（telemetry），若合并成一条事件写进 `var/telemetry/`，会把用户操作序列混进故障排查日志，稀释信噪比，也与 spec 里「Event 的 kind 是错误类枚举」冲突。合并成一条同样做不到「不记内容」的保证——埋点名本身就是内容。

现在的契约：

- 默认关，`track === undefined`
- 开启后 1 秒节流，节流窗口内多次调用**只累加计数**，`autoTrackStats()` 返回 `{count, lastAt}`
- `collector.size() === 0`、`transport.batches` 为空——不产生任何事件
- `autoTrackStats()` 的 JSON 里不含埋点名

单测已守：`install.spec.ts` 里「1 秒内 5 次 → count===1 且 collector.size()===0、transport.batches 为空」「stats 的 JSON 里不含埋点名」。

另记一处偏离：React 边界（`errorBoundary`）那一路在浏览器里得真实组件抛错才触发，没有为了它往 App 里塞抛错代码（`src/components/` 不在本票 inScope），改由 `install.spec.ts:169` 单测守住映射——三钩子 `source` 同为 `errorBoundary`，靠 `meta.boundary` 取 `root`/`error-boundary`/`recoverable` 区分。232 上实测到的三类来源是 `windowError`/`unhandledrejection`/`consoleError`，`errorBoundary` 靠单测覆盖。

### local — 2026-12-08T15:34:26.578Z
四类错误来源（windowError/unhandledrejection/consoleError/errorBoundary）接入同一套遥测，事件带 route、meta.component、buildId（真实值 db980ac，vite define 注入且无标识符残留）；route 只留 pathname、meta 白名单外键被丢弃、stack 截断 20 帧；232 实测三类来源 POST 204 落盘；已知遗留：autoTrack 按队长口径只做内存计数不发事件（偏离票面旧文「合并为一条」，已在本票正文对齐），errorBoundary 一路仅单测守映射

## 进度

- 进度：100%（2026-12-08T23:34:26+08:00）：提交 db980ac 合并为 9d7426c；232 实测 204 落盘带 buildId；gate exit=0（180 files / 1157 passed）