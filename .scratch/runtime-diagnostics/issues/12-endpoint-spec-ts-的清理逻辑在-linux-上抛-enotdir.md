<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-9f7eeb5e-5989152 -->
<!-- DSH-CREATED: 2026-12-08T16:01:36.288Z -->
# 12: endpoint.spec.ts 的清理逻辑在 Linux 上抛 ENOTDIR，让 gate 在 232 必然失败

**What to build:** 修掉 `tests/unit/telemetry/endpoint.spec.ts` 里不跨平台的清理逻辑，让 `npm run gate` 在 232（Linux）上不再必然失败。

**Blocked by:** None (can start immediately)

**Status:** resolved

## 缺陷

`tests/unit/telemetry/endpoint.spec.ts` 的「写入失败只记一条错误日志，请求仍按成功处理」在 **Linux 上 3/3 稳定失败**，macOS 上通过。

```
Error: ENOTDIR: not a directory, unlink '/tmp/xinke-telemetry-blocked-<uuid>/telemetry'
```

## 根因

用例为了造 ENOTDIR，用**普通文件**占住目录名：

```ts
const blocker = join(tmpdir(), `xinke-telemetry-blocked-${randomUUID()}`);
writeFileSync(blocker, 'not a directory');
await withTelemetryServer(..., { directory: join(blocker, 'telemetry') });
```

而 `withTelemetryServer` 的 `close()`（`tests/unit/telemetry/endpoint.spec.ts:126`）无条件执行：

```ts
rmSync(directory, { recursive: true, force: true });
```

`directory` = `/tmp/xinke-telemetry-blocked-<uuid>/telemetry`，其父路径 `blocker` 是个普通文件。Linux 上 `rmSync` 的 recursive 实现会尝试 unlink 中间路径，撞上普通文件抛 `ENOTDIR`；macOS 容忍这种情形。`force: true` 只吞 ENOENT，不吞 ENOTDIR。

后果：用例断言全部通过，失败发生在 `close()` 的清理阶段，把整个 spec 文件判红，`npm run gate` 在 232 上必然失败——**本仓所有测试都在 232 上跑**（AGENTS.md 铁律），所以这是 gate 级阻塞。

## 修法

`close()` 里对清理动作加保护，任何清理异常都不应让用例失败：

- 最直接：`try { rmSync(directory, { recursive: true, force: true }); } catch { /* 清理失败不影响断言 */ }`
- 或先判 `statSync(directory).isDirectory()` 再删

**不要**改用例构造 ENOTDIR 的方式去绕——那个 blocker 写法本身是对的（确实能造出 ENOTDIR），问题在清理逻辑不跨平台。

- [x] 232（Linux）上 `npx vitest run tests/unit/telemetry/endpoint.spec.ts` 全绿
- [x] 本机同命令仍全绿
- [x] 232 上 `npm run gate` exit=0
- [x] 断言没有被削弱：仍然验证 204、`jsonlFiles()` 为空、恰好一条 `telemetry_write_failed`、消息含 `ENOTDIR`

## 验证

- 232 上 `npx vitest run tests/unit/telemetry/endpoint.spec.ts` → 全绿（当前必红）
- 本机同命令仍全绿
- `npm run gate` 在 232 上 exit=0

## 来源

票 08 实现者 impl-b 在 232 验收时发现并报告，属票 05 遗留（`aaafeaa` 引入），票 08 分支未改动该文件。

## Comments

### local — 2026-12-08T16:13:17.021Z
票 12 收口：`withTelemetryServer.close()` 的 `rmSync` 包进 try/catch，断言一条没动。提交 `88448ac`（分支 `ticket/12-enotdir-cleanup`），合并进集成分支 `a953b59`。

**232 端实测**（`~/xinke-oa-t12`，node_modules 软链到 `~/xinke-oa-t08`，Node v22.23.5）：
- `npx vitest run tests/unit/telemetry/endpoint.spec.ts` → **17 passed**，exit=0（修复前该文件在 Linux 上 3/3 必红）
- `npx vitest run tests/unit --pool=threads --maxWorkers=2` → **186 files / 1242 passed | 1 skipped**，exit=0
- `npm run gate` → **exit=0**，186 files / 1242 passed | 1 skipped，check-size OK（344 文件）、check-boundaries OK（321 文件）、check-ui 通过

**本机**：`npx vitest run tests/unit/telemetry/endpoint.spec.ts` → 17 passed，exit=0。

**断言未削弱**：204、`jsonlFiles()` 为空、恰好一条 `telemetry_write_failed`、消息含 `ENOTDIR` 四条原样保留在 `endpoint.spec.ts:429-433`；没有改用例构造 ENOTDIR 的方式去绕。

**已知遗留（不在本票范围）**：本机 `npm run gate` 仍因 `tests/unit/telemetryRetention.spec.ts:450` 的午夜时间炸弹失败（写死 `2026-12-08`，过了本地午夜后「今天的活文件」被归档成 `.gz`，8 字节变 28 字节）。已另建票 13 由 impl-a 处理。232 用 UTC，当前仍是 2026-12-08，所以那边还没触发。

### local — 2026-12-08T16:13:17.034Z
修复了 `tests/unit/telemetry/endpoint.spec.ts` 的跨平台清理缺陷：`withTelemetryServer.close()` 里 `rmSync(directory, {recursive, force})` 在 Linux 上删「普通文件占位的目录路径」会抛 ENOTDIR（`force: true` 只吞 ENOENT），而 macOS 容忍，导致本机绿、232 必红。改为 try/catch 吞掉清理异常（清理本就是 best-effort，断言已在 close() 之前执行完）。只动 1 个测试文件 +12/−1，四条断言原样保留，未改用例构造 ENOTDIR 的方式。

验证：232 上该文件 17 passed、全量单测 186 文件 1242 项通过、`npm run gate` exit=0；本机该文件 17 passed。已知遗留：本机 gate 仍被 telemetryRetention.spec.ts 的午夜时间炸弹挡住，已另建票 13。

## 进度
