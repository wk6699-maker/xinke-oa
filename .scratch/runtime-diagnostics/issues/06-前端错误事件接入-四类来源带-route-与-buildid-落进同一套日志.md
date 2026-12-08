<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-BLOCKED-BY: 05 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-67a9cd08-5989105 -->
<!-- DSH-CREATED: 2026-12-08T12:05:06.462Z -->
# 06: 前端错误事件接入：四类来源带 route 与 buildId 落进同一套日志

**What to build:** 在 #05 已有的上报路径上加事件维度：把前端错误按来源分成 errorBoundary / unhandledrejection / windowError / consoleError 四类，每条事件带上 type、message、stack、route、component、buildId，从服务端 `/client/events` 入口进来后落进与普通日志同一套 NDJSON。再加两条：`autoTrack` 默认关、开启后节流 1 秒且只记埋点不记内容；每个事件带 buildId 与 configId 指纹，用来在 #09 还原堆栈时区分构建。

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] 四类来源的事件各自能在日志里被区分出来（type 字段不同）
- [ ] 每条事件带 route、component、buildId，能定位到出错页面
- [ ] autoTrack 默认关闭；开启后 1 秒内多次埋点合并为一条
- [ ] 事件日志与普通日志写在同一套 NDJSON 里，可被同一个 jq 过滤
- [ ] 单测覆盖四类映射与节流
- [ ] 门禁全绿

## 进度
