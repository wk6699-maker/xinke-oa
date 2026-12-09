<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-806a7bca-5989192 -->
<!-- DSH-CREATED: 2026-12-08T19:21:35.100Z -->
# 18: 保存后每 ~650ms 持续 PUT 不收敛：storedDataMatchesBaseline 只对齐顶层键，嵌套数组元素未按本地键集裁剪

**What to build:** 在 `storedDataMatchesBaseline` 路径上做两层对齐：① 递归按本地键集裁剪（不只顶层）；② 新增 `SERVER_OWNED_KEYS`（`operatorId`/`operatorName`/`operatorUpdatedAt`/`recordNumber`/`invoiceSourceVersion`）+ `stripServerOwnedKeys` 递归剥离，避免服务端所有权字段永远不等导致本地永不收敛。`deepEqual` / `storedDataEqual` / `equal` 一行不动。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 新增一条费用后静置 25 秒，PUT 次数 ≤ 2（正常应只有 1 次，即保存那次）
- [x] 编辑已有费用后同样收敛
- [x] 3 客户端场景：一个客户端新增费用后，三个客户端的 PUT 都收敛
- [x] 票 03 的既有验收不回退：零操作 62 秒 delta=0
- [x] 删除操作不被短路吞掉（顶层空集合仍算差异）
- [x] 单测覆盖：服务端多字段（`recordNumber`/`invoiceSourceVersion`）时判为相等；本地真改动时判为不等；顶层集合清空时判为不等
- [x] `npm run gate` exit=0
- [x] 232 上实测留证

## 现象

新增一条费用后，客户端每 ~650ms 持续 `PUT /api/state`，静置 25 秒不收敛。t20（#17）在 232 上实测：

| 实例 | 静置 25 秒内的 PUT 次数 | 间隔 |
|---|---|---|
| t20 版（含 #17） | 39 | ~646ms |
| `git archive HEAD` 导出的 baseline 对照 | 37 | ~646ms |

两个数几乎相同，说明**不是 #17 引入的**，是票 03 之前就存在的既有缺陷——但票 03 没能覆盖它。

## 为什么这推翻了票 03 的部分成果

票 03 的验收是「2/3 客户端**零操作** 62 秒 delta=0」，那测的是没做任何编辑的状态。一旦新增一条费用（用户最常处的状态），写回短路就完全失效，进入无限 PUT 循环：每个客户端每秒 1.5 次全量状态写，3 个客户端就是每秒 4.5 次。

## 根因（已定位到行）

`src/services/stateMerge.ts:184-194` 的 `storedDataMatchesBaseline` **只按顶层键集对齐**：

```ts
const own = projectServerShape(local, false) as Record<string, unknown>;
const remote = projectServerShape(baseline, false) as Record<string, unknown>;
const projected: Record<string, unknown> = {};
for (const key of Object.keys(own)) {
  projected[key] = remote[key];     // ← 只对齐顶层，records 整个数组原样搬过来
}
return deepEqual(own, projected as StoredData);
```

`records` 这个顶层键对齐后，数组**内部元素**没有按本地键集裁剪。于是：

- 本地 `records[0]` 没有 `recordNumber` / `invoiceSourceVersion`（服务端写入时才补，见 `server/record-numbering.mjs` 的 `assignRecordNumbers`、`server/customer-invoice-sources.mjs`）
- baseline 的 `records[0]` 有这两个字段（PUT 响应确实带回来了，已实测确认）
- `deepEqual` 必为假 → 短路永不生效

**已排除的两个猜测**（impl-b 在 232 上直接打 `PUT /api/state` 验证）：

```
GET  records[0]: recordNumber=FY-20261209-00022 | invoiceSourceVersion=1 | operatorUpdatedAt=2026-12-08T19:15:50.266Z
PUT  状态: version=5425  error=无
PUT  records[0]: recordNumber=FY-20261209-00022 | invoiceSourceVersion=1 | operatorUpdatedAt=2026-12-08T19:15:50.266Z
```

① 不是「PUT 响应没带这些字段」——带了；② 不是「`projectServerShape` 比对时丢了」——它只丢空数组，不丢非空字段。`baseline.current = result.payload ?? sent`（票 03 改的）是好的，baseline 里确实有这些字段。

## 建议改法

`storedDataMatchesBaseline` 要**递归按本地键集对齐**：数组内每个元素也按本地对应元素的键集裁剪，只保留两边都有的键再比。

