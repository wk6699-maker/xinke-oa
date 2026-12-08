<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-eba7eaaf-5989167 -->
<!-- DSH-CREATED: 2026-12-08T17:19:17.755Z -->
# 17: 新增费用路径看不到「正在同步」：无待删附件时 onSubmit 217ms 就关弹窗

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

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

## 进度
