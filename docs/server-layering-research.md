# 服务端分层调查：`server.mjs` 路由段与两种重构方案

> 调查日期：2026-11-29。仓库：`D:\Procjet\xinke_oa`。
> 本次为**只读调查**：阅读 `server.mjs`、`server/*.mjs`、`shared/*`、`tests/*`、`docs/*`、`scripts/deploy-production.ps1`，未修改任何源码，未启动 `node server.mjs`，未运行 Playwright / vitest / build，未创建提交。本文行号对应调查时的 HEAD，动手前需重新核对。

## 0. 结论

- **推荐方案 B**：保留 `server.mjs` 的 `if/else` 分派骨架，把每个分支的分支体迁到 `server/handlers/*.mjs`，横切关注点抽成独立模块。理由一句话：现有 HTTP 行为契约里有一批**无法用统一 router 前置表达的顺序与回退语义**（session 先于 method、`/api/state` 的 405 先于 session、未知路径回退 SPA），B 能逐分支搬迁并逐步回归，A 会把这些风险集中到第一步且收益滞后。
- 第一刀（B0 + B1 + B2）：纯 HTTP/session/static、访问控制、`/api/auth/logout|me`、`GET /api/state`、上传族。约搬 590 行，`server.mjs` 剩余约 **1350–1450 行**。
- 横切语义落点：`server/http.mjs`、`server/session.mjs`、`server/static.mjs`、`server/access.mjs`、`server/uploads.mjs`；错误映射用「机制统一、映射表按路由声明」的 `sendFailure`。
- 最大风险三条：①分支之间的隐式顺序与 SPA 回退；②各分支 catch 映射的先后差异；③5 处 20 次重试循环的 `break`/`return` 与提交副作用差异。

## 1. 基线事实与调查边界

| 项 | 事实 |
| --- | --- |
| `server.mjs` 规模 | 1931 行 / 80,529 字节，44 个顶层函数，**没有任何 `//` 顶层分区注释** |
| 分派入口 | `const server = createServer(async (req, res) => {` 在 1106 行；`pathname` 在 1115 行；长 `if/else` 链直到 1884 行 |
| 分派单元 | 24 个（含 OPTIONS、静态回退、两个 `/api/state` 405 分支） |
| 业务层 | `server/` 下 40 个模块，以**纯函数**为主：`(payload, userId, command, ...) → { payload, result, replay }`；另有 `permits` 之类的常量导出；没有 HTTP handler 雏形 |
| 共享层 | `shared/` 17 个文件（`.mjs` 与 `.d.mts` 成对出现），只有权限 key 目录（`inventory-permissions.mjs`、`funds-permissions.mjs` 等），没有鉴权函数 |
| 测试 | 24 个 HTTP 级 `tests/unit/*Api*.spec.ts`，经 `tests/inventory-fixture.mjs` 真实 spawn `node server.mjs`；另有单元层 spec |
| 工程约束 | HEAD 的 `package.json`：`type: module`、Node >= 22.5；调查开始时无 lint 脚本、无 CI；脚本 `dev=node dev.mjs`、`api=node server.mjs`、`test:unit=vitest run tests/unit --pool=threads`、`test:e2e=playwright`、`build=tsc -b && vite build`。**工作区当前还有他人未提交的并发改动**：`eslint.config.mjs`、`scripts/check-size.mjs`、`scripts/check-boundaries.mjs` 与 `lint` / `check:size` / `check:boundaries` / `gate` 脚本，见 1.1 |
| 部署 | `scripts/deploy-production.ps1` 复制 `server` 与 `server.mjs`，`server/` 为整目录，新增子模块会被带上（按脚本字面推断，未实际部署验证） |
| 文档 | `docs/` 现有 41 个 kebab-case 文件；本文件写之前不存在 |

### 1.1 工作区里正在落地的门禁（非本次改动）

调查期间 `git status` 显示以下未提交文件（由其他并行工作产生，不是本次调查写入）：

- `scripts/check-size.mjs`：单文件上限 **1200 行**；`server.mjs` 在 `EXEMPT` 中登记为 **1931 行**，票号 `#09 server.mjs 第一刀：路由装配与 handler 外提`；豁免只允许持平或下降，拆解后必须把基线改小，否则只是 warning，但**一旦行数高于基线立即 error**。
- `scripts/check-boundaries.mjs`：`shared-pure`（`shared/` 不得依赖 `src/` 或 `server/`）、`server-no-src`（`server.mjs` 与 `server/` 不得依赖 `src/`）等 import 方向规则；新增 `server/handlers/*.mjs` 也受 `server-no-src` 约束。
- `package.json` 新增 `lint`、`check:size`、`check:boundaries`、`gate`（eslint + tsc + vitest + 两个 check）。

对分层方案的含义：

1. 每一步搬迁都要同步把 `EXEMPT` 里的 `server.mjs` 行数改成实际值，否则门禁不会失败但会持续警告，且下一次有人加行就会爆。
2. **不能先「加 import」再在后续提交里删旧代码**：B0 若只加新模块的 import 而旧代码还没删，`server.mjs` 行数会先上涨，直接触发 `check-size` error。每个搬迁 PR 必须在同一个提交内完成「加 import + 删旧实现」。
3. `server/handlers/` 下的新文件按 1200 行上限拆分；按本方案的单文件规模远低于上限。
4. 这两条门禁与 B 的方向一致，等于把「拆完又长回去」堵住；A 的 router 表若一次替换，也必须在同一提交内删掉旧 if/else。

调查没有覆盖运行时动态行为：MySQL 路径、SMTP 实发、调度器实际触发均未执行，只能依据代码与既有 HTTP spec 判断。

## 2. 路由段行号表

### 2.1 表

「可外提纯逻辑」列只标 HTTP 关注点；「业务实现」列是当前已存在的领域模块。