顶层行为**必须保持现状**——顶层丢空数组键会让「本地清空某集合」与「baseline 仍有内容」双双变成「键不存在」被误判相等，删除操作会被短路吞掉（`stateMerge.ts:161-166` 的注释已写明这一点）。

两种实现路径，任选：

1. 给 `projectServerShape` 加一个「按参考形状裁剪」的模式，只在 `storedDataMatchesBaseline` 里用，不影响 `storedDataEqual` 的通用语义；
2. 在 `storedDataMatchesBaseline` 里单独写一个递归裁剪函数。

**不要改 `projectServerShape` 的默认语义**——`storedDataEqual` 还在用它，本地前后比较必须区分空集合与缺键。

## 附带说明（不用改）

`operatorUpdatedAt` 那条差异是同源问题的另一面，但服务端已经处理好：`server/record-operators.mjs:13-15` 有 no-op 分支，内容没实质变化时 `structuredClone(before)` 保留旧时间戳，不会每次盖新值。嵌套键集对齐修好后，`operatorUpdatedAt` 不会再造成误判。

## 验收


## 证据

t20 的 completed output 与 impl-b 在 232 上的 `PUT /api/state` 形状探测（`/tmp/t20-putshape.sh`）。

## Comments

### local — 2026-12-08T20:02:27.076Z
t21 提交 1e04d44 修好（合并 cf774ac）。根因有两层：① 递归键集裁剪只对齐顶层，嵌套数组元素多出的 borrowingBorrowers 等键未裁；② 更关键的是 operatorUpdatedAt 等 5 个服务端所有权字段两端都有键、值永远不等（客户端 useFeeOperations.ts:16 自盖时间戳，服务端 record-operators.mjs:16 落盘再盖一次），mergeValue 标量分支在「两边都改了」时 return local，本地永不收敛。修法：新增 SERVER_OWNED_KEYS（operatorId/operatorName/operatorUpdatedAt/recordNumber/invoiceSourceVersion）+ stripServerOwnedKeys，只在 storedDataMatchesBaseline 路径上递归剥离；deepEqual/storedDataEqual/equal 一行未动，并有用例钉住「只差 operatorUpdatedAt 的两份本地快照 deepEqual 仍为 false」。232 实测四组全部 puts=0（新增费用静置 25s、编辑已有记录 25s、3 客户端 25s、零操作 62s）；反向对照把 stateMerge.ts 回退到基点后同探针测出 38 次 PUT、中位间隔 649ms，证明 0 是真收敛。单测 32 条（stateMerge 19 + serverStateSync 13），反向验证把 stripServerOwnedKeys 改恒等后新用例立刻变红。gate exit=0（188 文件 / 1288 passed | 1 skipped）。客户端自盖时间戳的根因另开 #19 处理。

### local — 2026-12-08T20:02:35.573Z
**更正票面一处被实测推翻的结论**（正文「附带说明（不用改）」段）：

原文写「`operatorUpdatedAt` 那条差异是同源问题的另一面，但服务端已经处理好：`server/record-operators.mjs:13-15` 有 no-op 分支，内容没实质变化时 `structuredClone(before)` 保留旧时间戳，不会每次盖新值。嵌套键集对齐修好后，`operatorUpdatedAt` 不会再造成误判。」

**这段不成立**，t21 实测推翻了它：

1. `storedDataMatchesBaseline` 比对的是**本地快照 vs 服务端 baseline**，不是「服务端上一次 vs 这一次」。no-op 分支保护的是后者，与这里无关。
2. 新增记录时 `before` 是 `undefined`（`previous.get(item.id)` 取不到），no-op 分支根本不进入，直接走 `return { ...details, operatorId: userId, operatorName, operatorUpdatedAt: new Date().toISOString() }`。
3. 客户端在 `src/hooks/useFeeOperations.ts:16` 已经自己盖过一次时间戳。两端各盖一次，必然差几毫秒，**这是结构性不等，不是偶发**。
4. `mergeValue` 的标量分支在「两边都改了」时 `return local`，本地永远不收敛到服务端时间戳——所以光做嵌套键集对齐修不好，必须把这几个字段排除出比较。

实测佐证：只做递归键集裁剪、不做字段剥离时，232 上仍是 25 秒 37 次 PUT。

因此真正的修法是两层（1e04d44 已含）：递归键集裁剪 + 服务端所有权字段剥离。客户端自盖时间戳的根因另开 #19。

## 进度
