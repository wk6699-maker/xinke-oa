<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-319d40c8-5989196 -->
<!-- DSH-CREATED: 2026-12-08T19:40:17.246Z -->
# 19: 客户端伪造服务端时间戳：本地写入时自己盖 operatorUpdatedAt，与落盘值永远不等

**What to build:** 客户端本地写入时不再伪造 `operatorUpdatedAt`——`src/hooks/useFeeOperations.ts` 与 `src/hooks/useClientDomain.ts` 的 operator 快照只保留 `operatorId`/`operatorName`，时间戳等服务端返回后自然带上；顺带更正 `src/services/stateMerge.ts` 里关于该字段的失效注释。

**Blocked by:** None (can start immediately)

**Status:** resolved

## 现象

客户端在本地写入时自己盖服务端时间戳，与服务端落盘时盖的必然差几毫秒。

- `src/hooks/useFeeOperations.ts:16`：`operatorUpdatedAt: new Date().toISOString()`
- `src/hooks/useClientDomain.ts:674`：同上
- 服务端 `server/record-operators.mjs:16` 落盘时**再盖一次** `new Date().toISOString()`

结果：同一条记录在两端的 `operatorUpdatedAt` 永远不相等（实测 `2026-12-08T19:35:46.989Z` vs `2026-12-08T19:35:47.724Z`）。

## 影响

**本身不影响正确性**——服务端是权威，落盘时以服务端时间为准，客户端那个值只是乐观显示的占位。

**但它把 #18 的写回短路彻底打死了**：`mergeValue` 的标量分支在「两边都改了」时 `return local`，本地永远不收敛到服务端时间戳，于是每 650ms 一轮 PUT 无限循环。#18 用「服务端所有权字段不参与一致性判断」绕开了它，但根子还在：客户端在伪造一个它无权决定的值。

## 建议改法

客户端本地写入时**不盖** `operatorUpdatedAt`（也不盖 `operatorId`/`operatorName`，同理）。显示层在字段缺失时回落到「待服务端确认」或直接不显示时间，等服务端返回后自然带上。

如果产品要求乐观显示操作人，可以只盖 `operatorId`/`operatorName`（这两个由当前登录会话决定，客户端知道正确答案），**只把 `operatorUpdatedAt` 留空**。

## 注意

改完要确认：本地新建的记录在服务端返回前，UI 不会因为缺 `operatorUpdatedAt` 而报错或显示异常。涉及 `useFeeOperations.ts`、`useClientDomain.ts` 与相关展示组件。

## 关联

#18（保存后无限 PUT）用 A 方案绕开了这个字段，本票是根因修复。两票都做完后，`storedDataMatchesBaseline` 里的字段剥离可以再评估是否还需要保留（大概率仍需要——服务端补的 `recordNumber`、`invoiceSourceVersion` 客户端本来就不产生）。

## Comments

### local — 2026-12-08T20:52:46.132Z
客户端不再伪造服务端时间戳。

做了什么：`src/hooks/useFeeOperations.ts` 的 operator 快照只保留 `operatorId`/`operatorName`，去掉 `operatorUpdatedAt: new Date().toISOString()`；`src/hooks/useClientDomain.ts:668` 运维资料保存同样去掉。`server/` 一行未碰。顺带更正 `src/services/stateMerge.ts:220-226` 的失效注释（只改注释，`SERVER_OWNED_KEYS`/`stripServerOwnedKeys`/`deepEqual` 逻辑未动）。

怎么验证的：提交 `0a465df`（代码+单测）、`80b295b`（e2e）、`7cd436c`（注释）。`npm run gate` exit=0，189 文件 / 1296 passed | 1 skipped。232 上 `npx playwright test tests/e2e/clientTimestampOwnership.spec.ts` 3 passed（新增费用不带时间戳 14.3s、编辑不覆盖服务端时间戳 8.0s、本地新建记录显示操作员而非 Invalid Date 11.2s），前一轮 `--repeat-each=2` 6 项全绿。反向验证：把 `operatorUpdatedAt` 补回去 → 单测 2 红、e2e 1 红（`Received: "2026-12-08T20:45:15.499Z"`）。`tests/unit/stateMerge.spec.ts` 19 条全绿，含 #18 的边界用例。

已知遗留：e2e 用例 3 靠 `page.route` 把整表 PUT 压后 3 秒才造出「服务端未确认」窗口——真实网络下这个窗口极短，用例属强化验证而非日常回归路径。

## 进度