| # | 行号 | 方法 / 路径 | 分支内主要动作（含状态码 / 错误文案） | 可外提纯逻辑 | 业务实现 |
| --- | --- | --- | --- | --- | --- |
| 1 | 1107–1114 | OPTIONS，所有路径 | 在 `requestPath` 之前短路；`writeHead(204, { allow-methods: GET,POST,PUT,DELETE,OPTIONS, allow-headers: content-type,if-match,authorization })`；`res.end()`；**无 ACAO** | OPTIONS 处理 | — |
| 2 | 1116–1179 | POST `/api/auth/login` | `readJsonBody` 默认 1MB；`.then(async)`；`readState`；identifier 去空白 + 小写后与 `username`/`email`/`phone` 比对；`verifyPassword`（`scrypt$` 或旧明文 `timingSafeEqual`）；不存在/停用/密码错 → 401 `Invalid credentials`；无 `passwordHash` 时写回升级（写失败仍继续）；`sessions.set(randomUUID(), { userId, lastActivity })`；`sendWithHeaders 200 { user: publicUser(user) }` + `set-cookie: sessionCookie`；内层 catch 500 `Login unavailable`；外层 `.catch` 400 `Invalid login payload` | `readJsonBody`、`sendWithHeaders`、`sessionCookie`、`verifyPassword` | `publicUser`（本文件 202–206） |
| 3 | 1180–1185 | POST `/api/auth/logout` | `currentSession` 可为 null；删除 token；`sendWithHeaders 204, null` + `set-cookie sessionCookie('', 0)`；**无 ACAO** | `currentSession`、`sendWithHeaders` | — |
| 4 | 1186–1204 | GET `/api/auth/me` | `currentSession`；无 session 401；`readState.then`；`permissionSet` 后无 user 或 `status` 停用 → `sessions.delete` + 401；200 `{ user }`；catch 503 `Database unavailable` | `currentSession`、`permissionSet`、`send` | — |
| 5 | 1205–1256 | POST `/api/auth/password` | session；body；`validPassword`（≥8 字符且 ≥3 类）否则 400 `INVALID_PASSWORD`；`readState`；`permissionSet.user` 缺失 401；写 `passwordHash`、`password: undefined`、`mustChangePassword: false`；`writeState` 失败 409 `State conflict`；200 `publicUser`；catch `FORBIDDEN` → 403 否则 400 `Password update failed`；外层 400 `Invalid password payload` | session、body、密码策略、`send` | `validPassword`、`passwordHash` |
| 6 | 1257–1312 | POST `/api/users/:id/reset-password`（regex `^\/api\/users\/([^/]+)\/reset-password$`） | session；body；`validPassword` → 400 `INVALID_PASSWORD`；`readState`；`requireAnyPermission(['users'])`；`decodeURIComponent(param)` 在 try 内；404 `User not found`；写 `mustChangePassword: true`；409；200；catch `FORBIDDEN` → 403 否则 400 `Password reset failed`；外层 400 `Invalid password payload` | session、body、路径参数 decode、权限 | `requireAnyPermission`（本文件 260–266） |
| 7 | 1313–1319 | `/uploads/*`（`pathname.startsWith('/uploads/')`） | `void serveUpload(req, res, pathname).catch(...)` → 500 `File read failed`。`serveUpload` 943–990：session 401；非 GET/HEAD 405；decode 失败 400 `Invalid URL`；`uploadFilePath`；`readState`；pending 归属或 `attachmentPermission` 否则 403；文件缺失 / basename 不符 404 `File not found`；200 `content-type` + `content-disposition: inline` + `cache-control: private,max-age=3600` + `x-content-type-options: nosniff`；HEAD 直接 end | `serveUpload`、`currentSession`、`readState`、`attachmentPermission`、路径解码 | — |
| 8 | 1320–1373 | POST `/api/uploads` | session；`readJsonBody(maxUploadBodyBytes = 140MB)`；`name = basename(name)`；`mime` 小写；`dataUrl` 正则 base64；`!name / !match / !isAllowedUpload` → 400 `Unsupported file type`；Buffer 空或 > `maxUploadFileBytes`(100MB) → 413 `File too large`；文件名 `upload-<uuid><ext>`；`writeFileSync(flag: 'wx')`；`pendingUploads.set(userId, { expiresAt: now + SESSION_IDLE_TIMEOUT_MS })`；201 `{ attachment: { id, name, mime: contentTypes[ext] || mime || 'application/octet-stream', size, url: '/uploads/<encodeURIComponent>' } }`；内层 400 `File upload failed`；外层 `PAYLOAD_TOO_LARGE` → 413 `Request too large`，否则 400 `Invalid upload` | body 上限、上传校验/存储、`pendingUploads` | `isAllowedUpload`、`uploadFilePath`（844–888） |
| 9 | 1374–1420 | DELETE `/api/uploads/*` | session；decode 失败 400 `Invalid URL`；`uploadFilePath` + basename 不符 400 `Invalid file path`；`readState.then`；pending 归属或 `attachmentPermission` 否则 403；`funds.receiptReviews` 或 `funds.costPaymentReviews` 命中 → 409 `核实凭证正在使用，不能删除`；`costs.paymentRecords` 命中 → 409 `付款凭证正在使用，不能删除`；存在则 `unlink`；`pendingUploads.delete`；204；内层 500 `File delete failed`；外层 503 `Database unavailable` | session、路径解码、`send` | `attachmentPermission`（889–941） |
| 10 | 1421–1441 | GET `/api/email/status` | session；200 `{ configured: Boolean(host && user && password && from), provider: host === 'smtp.qiye.aliyun.com' ? 'aliyun-enterprise' : 'custom', from }` | session | `smtpConfig` |
| 11 | 1442–1511 | POST `/api/email/test` | session；按 `req.socket.remoteAddress` 限 5 次/10 分钟，超限 429 `测试发送次数过多，请10分钟后再试`（**在 body 之前**）；body；`readState`；`requireAnyPermission(['users'])`；`normalizeRecipients`；`sendReminderEmail(payload, recipients, new Date(), 'test')`；写 `emailSchedule` 的 `recipients/lastTestAt/lastError`；200 `{ sent: true, recipients, ...result }`；catch：`SMTP_NOT_CONFIGURED` → 503、`INVALID_RECIPIENTS` → 400、`FORBIDDEN` → 403、否则 502；文案 `SMTP尚未配置，请联系管理员补充企业邮箱SMTP信息` / `收件邮箱格式不正确` / `邮件发送失败`；外层 `PAYLOAD_TOO_LARGE` → 413 `Request too large` 否则 400 `Invalid JSON` | 限流、body、session、权限 | `normalizeRecipients`(539–555)、`sendReminderEmail`(647–666) |
| 12 | 1512–1527 | GET `/api/company-info/:id/password`（regex） | session；`readState`；`requireAnyPermission(['companyInfoViewPassword'])`；entry 缺失 404 `Company information not found`；构造审计日志（`action: 'security'`、`entity: '公司信息密码'`、`summary: '查看公司信息密码：<name>'`）前置 `slice(0, 1000)`；`writeState` 失败 409 `State conflict`；200 `{ password: decryptCompanyInfoPassword(entry) }`；catch `FORBIDDEN` → 403 `Forbidden` 否则 400 `Unable to reveal password` | session、路径参数、权限 | `decryptCompanyInfoPassword`(122–128) |
| 13 | 1528–1548 | `/api/clients/:id/delete`（regex；**不限 method**） | session 401；`req.method !== 'POST'` → 405 `Method not allowed`（**session 在 method 之前**）；`readJsonBody(STATE_MAX_BYTES=5MB)`；`readState`；`deleteCustomer(state, userId, decodeURIComponent(id), command, requireAnyPermission)`；`replay ? state : writeState`；失败 409 `数据已更新，请刷新后重试`；`await cleanCustomerFiles()`；重新 `readState`；200 `{ ...latest, payload: publicPayload(latest.payload, userId), replay, result: { ...executed.result, cleanupPending: customerCleanupPending(latest.payload, command.operationId) } }`；catch `INVALID_JSON` 或 `URIError` → 400 `删除请求无效`；`PAYLOAD_TOO_LARGE` → 413 `删除请求过大`；`FORBIDDEN` → 403 `没有删除客户及关联记录的权限`；否则 `error.status \|\| 503` + `error.message` 或 `客户删除保存失败，请重试` | session、method 顺序、body、路径参数、权限 | `deleteCustomer`、`protectCustomerDeletion`、`cleanCustomerAttachments`、`customerCleanupPending`（`server/customer-lifecycle.mjs`） |
| 14 | 1549–1572 | `/api/payroll`、`/api/payroll/commands` | session；GET → `payrollView(payload, userId)`；POST commands → body 5MB；20 次重试 `readState → payrollFundsCommand → writeState`；成功 200 `{ result, ...(replay ? { replay: true } : {}) }`，`saved = true; break`；未成功 409 `数据繁忙，请重试`；其他 405；catch **先** `error.status \|\| 400`，`FORBIDDEN` 只换文案 `没有工资操作权限`（state 仍为 400） | session、body、`send` | `payrollView`（`server/payroll.mjs`）、`payrollFundsCommand`（`server/payroll-funds-command.mjs`） |
| 15 | 1573–1586 | `/api/customer-invoice-suppliers` | session；非 GET 405；`readState`；`requireAnyPermission(['clients'])` 且 `['cost']`；200 `supplierEntities.map({ id, name, archived })`；catch `FORBIDDEN` → 403 否则 400 `error.message` | session、method、权限 | `requireAnyPermission` |
| 16 | 1587–1632 | `/api/inventory`、`/api/inventory/commands`、`/api/customer-refunds`、`/api/finance-approvals`、`/api/daily-expense-payment` | session；GET：`dailyExpensePaymentView(payload, userId, query.id, permits)`、`financeApprovalView(payload, userId, permits)`、`customerRefundView(payload, userId)`、`inventoryView(payload, userId)`；`pathname.endsWith('/commands') && POST`：body 5MB；20 次重试 `inventoryFundsCommand`；内联抽 `paymentAttachments`（invoice.allocate/updateAllocated、invoice.add、approval.pay、supplierPayment.add/attach、supplierRefund.save/refund.save/refund.edit/dailyExpense.pay/dailyExpense.save，1609–1612）；附件存在 + pending 归属/过期/`attachmentPermission` 校验；`writeState`；200 `{ result: redactInventory(...), replay, approvalRequested: ... }`，`saved = true; break`；循环后 409 `数据繁忙，请重试`；其他 405；catch `FORBIDDEN` → 403 否则 400 `error.message` | session、body、`send` | `inventoryView`、`customerRefundView`、`permits`、`redactInventory`（`server/inventory.mjs`）、`financeApprovalView`（`server/finance-approvals.mjs`）、`dailyExpensePaymentView`（`server/daily-expense-payments.mjs`）、`inventoryFundsCommand`（`server/inventory-funds-command.mjs`） |
| 17 | 1633–1693 | `/api/funds/accounts`、`history`、`ledger`、`transfers`、`commands` | session；GET：`fundsTransfersView`、`fundsLedgerView(payload, userId, query, export ? 'export' : 'view')`、`fundsHistoryView`、`fundsAccountsView`；POST commands：body 5MB；20 次重试；1654–1676 三元选择器（`correction.*`、`funds.reconcile`、`funds.reconcile.revoke`、`funds.receipt.reject`、`funds.receipt.delete`、`funds.cost.reject`、`funds.payment.reject`、`funds.payment.delete`、`funds.event.reallocate`、`funds.transfer.correct`、`funds.transfer`、否则 `saveFundsAccount`）；`funds.reconcile` 的 `verificationAttachments` 校验；`writeState(..., command.type === 'correction.execute' ? executed.result.eventId : null)`；成功 200 `{ result, replay }` 后 **`return`（1686）**；循环后 409 `数据正在更新，请重试`；其他 405；catch `error.status \|\| 400`（不特判 FORBIDDEN） | session、body、`send` | `funds-accounts.mjs`、`funds-history.mjs`、`funds-ledger.mjs`、`funds-report.mjs`、`supplier-payment-correction.mjs`、`rejected-payment-delete.mjs`、`customer-receipt-review.mjs`、`cost-payment-review.mjs` |
| 18 | 1694–1720 | POST `/api/customer-receipts` | session；body 5MB；20 次重试；`alreadyPosted = funds.events.some(e => e.sourceType === 'customerReceipt' && e.sourceId === 'payment:' + command?.payment?.id)`；`alreadyPosted && !receiptReviewView(payload, payment.id)` → `receiveCustomerPaymentWithFunds`，否则 `submitCustomerReceiptForReview`；`command.payment.attachments` 附件校验；`writeState`；200 `{ version: state.version + (replay ? 0 : 1), payload: publicPayload(executed.payload, userId), payment, replay }` 后 **`return`（1714）**；409 `数据正在更新，请重试`；catch **先**判 `FORBIDDEN` → 403 `没有登记回款权限`，否则 `error.status \|\| 400` | session、body、`send` | `customer-receipt-funds.mjs`、`customer-receipt-review.mjs` |
| 19 | 1721–1746 | POST `/api/cost-payments` | session；body 5MB；20 次重试；`command.cost ? savePaidCostForReview(payload, userId, command, requireAnyPermission, normalizeIncomingPayload) : submitCostPaymentForReview(payload, userId, command, requireAnyPermission)`；`command.attachments` 校验；`writeState`；200 `{ version: state.version + (replay ? 0 : 1), payload, costs: executed.costs, replay }` 后 **`return`（1740）**；409；catch **先**判 `FORBIDDEN` → 403 `没有对应的成本付款操作权限`，否则 `error.status \|\| 400` | session、body、`send` | `cost-payment-review.mjs`、`cost-payment-funds.mjs` |
| 20 | 1747–1767 | GET `/api/state` | session 401；`readState.then`；`!permissionSet(...).user` → `sessions.delete` + 401；200 `{ ...state, payload: publicPayload(state.payload, userId) }`；catch `console.error('MySQL read failed:')` + 503 `Database unavailable` | session、`publicPayload`、`send` | `readState`(707–732) |
| 21 | 1768–1789 | PUT `/api/state/:module`（regex `^\/api\/state\/([A-Za-z][A-Za-z0-9_]*)$`） | session 401；`allowedModules = ['clients','records','payments','costs','dailyExpenses','companyInfoEntries','customerInfos','permissionGroups','users']`，不支持 404 `Unsupported module`；`readJsonBody 5MB.then(async)`；`expectedVersion = Number(if-match 去首尾引号)`；非整数或 `body.items` 非数组 → 400 `Invalid module payload`；`readState`；版本不符 409 `State conflict` + `...current` + `publicPayload`；`next = { ...current.payload, [moduleKey]: items }`；`normalizeIncomingPayload(current.payload, next, userId)`；`writeState`；失败 409；200 `{ version, updatedAt, module, items: publicPayload(saved.payload, userId)[moduleKey] }`；catch `FORBIDDEN` → 403 否则 `error.status \|\| 400`；外层 `.catch` 400 `Invalid JSON` | session、body、if-match 解析、`send` | `normalizeIncomingPayload`(361–490) |
| 22 | 1790–1793 | `/api/state` 且 method !== PUT | 405 `Method not allowed`，**在 session 检查之前** | method 顺序 | — |
| 23 | 1794–1797 | 其余所有路径 | `serveStatic(req, res)`：非 GET/HEAD 405；decode 失败 400 `Invalid URL`；越界或文件不存在回退 `index.html`；未知 GET 常返回 `index.html` 200；HEAD 结束；失败 404 `File not found` | `serveStatic` | `serveStatic`(1001–1038) |
| 24 | 1798–1883 | PUT `/api/state` | session 401；body 5MB；`expectedVersion = Number(if-match 去引号)`；非整数或 `!body.payload` 对象 → 400 `Invalid state payload`；`readState`；版本不符 409 `{ error, version, payload, updatedAt }`；`normalizeIncomingPayload`；`writeState`；`!saved` 重新 `readState` + 409 `{ ...latest, payload }`；200 `{ ...saved, payload }`；catch `console.error('MySQL write failed:')`；`typeof error.code === 'string' && error.code.startsWith('ER_')` → 503 `Database unavailable`；`FORBIDDEN` → 403 `Forbidden`；`INVALID_NEW_USER_PASSWORD / INVALID_USERS / INVALID_STATE / DOCUMENT_ID_IMMUTABLE / DUPLICATE_CLIENT_COMPANY` 或 `error.status` → 400 `error.message`；否则 400 `Invalid JSON` | session、body、if-match、`send` | `normalizeIncomingPayload`、`writeState`(734–785) |

