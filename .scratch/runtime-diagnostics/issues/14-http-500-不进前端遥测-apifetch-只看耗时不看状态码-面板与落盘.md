<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-aed67846-5989162 -->
<!-- DSH-CREATED: 2026-12-08T16:53:30.844Z -->
# 14: HTTP 500 不进前端遥测：apiFetch 只看耗时不看状态码，面板与落盘日志都查不到

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## 现象

票 11 在 232 上验收「四类故障各能在诊断面板与日志文件里查到」时，第 4 类（接口 500）**不成立**。

真实 500 由产品代码里已有的出口造出：把 `/tmp` 副本 sqlite 的 `app_state.payload` 改成非法 JSON → `readState()` reject → `serveUpload` 的 `.catch` → `send(res,500,{error:"File read failed"})`（`server/handlers/uploads.mjs:10-13`）。

请求确实拿到 500：`GET /uploads/__t11_500__.png → {"status":500,"body":"{\"error\":\"File read failed\"}"}`。

- 后端 pino 有记录：`{"statusCode":500,"url":"/uploads/__t11_500__.png","responseTime":4,"error":{"type":"Error","message":"failed with status code 500"},"msg":"request failed"}` —— 但**没有堆栈**。
- 诊断面板里过滤 `500|File read|uploads`：`[]`
- `var/telemetry/2026-12-08.jsonl` 里同样为空

## 根因

1. `src/services/apiClient.ts:31-45` 的 `apiFetch` 只在 `durationMs > SLOW_REQUEST_THRESHOLD_MS`（3000 ms）时上报慢请求，**完全不检查 `response.status`**。
2. `src/services/telemetry/errorSources.ts:26-30` 的 `ErrorSourceKind` 只有 `errorBoundary | unhandledrejection | windowError | consoleError` 四种，没有「HTTP 错误」来源。

两处叠加：500 从来不会进前端遥测。

## 影响

用户侧看到「保存失败」时，前端遥测里查不到那次 500；只能靠后端日志对时间，而两端没有共同关联键（前端 `reqId` 与后端 `reqId` 不是同一个）。

## 建议改法

`apiFetch` 在 `!response.ok` 时上报一条 `httpError` 事件，带 `status`、`route`、`reqId`（读响应头 `x-request-id`，没有就自己生成并透传）。`errorSources.ts` 加一个 `httpError` 来源。同时让后端 500 的 pino 记录带上 `err.stack`——现在 `error.type/message` 有、堆栈没有，定位不到具体是哪一行抛的。

## 证据

`.agents/worktrees/t11/docs/archive/acceptance/runtime-diagnostics-232-2026-12-09.md` 第一节第 4 小节与「缺陷 D1」。

## 进度
