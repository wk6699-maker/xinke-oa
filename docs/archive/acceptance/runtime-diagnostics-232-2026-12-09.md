# 运行期诊断：232 端到端验收记录

日期：2026-12-09（Asia/Shanghai）。票 11（`#11`）。

**本文件是复验版**：第一轮验收（基线 `529c654`）有两条不通过（第 4 类接口 500、并发切分丢行），已开票 #14 / #16 并在本轮前修复合入。本轮复验基线为集成分支顶点 `68c3958`（含 #14 #15 #16 #17 #18 全部修复）。

本记录只产证据，**未修改任何产品代码**。所有实测都在 232（`10.1.5.232`）上执行，本机只下发命令。

## 被测代码与实例

232 上的验收副本 `/home/wangke/xinke-oa-acceptance` 与集成分支 `68c3958` 逐文件对齐（`md5sum` 比对，九份全等）：

| 文件 | md5 前 12 位 |
| --- | --- |
| `src/services/apiClient.ts` | `99a80541ee41` |
| `src/services/telemetry/errorSources.ts` | `06972be57cbf` |
| `src/services/stateMerge.ts` | `75f5135a7d4d` |
| `server/telemetry.mjs` | `cf63879b6f26` |
| `server/telemetryRetention.mjs` | `ad62c940d9aa` |
| `server/router.mjs` | `0643ec31910e` |
| `src/components/RecordModal.tsx` | `c17a54186ae3` |
| `src/hooks/useServerSync.ts` | `728f3aec73af` |
| `src/hooks/useRecordDomain.ts` | `1e0f9fcb2748` |

实例：`/home/wangke/xinke-oa-acceptance`，`API_PORT=18999`、`SQLITE_PATH=/tmp/xinke-accept/xinke-email.sqlite`（生产库副本），`LOG_LEVEL=info`、`NODE_REPORTS_DIR=/home/wangke/xinke-oa-var/reports`。8788 常驻实例（PID 353300）全程未重启、未改动。

232 环境：node v22.23.5 / npm 10.9.9（`PATH` 需带 `/home/wangke/.local/node22/bin`），Playwright 1.65.2（`~/xinke-oa-t02/node_modules/playwright/index.js`），Chromium 1255。

## 一、四类故障：面板与日志文件两条链路

造法都是产品代码里真实存在的出口，不注入假代码。标记前缀 `T22C-<epoch>`，便于在两条链路上精确检索。

### 1. 同步抛异常（`windowError`）

页面自己的任务里 `throw`（`page.evaluate` 里直接 `throw` 会被 Playwright 吞掉，测不出产品行为）：

```js
await page.evaluate((t) => { setTimeout(() => { throw new Error(`${t}-SYNC 同步抛异常`); }, 0); }, tag);
```

诊断面板命中：

```
kind=error source=windowError at=2026-12-08T20:44:58.708Z route=/ reqId=有 stack=有 msg=T22C-1796762698688-SYNC 同步抛异常
```

### 2. 未处理 Promise 拒绝（`unhandledrejection`）

```js
await page.evaluate((t) => { Promise.reject(new Error(`${t}-REJECT 未处理拒绝`)); }, tag);
```

面板命中：

```
kind=rejection source=unhandledrejection at=2026-12-08T20:44:59.724Z route=/ reqId=有 stack=有 msg=T22C-1796762698688-REJECT 未处理拒绝
```

### 3. 主线程阻塞 3 秒（`longtask`）

页面自己的任务里阻塞 3 秒（`page.evaluate` 的同步循环**不会**被 Chromium 记为 longtask，实测原生 `PerformanceObserver` 只收到 79 ms，必须让页面自己的任务阻塞才测得出来）：

```js
await page.evaluate(() => { const end = performance.now() + 3000; while (performance.now() < end) {} });
```

面板命中：

```
longtask>=3000 条数: 2 最近一条: {"at":"2026-12-08T20:45:03.786Z","durationMs":3000,"route":"/"}
```

### 4. 接口返回 500（本轮修复后通过）

**上一轮这条不成立**（前端遥测完全不看 `response.status`），已开票 #14 并修好。本轮用修好后的代码复验。

造法（#14 票面给的、已验证可行的顺序）：先正常登录拿 `xinke_session` cookie → 把库副本 `app_state.payload` 的 `users` 从数组改成字符串（`handleLogin` 抛 `TypeError`）→ 触发 500 → **立刻恢复库** → 重新登录并等 12 秒 flush。