### 2.2 匹配形态

- **精确 `===`**：`/api/auth/login`、`logout`、`me`、`password`；`/api/email/status`、`/api/email/test`；`/api/customer-invoice-suppliers`；`/api/customer-receipts`；`/api/cost-payments`；`/api/state`（GET 在 1747、405 在 1790、PUT 在 1798）；`/api/payroll` 与 `/api/payroll/commands`。
- **`startsWith` 前缀**：`/uploads/`（1313）、`/api/uploads/` 且 DELETE（1374）。
- **regex + 捕获组**（3 个）：`/api/users/:id/reset-password`（1259）、`/api/clients/:id/delete`（1528）、`/api/company-info/:id/password`（1512）、`/api/state/:module`（1768）。参数在 **使用点** 的 try 内 `decodeURIComponent`，因此 `URIError` 落到各分支自己的 catch，映射各不相同。
- **组内再分 method**：`/api/payroll` 组、inventory 五路径组、funds 五路径组。
- **纯 method 拒绝**：`/api/state` 非 PUT（1790），在 session 之前。
- **最后回退**：`pathname !== '/api/state'` → `serveStatic`（1794）。因此「路径匹配了但 method 不符」的分支会把请求交给静态层：`GET` 的未知 `/api/*` 常得到 `index.html` 200，非 GET/HEAD 得到 405 JSON。

