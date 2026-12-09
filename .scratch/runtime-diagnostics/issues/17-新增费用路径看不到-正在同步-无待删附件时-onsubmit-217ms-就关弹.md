<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-eba7eaaf-5989167 -->
<!-- DSH-CREATED: 2026-12-08T17:19:17.755Z -->
# 17: 新增费用路径看不到「正在同步」：无待删附件时 onSubmit 217ms 就关弹窗

**What to build:** 把 `flushSave` 暴露成 `ServerSyncPort` 上可 await 的 promise（落在 `src/hooks/useServerSync.ts`），`useRecordDomain.ts` 的 `saveRecord` 改成**落盘成功才关弹窗**，让新增费用路径的「正在同步」持续到真实写完成；失败时不关弹窗并给专门文案。

**Blocked by:** None (can start immediately)

**Status:** resolved

## 维护者原话

出处：本会话（2026-12-09 01:18）impl-b 关于 t17 的报告
> 还有一个残留，inScope 外，需要你决定是否开票：新增费用路径上「正在同步」**看不到**。`onSubmit` 里 `Promise.all(attachmentsToDelete.map(...))` 在无待删附件时是 `Promise.all([])`，立即 resolve，实测弹窗在点击后 **217ms** 就关闭，`recordSaving=true` 撑不过一帧。也就是说：只有「编辑并移除附件」这条路径能看到同步反馈，最常规的「新增费用」路径依然看不到。根因在 `src/hooks/useRecordDomain.ts`（`closeRecordModal()` 在 `setRecordSaving(false)` 之前同步执行），不在本票 inScope，我没动。若要真修，得把 `recordSaving` 的复位与弹窗关闭的顺序/时机重新设计（或让新增路径等一次真实落盘）。



## 现象

#15 修好 `RecordModal` 的同步反馈接线后，impl-b 在 232 上做正反对照时发现：**只有「编辑并移除附件」这条路径能看到「正在同步」**，最常规的「新增费用」路径依然看不到。

实测（MutationObserver 记录保存按钮每次变化，DELETE 人为延迟 3s）：

- 编辑并移除附件：`{"t":5750,"text":"正在同步","disabled":true}` 持续约 3.1s ✅
- 新增费用：点击后 **217ms** 弹窗就关闭了，`recordSaving=true` 撑不过一帧 ❌

## 根因

`src/hooks/useRecordDomain.ts` 的 `onSubmit`（约 `:541-559`）：

```js
const deletionResults = await Promise.all(
  attachmentsToDelete.map((attachment) => apiFetch(...))
);
...
closeRecordModal();
```

无待删附件时 `Promise.all([])` 立即 resolve，`closeRecordModal()` 紧接着同步执行，弹窗在下一帧前就没了。真正的落盘（`PUT /api/state`）是 `src/services/serverStateSync.ts:75` 里 data 变化后 450ms 定时器触发的，**在 `onSubmit` 返回之后**——也就是说弹窗关闭时数据根本还没发出去。

所以「正在同步」在这条路径上不是没接线，而是**根本没机会显示**。

## 影响

新增费用是最高频的录入路径。#02 与 #15 想解决的问题（用户点保存后不知道有没有生效、反复点）在这条路径上依然存在，而且更糟：弹窗关闭给人一种「已经成功了」的错觉，实际落盘还没发生。

## 建议改法

`recordSaving` 的复位与弹窗关闭的顺序/时机需要重新设计。两条可选方向：

1. **让新增路径等一次真实落盘**：`onSubmit` 里在 close 之前等 `persistStateSnapshot` 那次写完成（把 450ms 防抖的那次写暴露成可 await 的 promise）。这样「正在同步」显示的时长就对应真实等待，语义也正确。
2. **保留乐观关闭，但给出落盘反馈**：弹窗立即关，改在顶部/列表行显示「正在同步」状态直到落盘完成或失败。改动面更大，但符合「保存即关闭」的既有交互。

方向 1 更小、语义更准，但要注意失败时用户已经看不到弹窗了——需要在关闭前把失败结果报出来，或失败后重开弹窗。

**先读 `src/services/serverStateSync.ts` 与 `useServerSync.ts` 搞清 450ms 防抖与写回短路的现有契约**（票 03 改过 `persistStateSnapshot`，有 `onUnchanged` 回调与 baseline 语义），再决定。

## 证据

`#15` 的 232 实测记录，impl-b 报告（t17）。回退版对照：`{"t":5616,"text":"正在保存","disabled":true}`。

## Comments

### local — 2026-12-08T19:22:11.085Z