顺序关键：先登录后破坏，否则 `POST /api/telemetry` 自己会 401，事件落不了盘。

```
步骤1 正常登录完成，页面已离开登录页: true
步骤2 原 users=数组(7)；备份已写 /tmp/t22-saved-payload.json（547707 字节）
步骤2 已把 users 改成字符串（handleLogin 会抛 TypeError → 500）
步骤4 POST /api/auth/login → status=500 x-request-id=9912c7e9-5d2b-414a-9a82-4bd68663a640 耗时=230ms
步骤4 响应体: {"error":"Login unavailable"}
步骤5 已恢复 payload
步骤6 已重新登录并等 12 秒 flush
```

诊断面板命中（带时间、路由、reqId、状态码、耗时）：

```
{"kind":"error","source":"httpError","at":"2026-12-08T20:46:50.631Z","route":"/","reqId":"d4e1b944-4e54-4c86-bef1-1db8cdf33910","status":500,"durationMs":36.9,"message":"HTTP 500 /api/auth/login (reqId=9912c7e9-5d2b-414a-9a82-4bd68663a640)"}
```

**前端 `reqId` 与后端 `x-request-id` 是同一个**（`9912c7e9-…`），这是 #14 新增的共同关联键——上一轮两端对不上，只能靠时间猜。

落盘日志文件 `var/telemetry/2026-12-08.jsonl` 有对应行（`"source":"httpError"`、`"meta":{"status":500}`），该文件 `grep -c httpError` = 89（含历史 401 样本）。

**后端堆栈（本轮另测的一条出口）**：`/uploads/` 这条路径是 #14 改的那条（去掉本地 `.catch`、`return` 交回 boundary）。造法是注入 `payload.inventory.invoiceRegistry.model.invoices = "__T22_BROKEN_INVOICES__"` 让 `attachmentPermission` 的 `.filter` 抛 `TypeError`（库副本原本没有 `invoiceRegistry` 键，`?.` 会短路，必须先注入再破坏）：

```
GET /uploads/__t22_probe__.png → status=500 x-request-id=182dde41-017a-454f-ae40-352ec14e5b56 耗时=43ms
响应体: {"error":"internal_error","reqId":"182dde41-017a-454f-ae40-352ec14e5b56"}
```

后端 pino 记录了带**真实堆栈**的 handler 错误：

```json
{"level":50,"reqId":"182dde41-…","method":"GET","url":"/uploads/__t22_probe__.png","err":{"type":"TypeError","message":"payload.inventory?.invoiceRegistry?.model?.invoices.filter is not a function","stack":"TypeError: …filter is not a function\n    at attachmentPermission (file:///home/wangke/xinke-oa-acceptance/server/uploads.mjs:35:78)\n    at serveUpload (file:///home/wangke/xinke-oa-acceptance/server/uploads.mjs:107:6)\n    at process.processTicksAndRejections (node:internal/process/task_queues:103:5)"},"event":"request_handler_error","msg":"request handler failed"}
```

栈帧指向真源（`server/uploads.mjs:35`），**无 pino-http 内部帧**——上一轮只有 `error:{type,message}`、没有堆栈，这次能定位到具体行。

### 四类汇总

| 类别 | 面板 | 日志文件 | 带时间/路由/堆栈 |
| --- | --- | --- | --- |
| 同步抛异常 | ✅ | ✅ | ✅ |
| 未处理拒绝 | ✅ | ✅ | ✅ |
| 主线程阻塞 3s | ✅ | ✅ | ✅（`durationMs`，无堆栈，长任务本就无堆栈） |
| 接口 500 | ✅ | ✅ | ✅（面板带 reqId/status，后端带 stack） |

## 二、输入延迟回归

口径照票 01：54 字符、`input` → 下一帧（`setTimeout(0)`）、p50 ≤ 16.7 ms、p90 ≤ 25 ms。被测框是费用明细弹窗备注框（`textarea[placeholder="填写服务内容或收款备注"]`），真实键盘输入（`page.keyboard.type`，`delay: 0`），三轮：

```
[实验-弹窗备注框-已改造] [
  {"round":1,"n":54,"p50":2.1,"p90":6.5,"max":20.8},
  {"round":2,"n":54,"p50":1.1,"p90":3.8,"max":7.3},
  {"round":3,"n":54,"p50":2.4,"p90":6.2,"max":12.3}
]
```

三轮 p50 ≤ 2.4 ms、p90 ≤ 6.5 ms，**都远低于阈值**（p50 ≤ 16.7、p90 ≤ 25）。每轮采样数都是 54，未丢字符。