> 结论性事实：`server.mjs` **没有统一的路由表、没有统一的错误中间件、没有统一 body 解析入口**；分派顺序就是行为的一部分。

## 3. 横切关注点现状

| 关注点 | 行号 | 现状 | 建议落点 |
| --- | --- | --- | --- |
| JSON 响应 | 820–831 | `send` 展开 `res.getHeaders()`，加 `content-type: application/json; charset=utf-8`、`cache-control: no-store`、`access-control-allow-origin: *`，`res.end(JSON.stringify(data))` | `server/http.mjs` |
| 带自定义头响应 | 833–842 | `sendWithHeaders` 同样展开但**不加 ACAO**；仅 login 1166、logout 1183 使用；204 时 body 为 `null` | `server/http.mjs` |
| 401 | 137–139 | `sendUnauthorized` → `send 401 { error: 'Authentication required' }` | `server/http.mjs` |
| 读 body | 1040–1068 | 先查 `content-length`，超限抛 `PAYLOAD_TOO_LARGE`；默认 1MB；空 body → `{}`；JSON 解析失败抛 `INVALID_JSON`；不处理流式上传 | `server/http.mjs` |
| 取 pathname | 992–999 | `new URL(req.url, 'http://' + host).pathname`；异常回 `/` | `server/http.mjs` |
| 静态服务 | 1001–1038 | 非 GET/HEAD 405；decode 失败 400 `Invalid URL`；`decodeURIComponent` 后限制在 `dist` 内；不存在/越界回退 `index.html`；html `no-cache`，其余 `immutable`；不支持 Range | `server/static.mjs` |
| session 存储 | 109–111 | `sessions` / `pendingUploads` 两个 Map；`SESSION_IDLE_TIMEOUT_MS = 30min`；`STATE_MAX_BYTES = 5MB` 在 112，归 `server/config.mjs` | `server/session.mjs`（常量在 config） |
| session cookie | 130–135 | `xinke_session=<token>; HttpOnly; Path=/; SameSite=Strict; Max-Age=<maxAge>`，默认 1800 | `server/session.mjs` |
| session 解析/续期 | 182–200 | Bearer 或 cookie；命中即更新 `lastActivity`；`res` 且 `!res.headersSent` 时 `setHeader` 续期 cookie；返回 `{ token, ...session }` | `server/session.mjs` |
| 过期清理 | 173–180 | 每轮清理 sessions/uploads | `server/session.mjs` |
| 权限目录 | 233–293 | `permissionSet`（管理员 `'*'`）、`hasAnyPermission`、`requireAnyPermission`（throw `FORBIDDEN`，`查看者` 恒拒绝）、`requireArrayChangePermission` | `server/access.mjs` |
| 公开视图 | 202–231 | `publicUser` 去密码；`publicPayload` 剥离 inventory/funds 等、按权限隐藏、注入 `deletedClientIds`、`receiptReview`、`paymentReview` | `server/access.mjs` |
| payload 归一化 | 361–490 | 强制 payroll/funds 不变；protect* 系列；用户哈希；公司信息密码加密；非管理员改自己 role/status 抛 `FORBIDDEN`；docId 不可变；按 key 的权限检查；成本防篡改 | `server/payload-policy.mjs`（第二刀） |
| 上传校验 | 867–888 | 扩展名白名单、`isAllowedUpload`、`uploadFilePath`（decode + resolve + 限制在 `uploadsDir`）；MIME 表 `contentTypes` 在 844–865，随 `server/http.mjs` 走 | `server/uploads.mjs`（MIME 从 http 导入） |
| 附件授权 | 889–941 | 按资金/发票/审批/供应商/客户退款集合逐个判断，默认 false | `server/uploads.mjs` |
| 上传读取 | 943–990 | 变量见上表 #7 | `server/uploads.mjs` |
| 存储 | 492–508、668–818 | `getPool`、`initDatabase`、`readState`、`writeState`、`cleanCustomerFiles` | 可留后（第二阶段）`server/storage/*` |
| 邮件 | 510–666、1070–1104 | SMTP、收件人、提醒、调度 | 可留后 `server/email/*` |
| 启动/关闭 | 1886–1931 | 定时器、`server.close`、连接池关闭、SIGINT/SIGTERM | 保留入口或 `server/bootstrap.mjs` |

### 3.1 现在被复制了几份

- 附件存在 + pending 归属 + `attachmentPermission` 校验：**4 份**（1614–1617、1679–1681、1706–1709、1732–1735），文案分别是 `附件不存在或无权使用，请重新上传` / `核实附件不存在或无权使用，请重新上传`。
- 20 次重试循环：**5 份**（1559、1606、1652、1699、1726），且收尾方式不同（见风险）。
- `readJsonBody` 调用：**9 处**，上限三档：默认 1MB（auth 与 email）、`STATE_MAX_BYTES` 5MB（state/commands）、`maxUploadBodyBytes` 140MB（上传）。
- `currentSession` 调用：**19 处**（几乎每个业务分支各一次），`serveUpload` 内还有一次。

## 4. 必须冻结的隐式语义

这些是行为契约，不是实现细节；任何分层方案都必须逐条保真。

