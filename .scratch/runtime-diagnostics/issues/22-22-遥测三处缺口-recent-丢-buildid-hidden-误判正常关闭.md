<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-f104f2e2-5989217 -->
<!-- DSH-CREATED: 2026-12-08T21:27:15.080Z -->
# 22: 遥测三处缺口——recent 丢 buildId、hidden 误判正常关闭、413 用例不设防

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `/api/telemetry/recent` 返回的事件里带 `buildId`，且诊断面板显示正确的构建号
- [ ] 切标签页（hidden）后真崩溃，下次开页仍能报 `crash-recovered`
- [ ] chunked 无 content-length 的 50KB 请求返回 413；把累积判定改坏时该用例变红
- [ ] `clientAddress` 的无用 re-export 已删，`router.mjs` 仍正常
- [ ] 门禁全绿

## 来源

复核任务 t24 的三条 MEDIUM / LOW，都出在遥测链路上，合并成一张票。

## R-03（medium）：`/api/telemetry/recent` 永不返回 `buildId`

`server/telemetry.mjs:385` 的 `TELEMETRY_RECENT_EVENT_KEYS` 白名单不含 `buildId`，而写入侧 `:147-148` 明确把它落盘。`recentEvent`（`:405-425`）按白名单重建对象 → 读回来永远没有 `buildId`。

前端 `src/components/diagnostics.ts:196` 确实消费它（`build=${event.buildId}`）——所以诊断面板上的构建号永远是 `undefined`，票 09 的 sourcemap 定位在这条路上断掉。

**修法**：白名单补 `"buildId"`。

## R-04（medium）：`visibilitychange` 的 hidden 被当成「正常关闭」

`src/services/telemetry/install.ts:420` 的 `onVisibilityChange` 在 `visibilityState === 'hidden'` 时无条件 `heartbeat.markCleanExit()`。但切标签页、最小化、锁屏都触发 hidden，**hidden ≠ 关闭**。

后果：`src/services/telemetry/heartbeat.ts:196` 的 `hadCleanExit` 与 `:202` 的 `recovered` 判定失效——打过标记后即使真崩溃也判 `recovered = false`，崩溃恢复检测静默退化，而且没有任何日志暴露这件事。

**修法**：hidden 时只 flush、不标记；或改成 softHidden 时间戳方案（`< 30s` 且无心跳才算正常关闭）。无论哪种，补一条「hidden 之后重新 start 仍能识别崩溃」的用例。

## R-06（low）：413 用例只守住 content-length 那道闸

`tests/unit/telemetry/endpoint.spec.ts:213` 的 413 用例只覆盖「带 `content-length` 的超限请求」。破坏性实验：把 `readJsonBody` 的 data 累积判定删掉、只留 content-length 判断，**17 项仍全绿**——说明边读边判那条路径没有任何用例保护。

**修法**：补一条 chunked、无 `content-length`、发 50KB 的用例，断言 413。

## R-07（low）：`clientAddress` 无用 re-export

`server/telemetry.mjs:542` 的 `clientAddress` 导入后本模块零使用，只原样 re-export，而唯一导入方 `server/router.mjs:27` 并不需要它。删掉。

## 验收


## 进度