**与基线对照**：

| 阶段 | p50 | p90 |
| --- | --- | --- |
| 票 01 改动前（同机基线） | 52.5 / 54.1 / 42.4 | 71.3 / 74.0 / 68.5 |
| 票 01 改动后（票面记录） | 12.8 / 12.3 / 12.4 | 18.1 / 15.3 / 18.9 |
| 本次（集成分支 `68c3958`） | 2.1 / 1.1 / 2.4 | 6.5 / 3.8 / 6.2 |

本次比票 01 单独验收时还低，合理原因：跑在集成分支上，票 03 的写回短路同时生效，空闲期不再有周期性写回干扰主线程。

## 三、自激回路消失

### 3.1 零操作 62 秒 version 净增 0（票面指标）

2 个独立 browser context 各登录一次，两页都不操作，等 62 秒，前后各 `GET /api/state` 读 `version`：

```
客户端 1 已登录并加载
客户端 2 已登录并加载
before version: 5193
等待 62 秒（两客户端零操作）...
after  version: 5193
RESULT clients=2 seconds=62 before=5193 after=5193 delta=0
净增为 0: true
```

净增 0。基线（票 03 改动前同机旧代码，2 客户端 62 秒）净增 8。

### 3.2 保存后 PUT 收敛（#18 修复后的新指标）

上一轮只测了「零操作」，没测「保存之后」。#18 发现保存后每 ~650 ms 一次全量 PUT 不收敛（`storedDataMatchesBaseline` 裁不掉服务端所有权字段：`recordNumber` / `invoiceSourceVersion` / `operator*`，两边都有但值永远不等）。#18 修完后新增这条指标：

```
[对照] 零操作 25 秒 PUT 次数: 0
[实验] 保存后静置 25 秒 PUT 次数: 1
[实验] PUT 相对点击的时刻(ms): [792]
[实验] 期间非 GET 写请求: ["PUT /api/state"]
[实验] 弹窗已关闭(说明保存真的走完): true
[实验] 服务端 payload 里含本次备注(说明真落盘): true
[判定] PUT<=2 且 写请求非空 且 已落盘 → PASS
```

保存后 25 秒内只有 1 次 PUT（真实写回），之后完全静默。探针额外断言了「保存确实发出了写请求」与「服务端确实落盘」——否则 PUT=0 会是假通过（本地校验静默拦截时也会 0 次 PUT）。

## 四、sourcemap 不对外

磁盘上确实有 `.map`（`dist/assets/*.map`，8 个），对外请求一律 404：

```
FundsAccounts-2GhCkfLR: js=200 map=404
InventoryPanel-DsKE9EIu: js=200 map=404
InvoiceLedger-BLQ96_xk:   js=200 map=404
```

绕过尝试全部 404（`curl --path-as-is`）：

```
__t22__.js.map      → 404
__t22__.js.MAP      → 404
__t22__.js%2emap    → 404
__t22__.js.map%00   → 404
__t22__.js.map/     → 404
//__t22__.js.map    → 404
/./__t22__.js.map   → 404
```

对照：存在的 `.js` 返回 200。构建产物里 `sourceMappingURL` 出现 0 次（`hidden` 模式）。

## 五、票 02「正在同步」三条路径

上一轮只验了回款一条，且发现费用明细弹窗没接入（#15）。本轮三条路径全部复验，`page.route` 把写请求人为延迟 3 秒制造可观测窗口。

### 5.1 回款

客户详情 → 回款明细 → 添加回款 → 填全必填项 → 保存（金额填 5，不能超过该单据欠款 ¥12.34，否则本地校验直接拦下、请求根本不发）：

```
select[0] 11 项，选第 0：202612080010 · 加速器 · 应收 ¥12.34 · 欠款 ¥12.34
select[1] 7 项，选第 1：盺科网络-工商银行

出现「正在同步」: true（「正在同步」）   disabled: true
时间线: [{"at":124,"tail":"添加附件,取消(禁用),正在同步(禁用)"},{"at":3514,"tail":"添加回款,…"}]
写请求: ["POST /api/customer-receipts","PUT /api/state"]
```

按钮文案在请求在飞期间变成「正在同步」且 `disabled=true`，请求完成后弹窗关闭。实测可见，不用等 20 秒。

### 5.2 新增费用（#17 修复后）