1. **OPTIONS 最先**（1107）：在 `requestPath` 之前；返回 204、`allow-methods` 含 `GET,POST,PUT,DELETE,OPTIONS`、`allow-headers` 含 `content-type,if-match,authorization`，**不返回 ACAO**，也不经过任何鉴权或 body 解析。
2. **session 先于 method 的两处例外**：`/api/clients/:id/delete`（1530 先，1532 才判 405）；`/uploads/` 读取（`serveUpload` 944 先，949 才判 405）。无 cookie 且 method 错误时返回 **401，不是 405**。
3. **`/api/state` 非 PUT 的 405 在 session 之前**（1790 vs 1798）：无 cookie 的 `POST /api/state` 返回 **405**，不是 401。
4. **SPA 回退**（1794 → 1001–1038）：任何未在链中命中的路径都交给 `serveStatic`；`GET /api/does-not-exist` 往往返回 `index.html` 200；`POST /api/does-not-exist` 返回 405 `Method not allowed`；`/api/auth/me` 用 POST 也走这条路，得到 405 而非 401。
5. **路径参数 decode 时机**：regex 捕获的是百分号编码原文；`decodeURIComponent` 在分支 try 内调用。`URIError` 的映射：clients delete → 400 `删除请求无效`；users reset / company-info → 各自 400 / 400；`uploadFilePath` 与 `serveUpload` 自己 catch 成 400 `Invalid URL`。搬分支时如果把 decode 提前到分派层，`URIError` 会绕过上述映射。
6. **两种 send 的差异**：`send` 总加 `access-control-allow-origin: *` 与 `cache-control: no-store`；`sendWithHeaders` 不加 ACAO，且业务头覆盖默认头；`currentSession` 的续期 cookie 之所以能生效，依赖 `send` 展开 `res.getHeaders()`。统一成一个 send 会改变 login/logout 的响应头或丢失续期。
7. **body 上限与错误映射**：`readJsonBody` 抛 `PAYLOAD_TOO_LARGE` / `INVALID_JSON`，各分支外层 catch 映射不同（`Invalid JSON`、`Invalid login payload`、`Invalid password payload`、`Request too large`、`删除请求过大`、`File upload failed`）；还有 `.then` 链式未 await 的写法（login 1116、me 1186、uploads DELETE 1374、state GET 1747、state module 1768），搬进 async handler 后如果直接 `await readJsonBody`，异常会从外层 `.catch` 变成内层 catch，映射就变了。
8. **鉴权与 body 的先后因分支而异**：email/test 先限流再 body 再权限；users reset 先 body 再 state 再权限；clients delete 先 method 再 body 再 state；uploads POST 先 session 再 body。统一「先鉴权再解析」会改变非法 JSON 且无权限时的状态码。
9. **catch 的映射顺序不同**：
   - `payroll`（1568）：先 `error.status || 400`，`FORBIDDEN` 只替换文案，实际 **400**；而多数分支 `FORBIDDEN` → **403**。
   - `funds/commands`（1691）：直接 `error.status || 400`，不特判 `FORBIDDEN`。
   - `customer-receipts`（1718）与 `cost-payments`（1744）：先判 `FORBIDDEN` → 403，否则 `error.status || 400`。
   - `state PUT`（1876 起）：`ER_*` → 503；`FORBIDDEN` → 403；invalidUser 列表 → 400；其余 `Invalid JSON`。
   - `uploads POST`：内层 catch 400 `File upload failed`，外层 catch 才映射 413 / 400。
10. **重试循环的收尾不同**：funds commands 在循环内 `return`（1686）；receipts / costs 也 `return`（1714 / 1740）；payroll 与 inventory 用 `saved` + `break`（1563 / 1622–1626）。副作用也不一致：funds 把 `correction.execute` 的 `eventId` 作为 `writeState` 第三参（1683）；receipts / costs 的 `version` 是 `state.version + (replay ? 0 : 1)`；附件 `pendingUploads.delete` 的集合各不相同。抽一个「通用重试器」几乎一定改变其中至少一处。

## 5. 方案 A：router 表（`method + path 模式 → handler`）

### 5.1 目标文件结构

```
server.mjs                     入口：config、bootstrap、createServer(dispatch)
server/router.mjs              匹配器（自写，无新依赖）：exact / prefix / regex / fallback
server/routes.mjs              路由表：{ method, pattern, guards, handler, errors }
server/http.mjs                send / sendWithHeaders / sendUnauthorized / readJsonBody / requestPath
server/session.mjs             sessions / pendingUploads / sessionCookie / currentSession
server/access.mjs              permissionSet / publicUser / publicPayload / require*
server/static.mjs              serveStatic
server/uploads.mjs             uploadFilePath / attachmentPermission / serveUpload
server/handlers/*.mjs          每个 handler 一个文件，内部只做编排
server/config.mjs              env 常量（36–49、51–108、112）与 loadDotEnv
```

`server.mjs` 最终 ≈ 100–150 行（bootstrap + router 调用 + fallback），`router + routes` ≈ 200–300 行。

### 5.2 匹配器与参数传递

- 匹配输入是 **pathname**（`requestPath` 的结果），不是完整 URL；query 不参与匹配。
- 路由项：`{ method?: 'GET' | 'POST' | ..., kind: 'exact' | 'prefix' | 'regex' | 'fallback', pattern, guards: ['session', 'method', 'body', 'permission'], handler }`。
- **method 不能作为匹配器的统一前置**，因为存在「session 先于 method」与「`/api/state` 405 先于 session」。做法：匹配器按 **pathname** 先匹配，命中后由该路由声明的 `guards` 顺序执行；未命中且有 `fallback` 才进 `serveStatic`。
- 路径参数：regex 捕获组保存为 **原始（百分号编码）字符串** 放入 `ctx.params`；handler 在自己原来的 try 位置调用 `ctx.decodeParam(name)`（内部 `decodeURIComponent`），保持 `URIError` 落到同一个 catch。若在匹配器里提前 decode，必须把 `URIError` 包装成路由声明的映射，否则行为会变。
- query：`ctx.searchParams = new URL(req.url, 'http://' + host).searchParams`，只在 handler 内使用（`/api/funds/ledger` 的 `Object.fromEntries`、`/api/daily-expense-payment` 的 `get('id')` 保持原样）。
- body：**不作为全局中间件**。由路由声明 `bodyLimit`（`1_000_000` / `maxUploadBodyBytes` / `STATE_MAX_BYTES`），handler 在原来的位置调用 `readJsonBody`；`.then` 链式分支要显式保留「外层 catch vs 内层 catch」的边界。

### 5.3 横切只实现一次

- OPTIONS：`dispatch` 开头一次（在 `requestPath` 之前），保持无 ACAO。
- 401 / 403 / 405：`sendUnauthorized`、`sendForbidden`、`sendMethodNotAllowed` 各一次。
- 错误映射：`sendFailure(res, route.errors, error)`；`route.errors` 是纯数据（`{ FORBIDDEN: [403, '...'], PAYLOAD_TOO_LARGE: [413, '...'], DEFAULT: [400, '...'] }`），机制统一、数据按路由声明；`payroll` 的「FORBIDDEN 400 + 换文案」用 `{ FORBIDDEN: [400, '没有工资操作权限'] }` 表达，不另写分支。
- session：`requireSession(req, res)` 一次；续期 cookie 逻辑留在 `currentSession`。
- body：`readBody(req, limit)` 一次；错误类型不变。
- SPA 回退：`dispatch` 末尾一次 `serveStatic`。
- 上传：`serveUpload` 与 `attachmentPermission` 各一份；4 处附件校验改为 `assertPendingAttachment(payload, userId, attachment)` 一份（文案作为参数）。

### 5.4 迁移顺序（若走 A）

| 编号 | 内容 | `server.mjs` 剩余数量级 |
| --- | --- | --- |
| A0 | 冻结基线：用 fixture 录一组 `{ status, 头, body }` 快照；抽 `config/http/session/static`（同 B0） | 1750 |
| A1 | 抽 `access`（202–293）与 `publicPayload` | 1600 |
| A2 | 抽 `uploads`（867–990，MIME 表在 http）与上传三条路由 | 1430 |
| A3 | auth 五条路由 + state 读 + state 写（含 payload policy） | 1050 |
| A4 | 迁移其余业务分支（clients/payroll/inventory/funds/receipts/costs/email/company-info） | 700 |
| A5 | 写 `router.mjs` + `routes.mjs`，用路由表替换 `if/else`；保留守卫顺序声明与 fallback | 150–250 |
| A6 | 收尾：删旧分支、补契约测试、路由表排序测试 | 100–150 |

### 5.5 风险

1. **method 顺序**：匹配器一旦先按 method 过滤，两处「session 先于 method」与 `/api/state` 的 405 会翻转状态码。
2. **SPA 回退**：未命中即 `serveStatic` 的行为必须保留；若 router 对未知 `/api/*` 直接 404，前端与测试会变。
3. **参数 decode 时机**：提前 decode 改变 `URIError` 的 catch 归属与文案。
4. **重叠路由排序**：`/api/state` 与 `/api/state/:module`、`/api/uploads/...` 与 `/uploads/...`、`/uploads/` 前缀，必须显式优先级。
5. **`.then` 与 `await` 的异常边界**：A5 重写分派时最容易把外层 catch 合成内层 catch。
6. **收益滞后**：A0–A4 期间 `server.mjs` 仍是 if/else，router 表要到 A5 才产生价值；这期间每步都要维护两套结构。

