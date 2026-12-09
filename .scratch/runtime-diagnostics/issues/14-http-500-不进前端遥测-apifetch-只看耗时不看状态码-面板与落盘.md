<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-aed67846-5989162 -->
<!-- DSH-CREATED: 2026-12-08T16:53:30.844Z -->
# 14: HTTP 500 不进前端遥测：apiFetch 只看耗时不看状态码，面板与落盘日志都查不到

**What to build:** `apiFetch` 在 `!response.ok` 时上报一条 `httpError` 事件（带 `status` 与响应头 `x-request-id`）；`errorSources.ts` 增加 `httpError` 来源；后端 500 的 pino 记录带上真实堆栈，不再只有 `error.type/message`。

**Blocked by:** None (can start immediately)

**Status:** resolved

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

## Comments

### local — 2026-12-08T18:13:54.057Z

### local — 2026-12-08T19:22:25.539Z
t16 提交 fe484d1（合并 9198064）修好：apiFetch 在 !response.ok 时上报 httpError 事件（带 status 与 x-request-id），server/handlers/uploads.mjs 改 return serveUpload(...)、server/router.mjs:185 改 return route.handler(...)，错误重新流到 boundary。232 实测面板与落盘同一条真实 500，后端堆栈指向 serveUpload (server/uploads.mjs:104:28) 无 pino-http 内部帧。gate exit=0（187 文件 / 1259 passed）。
## 已修复（t16 / impl-a，提交 `fe484d1`，合并 `9198064`）

**票面根因有一处偏差，实施时已更正**：票面写 500 走 `serveUpload` 的 `.catch` → `{"error":"File read failed"}`，实际 `server/uploads.mjs:132-134` 那个 catch 已经把「文件读不到」降级成 404；`readState()` 这类真异常是从 `handleUploadRead` 冒泡的。

真正的断链有两层，都在 `server/`：

1. `server/handlers/uploads.mjs:9-14` 的 `void serveUpload(...).catch(...)` 自己把错误吞掉，且 `void` 让函数返回 `undefined`——错误对象根本没到 `server/logging.mjs` 的 boundary。
2. `server/router.mjs:185` 的 `route.handler(req, res, pathname, match, deps);` **丢弃了 handler 的返回值**，`createRequestBoundary` 里 `result && typeof result.then === "function"` 永远判不到。

### 修法（7 文件，全在 inScope）

- `src/services/apiClient.ts`：新增 `setHttpErrorReporter` 注入点，`!response.ok` 时上报；`reqId` 读响应头 `x-request-id`。
- `src/services/telemetry/errorSources.ts`：`ErrorSourceKind` 加 `httpError` → `kind='error'`；`ErrorInput` 加 `status`/`durationMs`。
- `server/handlers/uploads.mjs`：改 `return serveUpload(...)`，去掉本地 catch。
- `server/router.mjs`：`:185` 改 `return route.handler(...)`，`serveStatic` 一并 return。
- 事件口径：`route` 仍是「哪一页」，「哪个接口失败」进 `message`，`status` 落 `meta.status`（符合 spec 的 meta 键白名单）。

### 验收（232 实测，六条全过）

- 面板与落盘同一条真实 500：`{"kind":"error","at":"2026-12-08T18:09:54.225Z","route":"/","message":"HTTP 500 /api/auth/login (reqId=17f6bfc6-…)","source":"httpError","durationMs":34,"meta":{"status":500}}`；面板显示 `error · HTTP 500 /api/auth/login · 34ms`，`POST /api/telemetry` → 204。
- 后端堆栈指向真源：`event=request_handler_error`、`err.type=SyntaxError`、栈帧 `at serveUpload (…/server/uploads.mjs:104:28)` → `at handleUploadRead (…/server/handlers/uploads.mjs:22:10)`，**无 pino-http 内部帧**。
- 8788（PID 353300）全程未动，破坏只在 `/tmp/xinke-t14/db.sqlite` 副本且已恢复。
- 合并后 gate：187 文件 / 1259 passed | 1 skipped，check-size 344、check-boundaries 321、check-ui 通过，exit=0。

### 顺带记下的东西

- `docs/tests-registry.md` 的补登由队长在合并时完成（提交 `479cc4d`）——t16 提交时该文件不在 inScope。
- **给票 11 复验用的造 500 手法**：库副本 `app_state.payload` 里 `users` 从数组改成字符串 → `handleLogin` 抛 TypeError → `server/handlers/auth.mjs:161` 的 500。**顺序关键**：先正常登录拿 `xinke_session` cookie → 破坏库 → 触发 500 → **立刻恢复库** → 等 ≥9 秒 flush。顺序错了 `POST /api/telemetry` 自己会 401，事件落不了盘。

响应体已统一成 `{"error":"internal_error","reqId":…}`，`src/` 与 `tests/` 无任何代码依赖旧的 `"File read failed"` 字符串。

## 进度
