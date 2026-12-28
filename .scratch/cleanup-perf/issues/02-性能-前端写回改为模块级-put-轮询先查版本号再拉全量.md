<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-IDEMPOTENCY-KEY: deck-t52-module-put-version-poll -->
<!-- DSH-CREATED: 2026-12-27T10:26:28.334Z -->
# 02: 性能：前端写回改为模块级 PUT，轮询先查版本号再拉全量

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** resolved

## 目的

多人访问优化评估（2026-12-27）列出的第 6、7 项，按既有票流程在 232 验证后实施。

6. **前端写回改为模块级 PUT**：`src/hooks/useServerSync.ts` 的 `persistStateSnapshot` 每次保存把整包 payload `PUT /api/state`（`src/services/serverStateSync.ts:69-79`）。服务端已有模块级接口 `PUT /api/state/:moduleKey`（`server/handlers/state-write.mjs:17`，body `{items}`，`If-Match: version`），前端已有 `ModuleSyncQueue`（`src/services/moduleSyncQueue.ts`，目前只有单测使用）。改为只上送发生变化的模块。
7. **轻量轮询**：`src/hooks/useServerSync.ts:188` 每 15s `GET /api/state` 拉全量并 JSON.parse；新增只返回 `{version, updatedAt}` 的鉴权端点，版本未变时不拉全量。

## 现状（2026-12-27 main cb4a83a）

- 写路径：`src/services/serverStateSync.ts` `persistStateSnapshot` → `PUT /api/state` `{payload}`；服务端 `server/handlers/state-write.mjs` `handleStatePut` 调 `normalizeIncomingPayload` → `writeState`。
- 模块级写：`server/handlers/state-write.mjs` `handleStateModulePut`，`MODULE_KEYS` 9 个模块：clients/records/payments/costs/dailyExpenses/companyInfoEntries/customerInfos/permissionGroups/users。
- 轮询：`src/hooks/useServerSync.ts` `pollNow`（181 行）→ `GET /api/state`，`setInterval` 15000ms（220 行）。
- 读路径每次 `readState` 都 `JSON.parse` + `normalizeRecordNumbers(syncInventoryCustomerRecords(...))`（`server.mjs:496`）。

## 验收

- 保存一个模块只发对应 `PUT /api/state/<moduleKey>`（body `{items}`，带 `If-Match`），不再整包 PUT；409 合并重试语义与现有一致。
- 新增版本端点（鉴权，校验会话与用户仍有效）返回 `{version, updatedAt}`；前端轮询先取版本，未变化时不发全量 `GET /api/state`，变化时照旧拉全量并合并。
- 232 上 `npm run gate` 退出码 0，数字写入 `docs/current-state.md`；新增/改写单测登记 `docs/tests-registry.md`；改动提交到分支 `ticket/52-*` 并合并 main。
- 可选用 232 副本对改前/改后做一次 20 并发只读 GET 的对比记录（仅记录，不作门禁）。

## Comments

### local — 2026-12-27T19:04:51.156Z
已完成并在 232 验证：①`shared/state-modules.mjs` 的 `stateArrayModules` 18 个数组型集合键成为前后端共用的模块白名单（原服务端 9 个 + 其余 9 个数组集合）；②`src/services/stateMerge.ts` 新增 `changedStateModules(local, baseline)`，`src/services/serverStateSync.ts` 的 `persistStateSnapshot` 对变化的模块逐个发 `PUT /api/state/<moduleKey>`（body `{items}`、If-Match 当前版本），成功后 `baseline[moduleKey] = result.items ?? items`、下一个模块用新版本；409 带 payload 合并重试、5xx 退避、4xx 终态；非数组键（deletedClientIds / supplierDetails / emailSchedule / regionCatalog）变化或 baseline 缺失回退整包 PUT；③`server.mjs` 新增 `readStateVersion()`（只查 `version, updated_at`），`server/handlers/state.mjs` 新增 `handleStateVersionGet`（`GET /api/state/version`，会话 + 用户有效性校验，按 userId 缓存「已验证版本」，用户停用即 401），`server/router.mjs` 在 PUT pattern 之前注册；④`useServerSync.ts` 的 `pollNow` 先取版本端点，版本相同不拉全量；⑤测试：`stateMerge.spec.ts` 新增 `changedStateModules` 5 例、`serverStateSync.spec.ts` 新增「模块级写回」5 例并适配丢响应 / 409 rebase 用例、新增 `stateVersionEndpoint.spec.ts` 3 例、两条 e2e（clientTimestampOwnership、recordAttachmentRemoval）改为同时识别模块级 PUT 与整包 PUT；`docs/tests-registry.md` 计数 237 / 59。232 `npm run gate` 退出码 0：单元 237 文件 / 1725 通过 + 1 跳过（1726 项）、check-size 372、check-boundaries 348、check-registry 296（unit 237 / e2e 59）、eslint 0 error（2 条既有 warning）；受影响 e2e 4 passed（45.0s）。提交 71d29c6（分支 ticket/52-module-put-version-poll）+ e235da9（current-state 部署段），已合并 main。部署 232 常驻 ~/xinke-oa：备份 dist-backup-20261228-before-t52.tgz，同步 server.mjs、server/router.mjs、server/handlers/state.mjs、server/handlers/state-write.mjs、shared/state-modules.* 与 dist（index-DudHES0p.js），重启 xinke-oa-232-test 后 8788 返回 200；常驻实测 `GET /api/state/version` 200 / 未登录 401、Playwright 登录后 35s 内仅 2 次版本 GET 未拉全量、内容不变的 `PUT /api/state/feeTypes` 返回 200（version 6030→6031）。

### local — 2026-12-27T19:04:51.167Z
模块级写回与版本探测轮询已实现并在 232 gate + e2e + 常驻实测通过

## 进度
