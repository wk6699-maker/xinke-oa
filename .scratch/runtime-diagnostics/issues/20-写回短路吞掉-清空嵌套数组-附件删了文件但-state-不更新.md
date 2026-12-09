<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-428eb680-5989217 -->
<!-- DSH-CREATED: 2026-12-08T21:26:58.816Z -->
# 20: 写回短路吞掉「清空嵌套数组」——附件删了文件但 state 不更新

**What to build:** 给 `projectServerShape` 的空数组归一加递归控制，`storedDataMatchesBaseline` 的两处投影都传 `false`，让**所有层**都保留空数组键——修掉「本地清空嵌套数组被判成与 baseline 一致」导致的写回短路。`moduleSyncQueue` 的单模块短路保持默认行为不变。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 上述四个探针场景的单测，前三条断言为 `false`、对照组为 `true`
- [x] 一条端到端：移除某条记录的最后一个附件 → 断言**确实发出了 PUT**，且 PUT 体里该记录 `attachments` 为空
- [x] `canApplyRemotePoll` 在「本地清空嵌套数组」时返回 false，轮询不会覆盖本地删除
- [x] `moduleSyncQueue` 的单模块短路行为不回归（原有用例全绿）
- [x] 门禁全绿，并在 232 上跑一次

## 来源

复核任务 t24（`feat/runtime-diagnostics` 全批审查）的 BLOCKER R-01。队长已独立复现。

## 现象

`src/services/stateMerge.ts:174` 的 `projectServerShape` 递归时硬编码 `projectServerShape(entry, true)`，把**嵌套层**的空数组一律当成「服务端会省略的缺键」丢弃。于是「本地把某个嵌套数组清空」被判成「与 baseline 一致」。

探针四例（队长复跑，3 红 1 绿）：

| 场景 | 期望 | 实际 |
| --- | --- | --- |
| `records[].attachments` 由 `[{id:'a1'}]` 变 `[]` | false | **true** |
| 整个删掉 `attachments` 键 | false | **true** |
| `costs[].paymentRecords` 清空 | false | **true** |
| 对照：baseline 本就省略空数组，本地补出 `[]` | true | true（设计意图，正确） |

## 后果链（已逐行核实）

1. `src/hooks/useRecordDomain.ts:512-520` 编辑费用明细、移除最后一个附件 → `details.attachments = []` → `updateRecord` 更新本地状态。
2. 同函数 `:548-554` 已经 `DELETE /api/uploads/:id` **把文件本体删掉**。
3. `finishRecordSave` → `flushStateSnapshot` 的 `upToDate()`（`src/services/serverStateSync.ts:195`）返回 true → **不发 PUT**，弹窗照常提示成功。
4. 服务端 state 里留下指向已删文件的断链附件；刷新后附件「复活」但打不开。

同一函数还用于 `canApplyRemotePoll`（`src/services/serverStateSync.ts:10-12`），所以轮询会用远端 payload 反向覆盖本地的删除。

由 `60f3f3e`（#03 写回短路）引入，`main` 上无此函数。

## 修法

给 `projectServerShape` 加第三参控制**递归层**是否丢弃空数组，`storedDataMatchesBaseline` 的两处投影都传 `false`。

要点：

- 顶层键本来就不能丢（现有注释已说明），现在要让**所有层**都保留空数组键。
- 但 `moduleSyncQueue.ts:96` 也在用 `projectServerShape(proposed)` / `projectServerShape(remoteItems)` 做单模块短路——那一路的默认行为（丢空数组）是否需要保持，要想清楚并在注释里写明白，不要顺手改坏。
- `deepEqual` / `storedDataEqual` / `equal` 一行都不能动：本地前后比较必须区分「空集合」与「缺键」。

## 验收

## Comments

### local — 2026-12-08T23:37:57.607Z
**做了什么**：`src/services/stateMerge.ts:177` 的 `projectServerShape(value, dropEmptyArrays = true)` 递归两处改为透传 `dropEmptyArrays`，`storedDataMatchesBaseline` 的两处投影（`:332-333`）都传 `false`，于是所有层都保留空数组键。`deepEqual` / `storedDataEqual` / `equal` 一行未动。`moduleSyncQueue.ts` 的单模块短路保持默认 `true` 不变。

**怎么验证**：单测 `tests/unit/stateMerge.spec.ts` 四例探针（嵌套 attachments 清空、整键删除、costs[].paymentRecords 清空 → 均断言 false；baseline 本就省略空数组的对照组 → true）；端到端 `tests/e2e/recordAttachmentRemoval.spec.ts`（移除记录最后一个附件 → 断言真发出 PUT 且体内 attachments 为空）；`canApplyRemotePoll` 在本地清空嵌套数组时返回 false 的用例。门禁 exit=0（189 文件 / 1316 passed | 1 skipped），232 上跑过一次。

**已知遗留（重要，写给后来者）**：复核第三轮（t32）用破坏性实验纠正了分工——把 own 投影改回 `projectServerShape(local, true)` 时红的是「顶层集合清空」那 2 条，**不是**那四条嵌套探针。嵌套场景实际由 `dropEmptyArraysMissingFrom`（`:199-214`）与 `trimToReferenceShape` 的 `if (depth > 0)` 分支（`:252-258`）守着，`projectServerShape` 的第二参守的是顶层集合清空。另外该函数曾有第三个参数 `nestedDropEmptyArrays`，已因冗余删除；要加回来必须同时给出「只有该参数在场才能过」的用例。


## 进度
