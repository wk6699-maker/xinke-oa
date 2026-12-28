<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: ready-for-agent -->
<!-- DSH-IDEMPOTENCY-KEY: deck-9c6fe4b3-5994517 -->
<!-- DSH-CREATED: 2026-12-27T07:05:31.206Z -->
# 01: 清理零引用导出并把 publicPayload 的逐笔查找改为 Map 索引

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** resolved

## 目的

上一轮只读分析给出两项可安全落地的清理/优化，现按既有票流程实施并在 232 验证：

1. **3 处零引用导出**（全仓唯一出现是定义行，删除不影响任何调用方）：
   - `src/services/payrollAttachments.ts:20` `uploadPayrollAttachments`（同文件的 `pickedFiles` 有真实引用，保留）
   - `src/services/fundsHistoryPresentation.ts:33` `sourceTypeLabel`
   - `server/borrowing.mjs:53` `borrowingState(payload)`
2. **`server/access.mjs:12` `publicPayload` 的逐笔线性查找改为一次构建的 Map 索引**：
   - `payments` 每笔 `(funds?.events || []).find(e => e.sourceType === 'customerReceipt' && e.sourceId === 'payment:' + id && !e.voided)`
   - `costs[].paymentRecords` 每笔同理查 `'costPayment'` / `'cost:' + id`
   - `dailyExpenses[].paymentRecords` 每笔 `(funds?.accounts || []).find(a => a.id === payment.accountId)`
   - `costPaymentReviewView` 每笔被调用两次，只调用一次
   - 语义必须与原来逐字节一致：仍取**第一条**匹配（原 `find` 语义），仍只按 `!event.voided` 过滤（**不能**直接换成 `activeFundsEvent`，后者还排除 `reversesEventId` 与 `revoked`，语义不同）；输出对象键序与内容不变。
3. **gzip 复核（不改代码）**：生产 https://oa.xinke518.com 与 232 经 nginx 均已返回 `Content-Encoding: gzip`（232 `/api/state` 230,979B → 36,416B），仓库 `infra/xinke-oa-gzip.conf` 与 232 `/etc/nginx/conf-enabled/gzip.conf` 已存在，此项已生效，不纳入改动，只在票面记录复核证据。

## 验收

- 3 处导出删除后 `tsc -b`、eslint、既有单测全绿；全仓 grep 无残留引用。
- 新增/补充 `publicPayload` 单测覆盖：客户回款与成本付款的已入账投影（`fundsAccountId`、`receiptReview`/`paymentReview`）、**作废（voided）事件不被选中**、同 source 多条事件取第一条（索引与 find 语义一致）、日常费用付款的 `accountName` 解析。
- 232 上 `npm run gate` 退出码 0，数字写入 `docs/current-state.md` 基线。
- 可选基准：232 上对同一份真实 payload 比较改前/改后 `publicPayload` 调用耗时与输出 deepEqual（仅记录，不作为门禁）。
- 新测试登记 `docs/tests-registry.md`；改动提交到分支 `ticket/51-cleanup-perf` 并合并 main。

## Comments

### local — 2026-12-27T07:25:38.943Z
完成情况（232 验证）：
- ①删除三处零引用导出：`src/services/payrollAttachments.ts` 的 `uploadPayrollAttachments`（连同仅它使用的 `InventoryAttachment` 类型导入）、`src/services/fundsHistoryPresentation.ts` 的 `sourceTypeLabel`、`server/borrowing.mjs` 的 `borrowingState`。
- ②`server/access.mjs` 新增 `firstLiveEventIndex(events)`（按 `sourceType → sourceId` 建 Map，跳过 `voided`、同源保留第一条）与 `firstAccountIndex(accounts)`；`publicPayload` 的客户回款 / 成本付款已入账投影、`costPaymentReviewView`（每笔只调一次）、日常费用付款 `accountName` 均改为查索引，语义与逐笔 find 一致。
- ③新增 `tests/unit/publicPayload.spec.ts`（5 条：已入账投影、作废事件不选中且同源取第一条、只有作废事件不投影、历史待核实字段优先、accountName 解析）；`docs/tests-registry.md` 单元 235→236 并登记。
- 232 gate 退出码 0：单元 236 文件 / 1712 通过 + 1 跳过（1713 项）；check-size 372；check-boundaries 348；check-ui 通过；check-registry 295（unit 236 / e2e 59）；eslint 0 error（2 条既有 warning）。
- 基准（232 常驻真实状态，payments 28 / costs 85 / events 68 / accounts 6 / dailyExpenses 8）：改前 `server/access-before.mjs` 与改后对全部 7 个用户 `publicPayload` 输出 `isDeepStrictEqual` 7/7；20 次均值 1.14 ms → 0.75 ms。
- gzip 复核：`infra/xinke-oa-gzip.conf` 已在生产与 232 nginx 生效（`/api/state` 564,390B → 93,410B），本轮不改代码。
- 提交 `c0cb482`（代码）+ `cb4a83a`（文档）在分支 `ticket/51-cleanup-perf`，已快进合并 main；`server/access.mjs` 已同步 232 常驻 `~/xinke-oa`（备份 `server/access.mjs.bak-t51`），重启 `xinke-oa-232-test` 后 8788 首页 200、admin 登录 `/api/state` 200（version 6027，28 payments）。`docs/current-state.md` 顶部已记录票 51 基线段。

### local — 2026-12-27T07:25:38.959Z
已完成并验证：三处零引用导出删除、publicPayload 索引优化、232 gate 通过并部署 232 常驻；gzip 复核已在生产与 232 生效，无代码改动。

## 进度
