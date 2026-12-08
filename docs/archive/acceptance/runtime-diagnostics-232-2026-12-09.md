# 运行期诊断：232 端到端验收记录

日期：2026-12-09（Asia/Shanghai）。票 11（`#11`）。基线：集成分支 `feat/runtime-diagnostics` 顶点 `529c654`，含票 01–10 全部实现。

本记录只产证据，**未修改任何产品代码**。所有实测都在 232（`10.1.5.232`）上执行，本机只下发命令。

## 被测代码与实例

232 上的临时实例与集成分支顶点逐文件对齐（`md5sum` 比对，五份全等）：

| 文件 | md5 前 12 位 |
| --- | --- |
| `server/telemetryRetention.mjs` | `596f83c96595` |
| `server/telemetry.mjs` | `cf63879b6f26` |
| `server/logging.mjs` | `651cca0f4fde` |
| `server/static.mjs` | `4b83f758c7b7` |
| `scripts/telemetry-clean.mjs` | `24662a0d6729` |

实例：`/home/wangke/xinke-oa-acceptance`，`API_PORT=18999`、`SQLITE_PATH=/tmp/xinke-accept/xinke-email.sqlite`（生产库副本），`LOG_LEVEL=info`、`NODE_REPORTS_DIR=/home/wangke/xinke-oa-var/reports`。8788 常驻实例全程未重启、未改动。

## 一、四类故障：面板与日志文件两条链路

造法都是产品代码里真实存在的出口，不注入假代码。标记前缀 `T11C-<epoch>`，便于在两条链路上精确检索。

### 1. 同步抛异常（`windowError`）

页面自己的任务里 `throw`（`page.evaluate` 里直接 `throw` 会被 Playwright 吞掉，测不出产品行为——第一轮就是这么失败的）：

```js
await page.evaluate((t) => { setTimeout(() => { throw new Error(`${t}-SYNC 同步抛异常`); }, 0); }, tag);
```

面板与日志文件各一条：

```
kind=error source=windowError at=2026-12-08T16:45:38.070Z route=/ reqId=有 stack=有
```

### 2. 未处理 Promise 拒绝（`unhandledrejection`）

```js
await page.evaluate((t) => { setTimeout(() => { Promise.reject(new Error(`${t}-REJECT 未处理拒绝`)); }, 0); }, tag);
```

```
kind=rejection source=unhandledrejection at=2026-12-08T16:45:38.882Z route=/ reqId=有 stack=有
```

### 3. 主线程阻塞 3 秒（`longtask`）

```js
await page.evaluate(() => { setTimeout(() => { const t0 = performance.now(); while (performance.now() - t0 < 3000) {} }, 50); });
```

```
kind=longtask at=2026-12-08T16:45:42.740Z durationMs=3000 route=/ reqId=有
```

同一批里还有 `16:30:27.101Z`、`16:45:08.126Z` 两条 3000 ms 记录，`durationMs` 原样透传、未被截断。

**一个测量前提**：`page.evaluate` 的同步循环**不会**被 Chromium 记为 longtask（实测原生 `PerformanceObserver` 只收到 79 ms）。必须让页面自己的任务阻塞才测得出来——否则会误判「长任务采集失效」。

### 4. 接口返回 500 —— **未通过**

造法：把 `/tmp` 副本 sqlite 的 `app_state.payload` 改成非法 JSON，使 `readState()` reject，走 `serveUpload` 的 `.catch` → `send(res,500,{error:"File read failed"})`（`server/handlers/uploads.mjs:10-13`，产品代码里真实存在的 500 出口）。

请求确实拿到了 500：

```
GET /uploads/__t11_500__.png → {"status":500,"body":"{\"error\":\"File read failed\"}"}
```

后端 pino 日志有记录（含时间、路由、reqId、耗时），但**没有堆栈**：

```json
{"level":30,"reqId":"146fb626-...","method":"GET","url":"/uploads/__t11_500__.png","statusCode":500,"responseTime":4,"error":{"type":"Error","message":"failed with status code 500"},"msg":"request failed"}
```

**诊断面板与前端遥测落盘文件里都没有这条**：

```
面板里含 500 / File read / uploads 的: []
遥测文件 var/telemetry/2026-12-08.jsonl 里同样为空
```

根因（只读定位，未改）：`src/services/apiClient.ts:31-45` 的 `apiFetch` 只在 `durationMs > SLOW_REQUEST_THRESHOLD_MS`（3000 ms）时上报慢请求，**完全不检查 `response.status`**；`src/services/telemetry/errorSources.ts:26-30` 的 `ErrorSourceKind` 只有 `errorBoundary | unhandledrejection | windowError | consoleError` 四种，没有「HTTP 错误」来源。所以 500 从来不会进前端遥测。

