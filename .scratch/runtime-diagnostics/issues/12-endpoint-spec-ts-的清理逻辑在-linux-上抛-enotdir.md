<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-9f7eeb5e-5989152 -->
<!-- DSH-CREATED: 2026-12-08T16:01:36.288Z -->
# 12: endpoint.spec.ts 的清理逻辑在 Linux 上抛 ENOTDIR，让 gate 在 232 必然失败

**What to build:** 修掉 `tests/unit/telemetry/endpoint.spec.ts` 里不跨平台的清理逻辑，让 `npm run gate` 在 232（Linux）上不再必然失败。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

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

- [ ] 232（Linux）上 `npx vitest run tests/unit/telemetry/endpoint.spec.ts` 全绿
- [ ] 本机同命令仍全绿
- [ ] 232 上 `npm run gate` exit=0
- [ ] 断言没有被削弱：仍然验证 204、`jsonlFiles()` 为空、恰好一条 `telemetry_write_failed`、消息含 `ENOTDIR`

## 验证

- 232 上 `npx vitest run tests/unit/telemetry/endpoint.spec.ts` → 全绿（当前必红）
- 本机同命令仍全绿
- `npm run gate` 在 232 上 exit=0

## 来源

票 08 实现者 impl-b 在 232 验收时发现并报告，属票 05 遗留（`aaafeaa` 引入），票 08 分支未改动该文件。

## 进度
