<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-IDEMPOTENCY-KEY: deck-t53-readstate-version-cache -->
<!-- DSH-CREATED: 2026-12-27T19:45:35.274Z -->
# 03: 性能：按 version 缓存 readState 的解析归一化结果

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** resolved

## 目的

多人访问优化评估（2026-12-27）列出的第 3 项「按 version 缓存读路径的解析/归一化结果」。票 52 已让轮询在版本未变时不拉全量，但版本一变，每个在线用户都要各自走一次全量 `readState`（`JSON.parse` + `syncInventoryCustomerRecords` + `normalizeRecordNumbers`）。版本变化非常频繁（每次 PUT 都 `version + 1`，生产 12-25 观测 10 分钟 1373 次 PUT），所以版本探针的节流在写回密集时基本失效，全量解析成了常态负载。

## 维护者原话

出处：本会话（2026-12-28）
> 做第一项：服务端按 version 缓存 readState 的解析归一化结果，进程内 Map 只留最近两个版本，带 FOR UPDATE 的写路径必须绕过缓存。先建票，再在 232 跑 gate 验证。

## 现状与实测（2026-12-28 采集，232）

- `server.mjs:496` `readState(connection, forUpdate)` 每次都 `normalizeRecordNumbers(syncInventoryCustomerRecords(JSON.parse(row.payload)))`。
- 232 库内 payload 802 KB / 7 个用户（SQLite）；`readState` 单次 17.7 ms（`JSON.parse` 8.9 ms + 归一化 ~6–9 ms + `permissionSet`）；版本探针 `readStateVersion` 0.06–0.13 ms。
- 7 个用户串行全量读 = 98.6 ms 主线程；换算 20 人 ≈ 354 ms。生产整包约 2 MB（232 的 2.5 倍），折算 20 人 ≈ 880 ms 主线程阻塞。
- `server/handlers/state.mjs:31-63` `handleStateVersionGet` 的 `versionAuthCache` 只在版本未变时命中；版本变化时每个用户都要 `deps.readState()` 全量解析一遍。
- `GET /api/state` 232 实测：串行 p50 39.7 ms / p99 54.5 ms；20 并发 p50 236 ms / p99 679 ms。

## 验收

- 进程内按 `version` 缓存 `readState` 的解析+归一化结果，`Map` 只保留最近两个版本；同一版本被 N 人读到时解析只做 1 次。
- 带 `FOR UPDATE` 的写路径（`readState(connection, true)`）与事务内读取必须绕过缓存，不得读到事务外的旧快照。
- 缓存命中不得让任何调用方拿到可被下游修改的共享引用（下游 mutate 会污染缓存）；命中时的隔离方式与开销需在票面记录实测数字。
- 232 上 `npm run gate` 退出码 0，数字写入 `docs/current-state.md`；新增/改写单测登记 `docs/tests-registry.md`；改动提交到分支 `ticket/53-*` 并合并 main。
- 232 常驻服务重启后实测：多用户并发读同一版本时解析次数为 1；带 `FOR UPDATE` 的写路径仍读到最新快照。

## Comments

### local — 2026-12-28T01:08:31.383Z
票 53 完成（cleanup-perf 03）：按 version 缓存 readState 的解析归一化结果。

**改动**
- 新增 `server/state-cache.mjs`：`createStateCache(limit=2)` 按版本号缓存只读快照（版本号淘汰、version 0/空载荷不入缓存、`stats()`）；`createCachedStateReader({readState, readStateVersion, cache, onMiss})` 先探版本→命中直接返回共享引用（不深拷贝：232 实测 structuredClone 11.5ms、JSON.parse(JSON.stringify) 16.8ms，均贵于一次 JSON.parse 9.5ms）→未命中按版本分桶合并 inflight，只调 `deps.readState()` 不带参数（FOR UPDATE 写路径结构上不可能经过缓存）。
- `server.mjs` 建 `stateCache` 与 `readStateCached` 单例注入 `createRouter`；纯 GET 入口改走 `deps.readStateCached || deps.readState`：handlers/state.mjs（handleStateGet 与版本端点校验读）、auth.mjs 仅 handleMe、borrowing.mjs、catalog.mjs、funds-routes.mjs、inventory-routes.mjs、payroll.mjs、uploads.mjs（serveUpload 经 deps 替换，仅 GET/HEAD）、telemetry.mjs recent。登录/改密/重置密码、所有 POST /commands、PUT /api/state*、writeState 内部读、readState(connection,true)、启动与定时任务一律继续走不带缓存的 readState。
- 新增 `tests/unit/stateVersionCache.spec.ts`（10 例：模块层 8 + 真实服务层 2）；docs/tests-registry.md 计数 239 / 60 并登记。

**232 验证**
- `npm run gate`（~/t53，无 dist）退出码 0：单元 239 文件 / 1739 通过 + 2 跳过（1741 项）；check-size 373；check-boundaries 349；check-ui 通过；check-registry 299（unit 239 / e2e 60）；eslint 0 error（2 条既有 warning）。首跑 EXIT=1 仅 tests-registry 计数行写 238 实际 239，已改正重跑。
- 常驻 `~/xinke-oa` 临时 LOG_LEVEL=debug 重启（MainPID 2209026）：admin 登录后 version 6031，并发 8 个 GET /api/state 全 200、version 6031，日志 `state_cache_miss` version 6031 只出现 1 次；随后 `PUT /api/state/feeTypes` If-Match 6031 返回 200 version 6032（写路径读到正确版本），紧接着并发 8 个 GET 全 200 version 6032 且 feeTypes 含新值，version 6032 的 miss 也只 1 次；再 If-Match 6032 PUT 回原值 200 version 6033。验证完恢复 LOG_LEVEL=info 并重启（MainPID 2209272，8788 200）。

**提交**：679186b（实现）、cc520ab（合并 main fc9b98e）、cb52db3（current-state gate 段）、b9cd472（current-state 常驻实测段），已合并 main。

### local — 2026-12-28T01:08:31.399Z
已完成并在 232 验证：进程内按 version 缓存只读 readState 快照（Map 只留最近两版），FOR UPDATE/事务内/写路径绕过缓存；232 gate 退出码 0；常驻并发读同版本只解析 1 次、写后读立即看到新版本。提交 679186b / cc520ab / cb52db3 / b9cd472，已合并 main。

## 进度