结论：票面「每类都能在诊断面板**与**日志文件里查到带时间、路由、堆栈的记录」这条，**第 4 类不成立**。详见文末缺陷 D1（已开票 #14）。

## 二、输入延迟回归

口径照票 01：54 字符、`input` → 下一帧（`setTimeout(0)`）、p50 ≤ 16.7 ms、p90 ≤ 25 ms。被测框是费用明细弹窗备注框（`textarea[placeholder="填写服务内容或收款备注"]`）。

**合成事件口径**（三轮）：

```
轮 1: n=54 p50=4.3 p90=4.5 max=7
轮 2: n=54 p50=4.3 p90=4.9 max=7.1
轮 3: n=54 p50=4.3 p90=5   max=5.5
```

**真实键盘口径**（`page.keyboard.type`，页面内监听 `input` 事件计时，三轮）：

```
轮 1: n=54 p50=2.2 p90=5.4 max=20
轮 2: n=54 p50=2.0 p90=8.3 max=16
轮 3: n=54 p50=0.9 p90=2.4 max=6.9
```

两种口径都达标，真实键盘更快（更接近用户实际操作）。输入后内容长度 54，未丢字符。

**与基线对照**：

| 阶段 | p50 | p90 |
| --- | --- | --- |
| 票 01 改动前（同机基线） | 52.5 / 54.1 / 42.4 | 71.3 / 74.0 / 68.5 |
| 票 01 改动后（票面记录） | 12.8 / 12.3 / 12.4 | 18.1 / 15.3 / 18.9 |
| 本次（集成分支，合成事件） | 4.3 / 4.3 / 4.3 | 4.5 / 4.9 / 5.0 |
| 本次（集成分支，真实键盘） | 2.2 / 2.0 / 0.9 | 5.4 / 8.3 / 2.4 |

本次比票 01 单独验收时还低，合理原因：本次跑在集成分支上，票 03 的写回短路同时生效，空闲期不再有周期性写回干扰主线程。

## 三、自激回路消失

2 个独立 browser context 各登录一次，两页都不操作，等 62 秒，前后各 `GET /api/state` 读 `version`：

```
before version: 5099
after  version: 5099
RESULT clients=2 seconds=62 before=5099 after=5099 delta=0
```

净增 0。基线（票 03 改动前同机旧代码，2 客户端 62 秒）净增 8。

## 四、sourcemap 不对外

磁盘上确实有 `.map`（`dist/assets/*.map`，最大 410897 字节），对外请求一律 404：

```
FundsAccounts-DH69iYx5.js.map   → 404 (21B)
InventoryPanel-BbGjEyiK.js.map  → 404 (21B)
InvoiceLedger-CnH4ZiE3.js.map   → 404 (21B)
```

绕过尝试全部 404：

```
/assets/__t11_probe__.js.map     → 404
/assets/__t11_probe__.js.MAP     → 404
/assets/__t11_probe__.js%2emap   → 404
/assets/__t11_probe__.js.map%00  → 404
/assets/__t11_probe__.js.map/    → 404
/assets//__t11_probe__.js.map    → 404
/assets/./__t11_probe__.js.map   → 404
```

对照：存在的 `.js` 返回 200（`FundsAccounts-DH69iYx5.js → 200`）。构建产物里 `sourceMappingURL` 出现 0 次（`hidden` 模式）。

**顺带核了一条不是缺陷的现象**：`curl --path-as-is /../server/config.mjs` 与 `/assets/../../server/config.mjs` 都返回 **200**，但返回体是 SPA 回退的 `index.html`（937 字节，与 `dist/index.html` 同长），不是源码泄漏。`server/static.mjs` 的路径穿越拦截正常。

## 五、票 02「正在同步」

走票 02 已接线的路径：客户详情 → 回款明细 → 添加回款 → 填全必填项 → 保存。用 `page.route` 把 `POST /api/customer-receipts` 延迟 3 秒，制造可观测窗口：

```
点击前按钮: "添加回款" disabled: false
拦截到 POST /api/customer-receipts，延迟 3 秒
  +0ms   正在同步=true  按钮=[{"t":"正在同步","d":true}]
  +300ms 正在同步=true  按钮=[{"t":"正在同步","d":true}]
  ...
  +3000ms 正在同步=true 按钮=[{"t":"正在同步","d":true}]
  +3300ms 正在同步=true 按钮=[]        ← 请求放行，弹窗已关闭
POST 拦截次数: 1
出现过「正在同步」: true
同步中按钮 disabled: true
```

按钮文案在请求在飞期间变成「正在同步」且 `disabled=true`，请求完成后弹窗关闭。实测可见，不用等 20 秒。

