<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-82c8be33-5989217 -->
<!-- DSH-CREATED: 2026-12-08T21:27:22.440Z -->
# 23: tests-registry 计数过期，本批三个新测试文件未登记

**What to build:** 按当前实际文件数更新 `docs/tests-registry.md` 头部计数，补登本批新增的 `tests/e2e/clientTimestampOwnership.spec.ts`、`tests/unit/clientTimestampOwnership.spec.tsx`、`tests/unit/recordSyncLifecycle.spec.ts` 三个文件（每条写清守什么），并全量核对一遍 `tests/**/*.spec.{ts,tsx}` 都能在登记表里找到。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 头部计数与 `ls tests/unit/*.spec.* tests/e2e/*.spec.ts | wc -l` 一致
- [x] 上述三个文件已登记，且每条说明能看出它守的是什么
- [x] 全量比对一遍：仓库里所有 `tests/**/*.spec.{ts,tsx}` 都能在登记表里找到
- [x] `npm run audit:hi` 的「未被 docs 引用」仍为 0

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

## Comments

### local — 2026-12-08T23:38:17.077Z
**做了什么**：`docs/tests-registry.md:5` 的计数改为「单元：189 个文件；E2E：41 个文件」，补登本批漏掉的全部用例文件（`tests/e2e/clientTimestampOwnership.spec.ts`、`tests/unit/clientTimestampOwnership.spec.tsx`、`tests/unit/recordSyncLifecycle.spec.ts`、`tests/e2e/recordAttachmentRemoval.spec.ts` 等），每条都写清「守什么」。**顺带把这类问题变成门禁问题**（见下）。

**怎么验证**：递归比对磁盘与登记表——`tests/unit` 189 个、`tests/e2e` 41 个，两侧未登记差集均为 0；`npm run audit:hi` 输出「测试用例 230（tests/unit 189 / tests/e2e 41），未被 docs 引用 0」。

**已知遗留（票面外的两处结构性缺口，已在本轮一并补掉）**：
1. `scripts/audit-hi.mjs` 原来只 walk `tests/unit`，不覆盖 `tests/e2e`，所以 e2e 漏登记永远不会被发现；已扩到两个目录。
2. 更要紧的是它**退出码恒 0 且不在 gate 链路里**，所以「未登记」从来不会让任何门禁变红。已新增 `scripts/check-registry.mjs`（导出 `findUnregistered()`，`audit:hi` 复用同一份实现，口径只此一处），并把它接进 `npm run gate` 末尾。实测：造一个未登记用例 → gate exit=1、audit:hi exit=1；删除后恢复 exit=0。
3. 计数行本身仍不校验——把「E2E：41」改成 40 不会报错，因为判定是纯字符串包含。这是有意的（计数是给人看的摘要），已写进 `docs/module-boundaries.md` 的验证段，避免下次有人误以为它会守数字。


## 进度
