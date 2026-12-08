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

**`autoTrack` 默认关**。开启后节流 1 秒（1 秒内多次埋点合并为一条），且**只记埋点不记内容**——不记任何 DOM 文本、表单值、业务数据。

**不要做**：不接 #07 的性能与心跳、不接 #08 的面板、不做 `configId`（spec 里没有这个概念，`buildId` 已足够区分构建）。

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] 四类来源各自能在日志里被区分（`source` 字段不同，`kind` 按上表）
- [ ] 每条事件带 `route`、`meta.component`、`buildId`，能定位到出错页面
- [ ] `route` 只留 pathname：传 `/a/../b?x=1` 时落盘只有 `/b`（spec:19、spec:182 的路径穿越用例）
- [ ] `stack` 超 8000 截断、只留前 20 帧；`message` 超 500 截断
- [ ] `meta` 含白名单外的键时该键被丢弃，不是整条事件被拒
- [ ] `autoTrack` 默认关闭；开启后 1 秒内多次埋点合并为一条，且不记内容
- [ ] 事件与 #05 的错误写在同一套 `var/telemetry/` NDJSON 里，可被同一个 jq 过滤
- [ ] 单测覆盖四类映射、截断、白名单丢弃、节流
- [ ] 门禁全绿

## 进度