## 6. 方案 B：保留 `if/else`，分支体外提

### 6.1 目标文件结构

```
server.mjs                     入口 + 24 段分派条件（只留条件与 handler 调用）
server/config.mjs              36–49 + 51–108 + 112（109–111 归 session）
server/http.mjs                send / sendWithHeaders / sendUnauthorized / readJsonBody / requestPath / contentTypes
server/session.mjs             109–111 + 130–135 + 173–200
server/static.mjs              1001–1038
server/access.mjs              202–293
server/uploads.mjs             867–990（含 serveUpload；MIME 表 `contentTypes` 在 http）
server/payload-policy.mjs      295–359 + 361–490 + 113–171（第二刀）
server/handlers/auth.mjs       logout / me（第一刀）；login / password / reset（后续）
server/handlers/state.mjs      GET /api/state（第一刀）；PUT 与 module PUT（后续）
server/handlers/uploads.mjs    1313–1420（第一刀）
server/handlers/{clients,payroll,inventory,funds,receipts,costs,email,company-info}.mjs
```

`server.mjs` 逐阶段剩余：

| 阶段 | 搬走 | 剩余 |
| --- | --- | --- |
| 第一刀 B0+B1+B2 | ~590 行 | **约 1350–1450 行** |
| 全部路由 + payload policy 外提（B3–B7） | 再 ~700 行 | **约 600–700 行** |
| 再外提 storage/email/scheduler（B8） | 再 ~300 行 | **约 250–350 行** |

### 6.2 handler 接口约定

```js
// server/handlers/uploads.mjs
export async function handleUploadRead(req, res, ctx) { ... }
export async function handleUploadCreate(req, res, ctx) { ... }
export async function handleUploadDelete(req, res, ctx) { ... }
```

- `ctx` 只放 `{ pathname, searchParams, bodyLimit }`；session、state、permission 由 handler 按**原来的顺序**调用 `requireSession` / `readState` / `requireAnyPermission`，不改成编排框架。
- handler 内保留原分支的 try/catch 边界与 `return send(...)` 语义；`server.mjs` 的 `if` 条件只负责「这个方法/路径该由谁接」，不做鉴权。
- 对 `.then` 链式分支，handler 写成 `readJsonBody(req).then(async body => {...}).catch(...)` 或改成等价的 `async` + 显式内外层 try/catch，逐分支对照，禁止统一改写。
- `pendingUploads` 在 handler 与 `serveUpload` 之间共享：由 `server/session.mjs` 导出同一个 Map，不用 DI 容器。

### 6.3 横切只实现一次

| 关注点 | 落点 | 只实现一次的方式 |
| --- | --- | --- |
| OPTIONS / CORS | `server.mjs` dispatch 开头 | 一处 `handleOptions(req, res)`；`send` 的 ACAO 与 `sendWithHeaders` 的无 ACAO 保留 |
| session 解析与续期 | `server/session.mjs` | `currentSession` 唯一实现；handler 只调用 |
| 401 | `server/http.mjs` | `sendUnauthorized` |
| 权限 | `server/access.mjs` | `permissionSet` / `requireAnyPermission` / `requireArrayChangePermission` 唯一实现 |
| 错误映射 | `server/http.mjs` 的 `sendFailure(res, table, error)` | 机制一次，映射表作为 handler 内常量；保留 payroll 与 receipts/costs 的差异 |
| body 上限与解析 | `server/http.mjs` | `readJsonBody` 唯一实现；三档上限由 handler 传入 |
| 路径参数 decode | `server/http.mjs` | `decodeParam(value)`（只 `decodeURIComponent`，不 catch），handler 在原 try 内调用 |
| 静态回退 | `server/static.mjs` | `serveStatic` 唯一实现；`server.mjs` 末尾一处 |
| 上传路径与授权 | `server/uploads.mjs` | `uploadFilePath` / `attachmentPermission` / `assertPendingAttachment` 唯一实现 |
| 重试 | `server/handlers/*` 内保留 | 先不抽公共重试器；等 5 处都搬完且测试覆盖后，再评估是否抽 `withStateRetry`（需支持 `break` 与 `return` 两种收尾） |

### 6.4 迁移顺序（B 编号）

| 编号 | 内容 | 目标文件 | 行号 |
| --- | --- | --- | --- |
| B0 | 环境常量与 dotenv | `server/config.mjs` | 36–49、51–108、112 |
| B0 | 响应/body/路径/内容类型 | `server/http.mjs` | 820–842、137–139、1040–1068、992–999、844–865 |
| B0 | session 存储、cookie、解析、清理 | `server/session.mjs` | 109–111、130–135、173–200 |
| B0 | 静态服务 | `server/static.mjs` | 1001–1038 |
| B1 | 访问控制与公开视图 | `server/access.mjs` | 202–293 |
| B1 | logout / me | `server/handlers/auth.mjs` | 1180–1204 |
| B1 | GET `/api/state` | `server/handlers/state.mjs` | 1747–1767 |
| B2 | 上传路径、授权、读取 | `server/uploads.mjs` | 867–990（MIME 表在 http） |
| B2 | `/uploads/` 读取 + POST + DELETE | `server/handlers/uploads.mjs` | 1313–1420 |
| B3 | payload policy + 密码/加密工具 | `server/payload-policy.mjs` | 295–359、361–490、113–171 |
| B3 | state 写：module PUT、405、PUT | `server/handlers/state.mjs` | 1768–1793、1798–1883 |
| B4 | login / password / reset-password | `server/handlers/auth.mjs` | 1116–1256、1257–1312 |
| B5 | email status/test + company-info password | `server/handlers/email.mjs`、`server/handlers/company-info.mjs` | 1421–1527 |
| B6 | clients delete、payroll、invoice-suppliers | `server/handlers/clients.mjs`、`payroll.mjs`、`invoices.mjs` | 1528–1586 |
| B7 | inventory 组、funds 组、receipts、costs | `server/handlers/inventory.mjs`、`funds.mjs`、`receipts.mjs`、`costs.mjs` | 1587–1746 |
| B8 | storage / email / scheduler / bootstrap 收尾 | `server/storage.mjs`、`server/email.mjs`、`server/bootstrap.mjs` | 492–818、510–666、1070–1104、1886–1931 |

### 6.5 风险

1. **分支之间的隐式顺序与回退**（同 A 风险 1、2）：B 虽然不动条件顺序，但把 `session` 写进 handler 后，`server.mjs` 的条件里不再有 `currentSession`，一旦有人为了「统一鉴权」把 session 提到条件外层，两处例外就翻转。
2. **`await` / `.then` 与异常边界**：login、me、uploads DELETE、state GET、state module PUT 的 `.then` 若改成 `await`，异常会从外层 `.catch` 落到内层 catch，错误文案与状态码变化。
3. **重试与副作用**：见 4.10；5 处循环收尾不同，抽公共重试器是高风险动作。
4. **上传流**：`serveUpload` 是唯一「读文件后按 HEAD 直接 end」的分支；`POST /api/uploads` 是唯一 140MB body；两者共用 `uploadFilePath`，搬动时不要把 `readJsonBody` 的 1MB 默认套到上传上。
5. **`res.end` 重复封装**：`send` 不检查 `headersSent`；若 handler 在 `send` 之后抛错并被外层 catch 再次 `send`，会抛 `ERR_HTTP_HEADERS_SENT`。现状 `serveUpload` 用 `void ...catch` 规避，搬 handler 时要保留同样的保护。
6. **隐式 `return`**：`server.mjs` 的 24 段每段末尾都有 `return`（或 `serveStatic` 后自然结束）；handler 化后若忘记在分支末尾 `return`，后续 if 会继续执行，可能二次响应。