**但费用明细弹窗没有接入票 02**：同一条路径上点「保存费用明细」并延迟请求，全程 `正在同步=false`，按钮文案始终是「保存费用明细」、`disabled=false`。`src/components/RecordModal.tsx:240` 用的是自己的 `recordSaving ? "正在保存" : "保存费用明细"`，没走 `syncFeedback.ts` 的 `saveFeedback/saveButtonLabel`。票 02 的接线点只有 `CostEditModal.tsx` 与 `PaymentModal.tsx` 两处。详见缺陷 D2（已开票 #15）。

## 六、票 10 保留期与手动清理

### 过期删除 + 压缩归档 + 手动清理入口

造三个文件：今天、5 天前、40 天前，各 50 行（11740 字节）。跑手动清理入口：

```
node scripts/telemetry-clean.mjs   # TELEMETRY_DIR=/tmp/t11-retention TELEMETRY_KEEP_DAYS=30
```

输出（NDJSON，可直接 `jq` 过滤）：

```json
{"event":"telemetry_retention_archive","file":"2026-12-03.jsonl","archivedTo":"2026-12-03.jsonl.gz","freedBytes":11740,"keepDays":30}
{"event":"telemetry_retention_delete","file":"2026-10-29.jsonl","freedBytes":11740,"keepDays":30}
{"event":"telemetry_retention_summary","keepDays":30,"maxBytes":20971520,"rotated":0,"archived":1,"deleted":1,"freedBytes":11740}
```

结果：`2026-10-29.jsonl` 已删除、`2026-12-03.jsonl` 已压缩归档、`2026-12-08.jsonl`（在写）保留。总字节 35220 → 11952，释放 23268。删除日志含文件名与释放字节数。

### 切分边界（不截断半行）

写 60 行（10190 字节）到当天文件，`TELEMETRY_MAX_BYTES=5000` 触发切分。解压封存段验证：

```
解压后字节 10190  行数 60  可解析 60  末行完整 true
seq 0 → 59
当前活动文件字节 0
```

60 行全部可解析、seq 连续无缺口、以换行结尾，没有半行。

### 配置非法值

```
TELEMETRY_KEEP_DAYS=abc → exit=1 stderr="遥测清理中止：TELEMETRY_KEEP_DAYS 必须是正整数，收到的是「abc」"
TELEMETRY_KEEP_DAYS=-1  → exit=1 stderr="遥测清理中止：TELEMETRY_KEEP_DAYS 必须是正整数，收到的是「-1」"
TELEMETRY_MAX_BYTES=0   → exit=1 stderr="遥测清理中止：TELEMETRY_MAX_BYTES 必须是大于 0 的整数，收到的是「0」"
```

### 并发写入时切分会丢行 —— 未通过

在持续追加写入（每 5 ms 写 20 行）的同时跑一次切分，统计行守恒：

```
写进程共写: 9140 行; 文件里唯一 seq: 9120
丢行数: 20  是否丢行: true
丢失 seq: [1960,1961,...,1979]   丢失是否连续块: true
```

丢的是**一段连续 20 行**，正好落在「读全量 → 写封存段 → truncate 原文件」三步之间：`rotateIfNeeded`（`server/telemetryRetention.mjs:162-172`）先 `readFileSync` 取快照、再 `writeFileSync` 写段、最后 `truncateSync(path, 0)`；快照之后、truncate 之前写进来的行既不在快照里，又被 truncate 抹掉。代码注释里写的是「三步都是同步的，单进程写入下没有窗口」——单进程写入确实没窗口，但**写入器与轮转器是两个进程**（票 05 的写入器常驻，清理脚本/定时轮转是另一个进程），这个前提不成立。详见缺陷 D3（已开票 #16）。

## 七、`LOG_LEVEL` / `NODE_REPORTS_DIR` 配置留痕

232 的 `/home/wangke/xinke-oa/.env` 已补两键（2026-12-08 16:11 UTC 写入）：

| 行 | 内容 | 依据 |
| --- | --- | --- |
| 11 | `LOG_LEVEL=info` | `server/logging.mjs:resolveLogLevel` 默认 info；显式写死，避免「默认值改了就悄悄变」——验收要断言的是 `level` 字段真的出现 |
| 15 | `NODE_REPORTS_DIR=/home/wangke/xinke-oa-var/reports` | 语义照抄 `deploy/systemd/xinke-oa.service:40`：仓库外的持久目录，不进版本库、不被部署覆盖 |

`/home/wangke/xinke-oa-var/reports` 目录已建（`drwxrwxr-x wangke wangke`），当前为空——本次验收没有触发崩溃报告落盘。