### local — 2026-12-08T19:22:16.931Z
t20 提交 a20ad31（合并 a58ee0a）修好：flushSave 暴露成可 await 的 promise，新增费用路径「正在同步」可见 498ms，首个 PUT 966ms 早于关窗 1110ms；失败时弹窗不关并给专门文案。六条验收 232 实测全过，gate exit=0（1278 passed | 1 skipped）。
## 已修复（t20，提交 `a20ad31`，合并 `a58ee0a`）

### 修法

`flushSave: () => Promise<boolean>` 加进 `ServerSyncPort`，实现落在 `src/hooks/useServerSync.ts`（timer/`inFlight`/`version`/`baseline` 都在 `:59-64`，防抖 useEffect 在 `:166-179`，只有这里能承担）。语义：

1. 先 `setTimeout(0)` 让事件处理器里的 `setState` 提交进 `dataRef`（否则读到旧快照）；
2. 若 `hasPending || !storedDataMatchesBaseline(dataRef.current, baseline.current)` 才需要写，否则直接返回 `true`——**票 03 的写回短路原样保留，一行未动**；
3. 清掉自己的 timer 后等一个防抖窗口（450ms）再 `persist(dataRef.current)`，让「正在同步」的时长天然 ≥450ms，与真实落盘对齐；
4. 期间若 `inFlight` 已有别的写，等它结束；结束后若已与 baseline 一致就视为成功，避免误报失败。

`src/hooks/useRecordDomain.ts`：`ServerSyncPort` 加 `flushSave`，`saveRecord` 里**落盘成功才 `closeRecordModal()`**；失败不关弹窗并给专门文案。

### 两处 inScope 修正（都是我先前判断错）

1. **`src/hooks/useServerSync.ts`**：我原以为 `serverStateSync.ts` 的纯函数能承担，实际它不知道防抖窗口；`useRecordDomain.ts` 拿不到 `version`/`baseline`。只有 `useServerSync.ts` 能改。
2. **`src/App.tsx`**：我原说「`getServerSync: () => serverSync` 会自动带上 `flushSave`，不用改 App.tsx」——**只在真实返回值那条路径成立**。`App.tsx:374-392` 是 `useRef<RecordDomainCallbacks>` 的**初始占位对象**，`getServerSync` 返回三个空方法，`ServerSyncPort` 加 `flushSave` 后必然 TS2769：

```
src/App.tsx(380,26): error TS2769: No overload matches this call.
  Property 'flushSave' is missing in type '{ restoreSavedPayment: ...; }'
  but required in type 'ServerSyncPort'.
```

补一行 `flushSave: async () => false,` 即可，语义与其他占位方法一致（永不真被调用，真实 `serverSync` 会覆盖）。

### 232 六条验收实测

| 场景 | 实测 |
|---|---|
| 新增路径「正在同步」可见 | **498ms** |
| 首个 PUT 早于关窗 | PUT 966ms < 关窗 1110ms，落盘先于关窗 `true` |
| 失败路径 | 6000ms 起弹窗仍开 + toast「保存失败，费用明细尚未同步到服务端，请重试」 |
| 编辑路径 | 同步可见 491ms |

本机 gate `1278 passed | 1 skipped (1279)` exit=0；232 gate `188 passed` / `1278 passed | 1 skipped` exit=0，`npm run build` exit=0。

### 顺带发现的既有缺陷（已开票 #18）

保存后客户端每 ~650ms 持续 `PUT /api/state` 不收敛，静置 25 秒 39 次（baseline 对照 37 次，间隔同为 ~646ms）——**不是本票引入**。根因：`src/services/stateMerge.ts:184-194` 的 `storedDataMatchesBaseline` 只对齐顶层键，嵌套数组元素未按本地键集裁剪，服务端补的 `recordNumber`/`invoiceSourceVersion` 让 `deepEqual` 永远为假。这条推翻了票 03 的部分成果：票 03 测的是「零操作」状态，一旦编辑过就短路失效。

### 232 环境两条

- `~/.cache/ms-playwright` 现为 chromium-1255，`~/xinke-oa-t15/node_modules` 的 playwright 1.63.0 起不来；改用 `~/xinke-oa-t02/node_modules/playwright/index.js`（1.65.2）。
- rsync 时误删了 232 上 t17 目录的 `.env`，已重建并跑通全部验收。

## 进度

- 进度：100%（2026-12-09T03:22:11+08:00）：t20 提交 a20ad31 已合并（a58ee0a），六条验收 232 实测全过，gate exit=0