## 7. 推荐与理由

**推荐 B。**

一句话理由：这批路由的行为契约由「顺序 + 回退 + 逐分支错误映射」定义，而不是由一张 `method + pattern` 表定义；B 不动分派语义、每次只搬一个分支并可用现有 24 个 HTTP spec 回归，A 则要求先把这些例外全部编码进 router（method 守卫、decode 时机、fallback、路由优先级），风险前置且前几步没有收益。

补充理由：

- 工作区并发出现的 `#09 server.mjs 第一刀：路由装配与 handler 外提` 票名与 B 的方向一致，说明「保留装配、外提 handler」已是既定路线。
- 无 CI 时回归只能靠测试与手测；B 的每一步都可独立回滚，A5 的 router 替换是一次性大爆炸。
- `server/` 的 40 个模块已经是纯函数，B 可以按「HTTP 关注点 → 低耦合路由 → 高耦合命令路由」逐层搬，不需要先设计参数传递协议。
- B 完成后，各个 handler 已经具备清晰入参/出参，再演进成 A 的 router 表只是「加一层表 + 删 if 条件」，不是重写。
- 如果评审最终改推 A，按 A0–A6 编号执行；A 的第一刀仍建议先做 A0（同 B0）的 HTTP/session/static 外提，再直接写 router，不要先搬业务分支。

## 8. 第一刀清单（推荐 B 的最小安全子集）

第一刀 = **B0 + B1 + B2**，只做纯 HTTP 关注点与低耦合路由；不含 `normalizeIncomingPayload`（B3）与任何命令写入路由（B6/B7）。

### 8.1 B0：基础设施（先做，不改任何行为）

| 目标文件 | 搬入行号 | 内容 |
| --- | --- | --- |
| `server/config.mjs` | 36–49、51–108、112 | `loadDotEnv`、端口/路径/上限（含 `STATE_MAX_BYTES`）、`smtpConfig` 等 env 常量；`sessions` / `pendingUploads` 两个 Map 与 `SESSION_IDLE_TIMEOUT_MS` 归 `server/session.mjs`（109–111） |
| `server/http.mjs` | 820–842、137–139、1040–1068、992–999、844–865 | `send`、`sendWithHeaders`、`sendUnauthorized`、`readJsonBody`、`requestPath`、`contentTypes` |
| `server/session.mjs` | 109–111、130–135、173–200 | 两个 Map、超时常量、`sessionCookie`、`cleanExpiredSecurityState`、`currentSession` |
| `server/static.mjs` | 1001–1038 | `serveStatic` |

依赖方向：`server.mjs → config/http/session/static`；`http` 不 import `session`；`session` 只 import `config` 的常量与 crypto。

### 8.2 B1：访问控制 + 两条只读路由

| 目标文件 | 搬入行号 | 内容 |
| --- | --- | --- |
| `server/access.mjs` | 202–293 | `publicUser`、`publicPayload`、`permissionSet`、`hasAnyPermission`、`requireAnyPermission`、`requireArrayChangePermission`、`sameValue` |
| `server/handlers/auth.mjs` | 1180–1204 | `POST /api/auth/logout`、`GET /api/auth/me` |
| `server/handlers/state.mjs` | 1747–1767 | `GET /api/state` |

`server.mjs` 对应位置改为：

```js
if (pathname === '/api/auth/logout' && req.method === 'POST') { await handleLogout(req, res); return; }
if (pathname === '/api/auth/me' && req.method === 'GET') { await handleMe(req, res); return; }
```

注意：`logout` 的 `sendWithHeaders`、`me` 的 `sessions.delete` 必须原样；`me` 内层 catch 503 `Database unavailable` 保留在 handler 内。

### 8.3 B2：上传族

| 目标文件 | 搬入行号 | 内容 |
| --- | --- | --- |
| `server/uploads.mjs` | 867–941、943–990 | 扩展名白名单、`isAllowedUpload`、`uploadFilePath`、`attachmentPermission`、`serveUpload`；`contentTypes` 在 B0 已进 `server/http.mjs` |
| `server/handlers/uploads.mjs` | 1313–1420 | `/uploads/` 读取转调 `serveUpload`、`POST /api/uploads`、`DELETE /api/uploads/*` |

`pendingUploads` 从 `server/session.mjs` 导入同一个 Map；`serveUpload` 与 DELETE 的 `attachmentPermission` 保持同一实现；4 处附件校验此时先不动（在 B6/B7 的 handler 里再统一），避免第一刀改动命令路由。

### 8.4 改动后如何验证行为不变

#### 8.4.1 基线快照（改动前录一次）

用 `tests/inventory-fixture.mjs`（隔离 SQLite、临时 `UPLOADS_PATH`、随机空闲端口附近固定端口）启动一个实例，按下面矩阵逐项记录 `{ status, 关注的响应头, body }`，存成 JSON；改完再跑一遍，diff 时只忽略 `set-cookie` 里的 token。**这是最可靠的行为对照**，因为 fixture 已经封装了建库、登录与上传。

矩阵至少覆盖：

| # | 请求 | 期望（现状） |
| --- | --- | --- |
| 1 | `OPTIONS /api/state` | 204；`allow-methods`/`allow-headers` 存在；**无** `access-control-allow-origin` |
| 2 | `GET /api/auth/me` 无 cookie | 401 `Authentication required`；有 ACAO `*` |
| 3 | `POST /api/auth/me` 无 cookie | 405 `Method not allowed`（落静态层，**不是 401**） |
| 4 | `POST /api/state` 无 cookie | 405 `Method not allowed`（**不是 401**） |
| 5 | `POST /api/clients/x/delete` 无 cookie | 401（session 先于 method） |
| 6 | `GET /api/does-not-exist` | 200，`content-type: text/html`（SPA 回退） |
| 7 | `POST /api/does-not-exist` | 405 JSON |
| 8 | `POST /api/auth/login` 正确口令 | 200 `{ user }` + `set-cookie: xinke_session=...`；**无 ACAO** |
| 9 | `POST /api/auth/logout` 带 cookie | 204，body `null`；`set-cookie` 清空；无 ACAO |
| 10 | `GET /api/state` 带 cookie | 200，`version` + `payload`；payload 已剥离 `inventory` |
| 11 | `POST /api/uploads`（`voucher.txt`，`data:text/plain;base64,dGVzdA==`） | 201，`attachment.url` 指向 `/uploads/<id>` |
| 12 | `GET /uploads/<id>` 无 cookie | 401 |
| 13 | `GET /uploads/<id>` 带 cookie | 200；`content-disposition: inline`；`cache-control: private,max-age=3600` |
| 14 | `DELETE /api/uploads/..%2Fstate.sqlite` 带 cookie | 400 `Invalid file path`，数据库文件保留 |
| 15 | `DELETE /api/uploads/<id>` 带 cookie | 204；再删一次 → 403（pending 已删、无权限） |
| 16 | `PUT /api/state` body 非法 JSON + cookie | 400 `Invalid JSON` |
| 17 | `PUT /api/state` body `{}` + cookie | 400 `Invalid state payload` |
| 18 | `PUT /api/state` 错误 `if-match` + cookie | 409 `State conflict` |
| 19 | `PUT /api/state/:module` 非白名单 + cookie | 404 `Unsupported module` |
| 20 | `PUT /api/state/records` `items` 非数组 + cookie | 400 `Invalid module payload` |
| 21 | 上传超过 5MB 的 `PUT /api/state` | 413 `Request too large` |
| 22 | `GET /api/inventory` 带 cookie（普通用户） | 200；权限不足时 403 `FORBIDDEN` 文案 |