**这两个键尚未被 8788 常驻进程加载**，这是本次验收必须留痕的一条：

```
systemctl --user show xinke-oa-232-test -p ExecMainStartTimestamp
→ Tue 2026-12-08 15:20:27 UTC
stat -c "%y" ~/xinke-oa/.env
→ 2026-12-08 16:11:31 UTC          ← 比进程启动晚 51 分钟
tr '\0' '\n' < /proc/353300/environ | grep -E '^(LOG_LEVEL|NODE_REPORTS_DIR)='
→ (空)
```

`.env` 由 dotenv 在进程启动时读取，写入之后没有重启过 8788（票面要求不动常驻实例），所以 `MainPID=353300` 的环境里没有这两个键。**要让配置对 8788 生效需要一次重启**——本次没做，留给部署环节。本次所有依赖这两个键的实测都在 `API_PORT=18999` 的临时实例上完成，该实例是写入 `.env` 之后新起的，能读到。

`COMPANY_INFO_ENCRYPTION_KEY` 已在票面 Comment 记录为配好，本次未碰、未重启 8788。

## 八、发现的缺陷

三条都不属于本票 inScope（本票只产证据），已按票面要求各开一张缺陷票：#14、#15、#16，均由队长 triage。

### D1（高，已开票 #14）HTTP 500 不进前端遥测，票 11 验收①第 4 类无法满足

- 现象：真实 500 在后端 pino 有记录（含 statusCode/url/reqId/耗时，但无堆栈），在诊断面板与 `var/telemetry/*.jsonl` 里**完全没有**。
- 根因：`src/services/apiClient.ts:31-45` 只看耗时不看 `response.status`；`src/services/telemetry/errorSources.ts:26-30` 没有 HTTP 错误来源。
- 影响：用户侧看到「保存失败」时，前端遥测里查不到那次 500；只能靠后端日志对时间，而两端没有共同的关联键（前端 reqId 与后端 reqId 不是同一个）。
- 建议：`apiFetch` 在 `!response.ok` 时上报一条 `httpError` 事件，带 `status`、`route`、`reqId`（读响应头或 `x-request-id`）。

### D2（中，已开票 #15）费用明细弹窗未接入票 02 的同步反馈

- 现象：点「保存费用明细」并延迟请求 3 秒，按钮全程是「保存费用明细」、`disabled=false`，不出现「正在同步」。
- 根因：`src/components/RecordModal.tsx:240` 用自己的 `recordSaving ? "正在保存" : "保存费用明细"`，未走 `syncFeedback.ts`。票 02 只接了 `CostEditModal.tsx` 与 `PaymentModal.tsx`。
- 影响：费用明细是最高频的录入路径，恰恰是票 02 想解决的那个场景，反而没有覆盖。
- 建议：`RecordModal` 改用 `saveFeedback/saveButtonLabel/saveButtonBlocked`，与另两个弹窗一致。

### D3（中，已开票 #16）轮转与写入器是两进程，切分窗口内丢行

- 现象：并发写入时切分丢 20 行，且是连续块（seq 1960–1979）。
- 根因：`server/telemetryRetention.mjs:162-172` 的「读全量 → 写段 → truncate」在单进程内无窗口，但写入器（票 05 常驻进程）与轮转器（清理脚本/定时任务）是两个进程，快照与 truncate 之间写入的行会被抹掉。
- 影响：高频写入时每次切分丢一批日志，恰恰是故障期间最需要的那批。
- 建议：改用「写入器自己负责切分」（写入器持 fd，切分时先 `rename` 再重开新 fd），或轮转器只做归档与删除、不做切分；也可用 `fs.copyFile` + 只截断已确认落盘的长度（记录 truncate 前的 `statSync().size`，只截到那个长度）。

## 复现命令索引

所有探针脚本放在 232 的 `/tmp`，不提交（`.gitignore` 的 `probe-*.mjs` 规则另有一份）。核心命令：

```bash
# 临时实例（不要在 8788 上做）
ssh xinke-232 'cd ~/xinke-oa-acceptance && API_PORT=18999 SQLITE_PATH=/tmp/xinke-accept/xinke-email.sqlite node server.mjs'

# 输入延迟 / 四类故障 / 自激回路 / 正在同步：见本文各节的脚本片段
# 保留期与切分
ssh xinke-232 'cd ~/xinke-oa-acceptance && TELEMETRY_DIR=/tmp/t11-retention TELEMETRY_KEEP_DAYS=30 node scripts/telemetry-clean.mjs'

# sourcemap
ssh xinke-232 'curl -s --path-as-is -o /dev/null -w "%{http_code}\n" http://127.0.0.1:18999/assets/FundsAccounts-DH69iYx5.js.map'
```