```
select 共 3 个，选中：["0:加速器","1:王进"]

按钮变化序列: [{"t":1,"text":"保存费用明细","disabled":false},{"t":92,"text":"正在同步","disabled":true}]
弹窗关闭于: 3902ms
PUT 时刻(相对点击): [680]ms
「正在同步」出现: true  持续约 3752ms  全部禁用: true
首个 PUT 早于关窗: true
弹窗内残留「正在保存」字样: false
服务端 payload 含本次备注: true
[判定 create] PASS
```

### 5.3 编辑费用（#15 修复后）

```
select 共 3 个，选中：["0:加速器","1:王进"]

按钮变化序列: [{"t":1,"text":"保存费用明细","disabled":false},{"t":104,"text":"正在同步","disabled":true}]
弹窗关闭于: 3915ms
PUT 时刻(相对点击): [710]ms
「正在同步」出现: true  持续约 3767ms  全部禁用: true
首个 PUT 早于关窗: true
弹窗内残留「正在保存」字样: false
服务端 payload 含本次备注: true
[判定 edit] PASS
```

三条路径的共同点：**首个 PUT 早于弹窗关闭**（680–744 ms vs 3900 ms），说明「正在同步」覆盖的是真实的写回等待，不是请求已完成后才补显示。按钮在同步期间全部 `disabled=true`，避免重复提交。

## 六、票 10 保留期与手动清理

### 6.1 过期删除 + 压缩归档 + 手动清理入口

造三个文件：今天、5 天前、40 天前，各 50 行（11740 字节）。跑手动清理入口：

```bash
TELEMETRY_DIR=/tmp/t11-retention TELEMETRY_KEEP_DAYS=30 node scripts/telemetry-clean.mjs
```

输出（NDJSON，可直接 `jq` 过滤）：

```json
{"event":"telemetry_retention_archive","file":"2026-12-03.jsonl","archivedTo":"2026-12-03.jsonl.gz","freedBytes":11740,"keepDays":30,"msg":"telemetry log archived"}
{"event":"telemetry_retention_delete","file":"2026-10-29.jsonl","freedBytes":11740,"keepDays":30,"msg":"telemetry log expired"}
{"event":"telemetry_retention_summary","directory":"/tmp/t11-retention","keepDays":30,"maxBytes":20971520,"rotated":0,"archived":1,"deleted":1,"freedBytes":11740,"durationMs":24,"msg":"telemetry retention finished"}
```

结果：

```
清理后文件: 2026-12-03.jsonl.gz, 2026-12-08.jsonl
清理后总字节: 11952  释放: 23268
过期文件已删除: true
在写文件保留: true
有压缩归档: true
有删除日志: true
删除日志含文件名与字节数: true
```

`2026-10-29.jsonl`（40 天前）已删除、`2026-12-03.jsonl`（5 天前）已压缩归档、`2026-12-08.jsonl`（今天，在写）保留。总字节 35220 → 11952，释放 23268。删除日志含文件名与释放字节数，运维可在 `journalctl` 里过滤 `event=telemetry_retention_delete`。

### 6.2 切分边界（不截断半行）

写 60 行（10190 字节）到当天文件，`TELEMETRY_MAX_BYTES=5000` 触发切分。解压封存段验证：

```
解压后字节 10190  行数 60  可解析 60  末行完整 true
seq 0 → 59
当前活动文件字节 0
```

60 行全部可解析、seq 连续无缺口、以换行结尾，没有半行。

### 6.3 配置非法值

```
TELEMETRY_KEEP_DAYS=abc → exit=1 stderr="遥测清理中止：TELEMETRY_KEEP_DAYS 必须是正整数，收到的是「abc」"
TELEMETRY_KEEP_DAYS=-1  → exit=1 stderr="遥测清理中止：TELEMETRY_KEEP_DAYS 必须是正整数，收到的是「-1」"
TELEMETRY_MAX_BYTES=0   → exit=1 stderr="遥测清理中止：TELEMETRY_MAX_BYTES 必须是大于 0 的整数，收到的是「0」"
```

### 6.4 并发写入时切分不丢行（#16 修复后通过）

**上一轮这条不通过**：丢 20 行连续块（seq 1960–1979），根因是轮转器与写入器是两进程，「读全量 → 写封存段 → truncate」之间写入的行被抹掉。已开票 #16 并修好（改成 rename 后重开新 fd）。

本轮复验：持续追加写入（每 5 ms 写 20 行）的同时触发切分，统计行守恒：