#### 8.4.2 定向回归

不使用 `npx`，直接跑本地二进制；spec 使用固定端口，建议逐个执行避免端口冲突：

```powershell
node node_modules/vitest/vitest.mjs run tests/unit/viewerAuthorizationApi.spec.ts --pool=threads
node node_modules/vitest/vitest.mjs run tests/unit/customerDeletionApi.spec.ts --pool=threads
node node_modules/vitest/vitest.mjs run tests/unit/inventoryApi.spec.ts --pool=threads
node node_modules/vitest/vitest.mjs run tests/unit/fundsAccountsApi.spec.ts --pool=threads
```

- B0 之后先跑 `viewerAuthorizationApi`、`customerDeletionApi`（覆盖登录、401、上传、state 写）与 `inventoryApi`（覆盖状态读取）。
- B1 之后加跑 `financeApprovalApi`、`payrollApi`。
- B2 之后重点跑 `customerDeletionApi`（上传/读取/删除/伪造路径）与一次手工 22 项矩阵。

#### 8.4.3 静态检查

```powershell
node --check server.mjs
node --check server/http.mjs
node --check server/session.mjs
node --check server/static.mjs

# 若 1.1 的门禁已落地
node scripts/check-size.mjs
node scripts/check-boundaries.mjs
```

 已记录用 `node --check server.mjs` 作为基础语法检查。`check-size` 要求把 `EXEMPT` 里 `server.mjs` 的基线改成第一刀后的实际行数；`check-boundaries` 要求 `server/` 不 import `src/`。

### 8.5 第一刀完成后的剩余

第一刀搬走约 **590 行**（外加新文件约 600 行），`server.mjs` 约 **1350–1450 行**；分派条件还剩 ~700 行、payload policy ~130 行、存储/邮件/调度 ~500 行、启动/关闭 ~45 行。此后按 B3 → B8 推进，最终 `server.mjs` 预期 **250–350 行**。

## 9. 风险清单

### 9.1 最大风险三条（必须在每个 PR 里核对）

1. **顺序 / 回退语义**：session 先于 method（clients delete、`/uploads/`）、`/api/state` 405 先于 session、未知路径回退 `serveStatic`（`GET /api/*` → 200 HTML，非 GET → 405 JSON）。把守卫提成分派层的前置条件会翻转状态码。
2. **错误映射差异**：payroll 的 `FORBIDDEN` 实际 400 且只换文案；funds commands 不特判 `FORBIDDEN`；receipts/costs 先 `FORBIDDEN` → 403；state 写有 `ER_*` → 503 与 invalidUser 列表；uploads 有内外两层 catch。统一错误中间件必然改变契约。
3. **重试 / 副作用**：5 处 20 次循环，`return` 与 `saved + break` 两种收尾；`writeState` 第三参、`version` 计算、`pendingUploads.delete` 集合各不相同；抽公共重试器会丢副作用或改变重放响应。

### 9.2 次级风险

- `send` 不检查 `headersSent`，handler 抛错后二次 `send` 会 `ERR_HTTP_HEADERS_SENT`；`serveUpload` 的 `void ...catch` 是对此的现有防护。
- `sendWithHeaders` 与 `send` 的 ACAO 差异；`currentSession` 续期依赖 `send` 展开 `res.getHeaders()`。
- body 上限三档；`.then` 改 `await` 会移动异常 catch 边界。
- 路径参数 decode 时机；`URIError` 映射逐分支不同。
- `readJsonBody` 对 `content-length` 缺失/分块请求的行为（按声明的 `content-length` 预检，未声明的流式 body 依赖实际读取）；上传接口因此不使用流式。
- `serveStatic` 的 SPA 回退没有区分 `/api/*`，这是现状，不要「顺手修复」成 404。
- 门禁基线：若 1.1 的 `check-size` 落地，`server.mjs` 的 `EXEMPT` 行数必须在同一个 PR 内随搬走代码下调；任何「先加后删」的分步提交都会先触发超基线 error。
- `server/handlers/*.mjs` 若互相 import 形成环，`check-boundaries` 不会报（它只查跨目录方向），但运行时会循环依赖；建议 handler 只 import `http/session/access/uploads` 与领域模块，不互相 import。

## 10. 未确认 / 待实现阶段核实

- **MySQL 路径**：本次只读，未启动 MySQL 实例；`readState` / `writeState` 的 MySQL 分支与 SQLite 分支的等价性只能依据代码与既有单测，实现阶段需在隔离 MySQL 上补跑。
- **生产部署递归**：部署脚本按目录复制 `server/`，新增 `server/handlers/` 子目录预期会被带上，但未实际部署验证；若脚本只拷顶层文件，需要显式加路径。
- **24 个 HTTP spec 的覆盖率**：它们覆盖业务与错误码，但未必覆盖 OPTIONS、静态回退、`/uploads/` HEAD、`sendWithHeaders` 的 ACAO 差异；第一刀应补一个专门的 `serverHttpContract` spec。
- **重复响应路径**：`send` 后继续执行/二次 `send` 是否在某些 catch 中真实可达，静态阅读未能构造；需要动态注入错误验证。
- **`docs/domain-model-analysis.md` 的旧行号引用**：属于文档漂移，不在本次范围；迁移后可能还需一次文档行号校正。
- **`cleanCustomerFiles` 的失败语义**：clients delete 分支在 `writeState` 后 `await cleanCustomerFiles()`，其内部 catch 是否吞错、是否影响 200，需在 B6 搬运前逐行确认（本次未完整展开该函数）。

## 附录 A：命令速查

```powershell
# 语法检查
node --check server.mjs

# 直接跑本地 vitest（不要用 npx）
node node_modules/vitest/vitest.mjs run tests/unit/customerDeletionApi.spec.ts --pool=threads

# 单独起一个隔离 SQLite 实例（示例，测试用临时目录，勿指向真实数据）
$env:API_PORT='18899'
$env:STORAGE_MODE='sqlite'
$env:LOCAL_SQLITE_FALLBACK='false'
$env:DATABASE_URL=''
$env:MYSQL_URL=''
$env:SQLITE_PATH="$env:TEMP\xinke-smoke\state.sqlite"
$env:UPLOADS_PATH="$env:TEMP\xinke-smoke\uploads"
node server.mjs
```

手工请求建议用 `curl.exe -i`（Windows 自带）记录状态行与响应头；或写一个临时 `.mjs` 脚本 `import { inventoryFixture } from 'file:///D:/Procjet/xinke_oa/tests/inventory-fixture.mjs'`，由 fixture 负责建库与登录。

## 附录 B：迁移前检查表

- [ ] 该分支的 `session` / `method` / `body` / `permission` 顺序与原文一致（对照 4.2、4.8）。
- [ ] `.then` 链式异常仍落在原 catch；`PAYLOAD_TOO_LARGE` / `INVALID_JSON` 映射一致（对照 4.7）。
- [ ] `send` 与 `sendWithHeaders` 的 ACAO、`cache-control`、续期 cookie 一致（对照 4.6）。
- [ ] `writeState` 的第三参、`version` 计算、`pendingUploads.delete` 与重放分支一致（对照 4.10）。
- [ ] 循环收尾仍是原来的 `break` 或 `return`。
- [ ] 路径参数仍在原 try 内 decode。
- [ ] 分支末尾有 `return`，不会落到后续 if。
- [ ] `node --check` 通过；对应 HTTP spec 与 22 项手工矩阵通过。
