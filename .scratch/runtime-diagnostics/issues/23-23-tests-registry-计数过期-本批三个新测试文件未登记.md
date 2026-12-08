<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-82c8be33-5989217 -->
<!-- DSH-CREATED: 2026-12-08T21:27:22.440Z -->
# 23: tests-registry 计数过期，本批三个新测试文件未登记

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 头部计数与 `ls tests/unit/*.spec.* tests/e2e/*.spec.ts | wc -l` 一致
- [ ] 上述三个文件已登记，且每条说明能看出它守的是什么
- [ ] 全量比对一遍：仓库里所有 `tests/**/*.spec.{ts,tsx}` 都能在登记表里找到
- [ ] `npm run audit:hi` 的「未被 docs 引用」仍为 0

## 来源

复核任务 t24 的 MEDIUM R-05。违反 AGENTS.md 的 Doc duties（「新增用例必须登记」写在 `docs/tests-registry.md:3`）。

## 现象

`docs/tests-registry.md:5` 写「单元：186 个文件；E2E：39 个文件」，实际是 **187 / 40**（当前集成分支 `270ee41` 实测 189 文件 / 1296 项——计数口径见该文件自己的说明，本票只需把数字与文件清单对齐）。

本批新增的三个测试文件**一个都没登记**：

- `tests/e2e/clientTimestampOwnership.spec.ts`（票 19）
- `tests/unit/clientTimestampOwnership.spec.tsx`（票 19）
- `tests/unit/recordSyncLifecycle.spec.ts`（票 17）

## 修法

1. 按当前实际文件数更新头部的计数。
2. 补登记上述三个文件（每条要有「守什么」的一句话说明，照现有条目风格）。
3. 顺带核对本批其他票新增的文件是否都已登记——不要只补这三个就交差。已知本批新增的还有 `tests/unit/telemetry/*.spec.ts`（票 05/06/07/08）、`tests/unit/stateMerge.spec.ts`（票 03/18）、`tests/unit/serverStateSync.spec.ts`、`tests/unit/serverLogging.spec.ts`（票 04）、`tests/unit/telemetryRetention.spec.ts`（票 10）等，逐个核。

## 验收


## 进度