```
=== 清理输出 ===
{"event":"telemetry_retention_archive","file":"2026-12-08.1.jsonl","archivedTo":"2026-12-08.1.jsonl.gz","freedBytes":460650,"keepDays":30,"msg":"telemetry log archived"}
{"event":"telemetry_retention_summary","directory":"/tmp/t11-rotate-conc","keepDays":30,"maxBytes":20000,"rotated":1,"archived":1,"deleted":0,"freedBytes":0,"durationMs":43,"msg":"telemetry retention finished"}
  2026-12-08.1.jsonl.gz: 2080 行, 可解析 2080, 字节 6505
  2026-12-08.jsonl: 7480 行, 可解析 7480, 字节 1660560
写进程共写: 9560 行; 文件里唯一 seq: 9560
丢行数: 0  是否丢行: false
```

9560 行全部落盘、seq 无缺口，**丢行数 0**。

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

## 八、上一轮缺陷的修复验证

| 票 | 缺陷 | 本轮复验结果 |
| --- | --- | --- |
| #14 | HTTP 500 不进前端遥测 | **通过**：面板与落盘都有 `source=httpError`，前端 reqId 与后端 `x-request-id` 是同一个；后端 `/uploads/` 500 带真实堆栈 |
| #15 | 费用明细弹窗未接入「正在同步」 | **通过**：编辑费用路径按钮变「正在同步」且 disabled，持续约 3767 ms |
| #16 | 并发切分丢行 | **通过**：9560 行写满，丢行 0 |
| #17 | 新增费用路径看不到「正在同步」 | **通过**：create 路径按钮变「正在同步」且 disabled，持续约 3752 ms |
| #18 | 保存后每 ~650ms 无限 PUT | **通过**：保存后 25 秒仅 1 次 PUT，之后静默 |

## 九、本轮发现的缺陷

**无。** 七项验收全部通过，未发现新的产品缺陷。

## 十、232 gate

在 232 的 `~/xinke-oa-acceptance`（与集成分支 `68c3958` 逐文件对齐）上跑完整 `npm run gate`：

```
$ npm run gate
> node node_modules/eslint/bin/eslint.js . && npm run typecheck && npm run typecheck:server && node node_modules/vitest/vitest.mjs run tests/unit --pool=threads --maxWorkers=2 && node scripts/check-size.mjs && node scripts/check-boundaries.mjs && node scripts/check-ui.mjs

 Test Files  188 passed (188)
      Tests  1288 passed | 1 skipped (1289)
check-size: OK（扫描 344 个文件，豁免 0 个，单文件上限 1200 行，App.tsx 目标上限 3000 行）
check-boundaries: OK（扫描 321 个文件，层级 shared<types<services<hooks<components<App；src 根仅 App/main）
check-ui: 通过（令牌、公共组件、列表类、按钮白名单）

GATE_EXIT=0
```

**Linux 上不再有稳定失败的用例**：上一轮 232 上 `tests/unit/telemetry/endpoint.spec.ts > 写入失败只记一条错误日志` 稳定 3/3 失败（`ENOTDIR: unlink '/tmp/xinke-telemetry-blocked-.../telemetry'`，票 12），本轮已随 #12/#13 的修复消失，188 个文件全绿。

## 复现命令索引

所有探针脚本放在 232 的 `/tmp`，不提交（`.gitignore` 的 `probe-*.mjs` 规则）。

```bash
# 临时实例（不要在 8788 上做）
ssh xinke-232 'cd ~/xinke-oa-acceptance && API_PORT=18999 SQLITE_PATH=/tmp/xinke-accept/xinke-email.sqlite node server.mjs'

# 四类故障
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-faults3.mjs'   # 前三类
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-500-fault.mjs' # 第 4 类
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-uploads-500.mjs' # 后端堆栈

# 输入延迟
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t11-input-control2.mjs'

# 自激回路 + PUT 收敛
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t11-idle-loop.mjs'
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-put-converge2.mjs'

# 正在同步三条路径
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-payment2.mjs'
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-fee-sync.mjs create'
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t22-fee-sync.mjs edit'

# 保留期与切分
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t11-retention-test.mjs'
ssh xinke-232 'export PATH=/home/wangke/.local/node22/bin:$PATH && node /tmp/t11-rotate-concurrent2.mjs'

# sourcemap
ssh xinke-232 'curl -s --path-as-is -o /dev/null -w "%{http_code}\n" http://127.0.0.1:18999/assets/FundsAccounts-2GhCkfLR.js.map'

# gate
ssh xinke-232 'cd ~/xinke-oa-acceptance && export PATH=/home/wangke/.local/node22/bin:$PATH && npm run gate'
```
