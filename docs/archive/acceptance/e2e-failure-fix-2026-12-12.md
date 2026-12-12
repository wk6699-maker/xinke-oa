# 2026-12-12 E2E 四条失败修复与回归收口

## 背景

2026-12-12 在 232 的 `/tmp/xoa-1212`（工作树，无 .git；8790 API + 5173 vite 常驻实例，跑时加
`TEST_EXTERNAL_SERVER=true`）跑全量 Playwright，基线 **124 passed / 4 failed / 13 skipped / 16 did not run**。
本次修掉 4 条真失败，并顺带修正 2 条被实现变更落下的用例。

## 修了什么

### 1. `customer-payment-editor.spec.ts:47` —— 带附件保存未确认回款后弹窗不关（真缺陷）

`src/services/paymentChanges.ts` 的 `matchesPayment` 原来对 `Object.entries(expected)` 的**所有键**做
`JSON.stringify` 全等。`expected` 由 `src/hooks/useRecordDomain.ts:842` 拼成
`{ ...editingPayment, ...formPayment, id, clientId, docId, note, amount, attachments }`，带着服务端字段。
探针实测差异只有一处：

- `operatorUpdatedAt`：localStorage 恢复值 `2026-12-12T03:59:19.687Z`，服务端返回 `2026-12-12T03:59:27.369Z`。
  服务端每次落库都重写这个时间戳，**永远不可能相等**。

于是 `src/hooks/useServerSync.ts:409` 的 `if (!matchesPayment(...)) throw new Error('回款数据已变化，请核实后重试')`
必然抛错 → catch 分支不执行 `closePaymentModal()` → 弹窗不关，正是失败截图里那条红条 + 绿 toast。

**修法**：只比业务字段。

```ts
const comparedFields = ['id', 'clientId', 'docId', 'paymentDate', 'expectedPaymentDate', 'method', 'note'] as const;
```

文本字段按 `?? ''` 归一后比；金额用 `Number()` 比（表单给字符串、服务端存数字）；附件 `?? []` 归一后比
（缺席与空数组等价）。

**测试**：`tests/unit/confirmedPayment.spec.ts` 新增两条（服务端补 `recordNumber/operatorId/operatorName/operatorUpdatedAt`
仍应确认成功；缺席附件与空附件等价），修前 2 failed / 5 passed，修后 **7 passed**；连同既有的
`tests/unit/paymentChanges.spec.ts` 4 条，合计 11 passed。

### 2. `funds-accounts.spec.ts:540` —— 390×844 下发票台账「筛选统计时间」面板不可见（真缺陷）

探针实测（1280 打开后切 390）：

- 浮层 `rect {x:0, y:852, w:390, h:206}`，视口高 844 → **整块落在首屏下方**，`toBeInViewport()` ratio 0。
- 样式 `position: absolute; left: 0; top: 852px; transform: none`，父级 `.dashboard-filter-wrap` 是
  `position: static`，`scrollY: 0`，`docScrollW: 390`（无横向溢出）。

根因：`src/components/RecordFilter.tsx` 有两条渲染路径 —— 传 `centered` 时 `createPortal` 到 body 并按
trigger 位置 clamp 到视口内；不传 `centered` 时走 `.dashboard-filter-dropdown` 内联分支，窄屏 CSS 把父级
设成 `position: static` 后，绝对定位退化成文档流，落到 y=852。

`src/components/InvoiceLedger.tsx:264` 是唯一没传 `centered` 的 `RecordFilter`
（`BorrowingLedger.tsx:126`、`DailyExpensesPage.tsx:95`、`FundsHistory.tsx:255`、`FundsLedger.tsx:117`、
`FundsTransferHistory.tsx:99` 都传了）。**补上 `centered`**，与其余 5 处一致。

### 3. `inventory-zoom-buttons.spec.ts:22` —— 800×800 下「采购入库」主按钮跑出视口（真缺陷）

实测各宽度（`.supplier-accounting-header` 内的就地工具栏）：

| 视口宽 | `flex-wrap` | 按钮 `right` | 溢出 |
| --- | --- | --- | --- |
| 1280 | nowrap | 1132 | 否 |
| 1024 | nowrap | 975 | 否 |
| 900 | nowrap | 871 | 否（但已贴边） |
| **800** | **nowrap** | **865** | **是** |

根因是 `src/components/InventoryPanel.css:130` 的 `.supplier-accounting-header .inventory-toolbar { flex-wrap: nowrap; }`
只有 `@media (max-width: 760px)` 一个断点，761–899 是空档。

**修法**：保留 `nowrap` 默认值，新增 `@media (max-width: 960px) { … flex-wrap: wrap; }`。
**注意不能无条件 `wrap`**：第一次改成全局 `wrap` 后，`inventory-movements-layout.spec.ts:52` 立刻回归 ——
该用例断言「库存流水」标题与「筛选」按钮同一行（`filterBox.x > titleBox.x + titleBox.width` 且中心 y 差 < 5），
1280 宽下换行就把它顶到标题下方。限定 960 断点后两条同时通过。

### 4. `invoice-allocation.spec.ts:519` —— 按钮被产品语义隐藏（用例落后）

`CustomerPaymentTab.tsx:171` 的 `invoiceDetailsDisabled` 按
`!sources.some(source => source.inventoryInvoiceRequired ?? source.invoiceRequirement?.status === 'required')`
决定是否渲染「查看回款关联发票」。fixture 的 `records`（`tests/inventory-fixture.mjs:28`）只有
`{ id:'fee', docId:'fee', clientId:'client', fee:1000, ... }`，**没有 `invoiceRequirement`**，按钮因此不渲染。

**这是产品意图，不放开**；改用例：在该用例里先通过 `/api/state/records` 把 `fee` 的
`invoiceRequirement` 置为 `{ status: 'required' }`，再进页面点按钮。

### 5. 顺带修的两条（实现变更后用例没跟上，不是本次改动引起）

- `funds-accounts.spec.ts:1095`：按钮文案在提交 `9001af8` 已从「添加借还人」改成「借还人」
  （`BorrowingLedger.tsx:198`），弹窗标题仍是「添加借还人」；用例把两者混用了。
- 同一用例的凭证选择器 `.borrowing-attachments a` 已随 `BorrowingPage.tsx:290` 换成公共的
  `.record-attachments a`。

### 6. `page.reload()` 之后不等应用挂载就断言（测试时序缺陷，非业务）

修完上面 5 条后，全量长跑仍固定剩两条失败，且**每轮都是同样两条**：

- `invoice-allocation.spec.ts:232`（`voided invoice deletion persists and invoice history actions use icons`）：
  `:265` `expect(page.getByRole('tab', { name: '采购收票记录', exact: true })).toBeVisible()` → `element(s) not found`，5s 超时。
- `supplierSettlementTabs.spec.ts:140`（`库存管理合并入口、数量跳转设备和刷新定位`）：
  `:239` `deviceRow.getByRole('cell').nth(5)` 期望 `-`，元素不在。

两条的共同点：**失败点紧跟在 `page.reload()` 之后的第一句断言**。

**取证**：解 `invoice-allocation` 那条的 trace，最后一帧 `frame-snapshot` 的 DOM 是

```
["HTML", {lang: "zh-CN"}, ["HEAD", ... ["TITLE", {}, "昕科网络-OA办公系统"]], ["BODY", {}, ["DIV", {"id": "root"}]]]
```

—— **`#root` 是空的，React 根本没挂载**。同一份 trace 的 `1-trace.network` 共 756 条请求，`failure` 字段为 0；
最后一次 reload 之后，`/src/services/dashboardOperating.ts`、`/src/services/fundEntity.ts`、
`/src/services/payrollPayments.ts`、`/src/components/RecordFilter.css`、`/src/services/inventoryActualRecovery.ts`、
`/src/components/SupplierPaymentFunds.css`、`/src/services/purchaseSettlement.ts`、
`/src/services/fundsHistoryPresentation.ts` 等模块仍在陆续返回（时间戳 866302–866435）。

**根因**：`page.reload()` 等的是 `load` 事件，而 Vite dev server 下应用是「HTML 骨架 + 几十个 ESM 模块」
两段式到达的。`load` 只代表骨架到了，模块图还没走完，`#root` 此时为空。断言在 5s（`expect.timeout`）内
等不到目标元素就超时。全量长跑时 232 要同时扛 2 核上的 vite + API + Chromium，模块到达更慢，
所以只在全量出现、单跑和两文件并发跑都通过（`supplierSettlementTabs` + `invoice-allocation` 两文件
`--workers=2` 一起跑 24 passed；单跑 `invoice-allocation:232` 1 passed 20.3s）。

**已排除的假设**：

- 并发/端口冲突 —— 全量日志明写 `Running 157 tests using 1 worker`，且两文件并发跑全过。
- 资源耗尽 —— `/dev/shm` 3.7G 未用、`df -i /tmp` 仅 5%、`dmesg`/`journalctl` 无 OOM。
- fd 上限 —— `ulimit -Sn` 是 1024（Chrome renderer 实际 `Max open files 1024`），提到 65536 重跑，
  **同样两条失败**，假设否证。
- 业务缺陷 —— 页面本身没报错；trace 里 4 条 4xx 全是 `/api/auth/me` 与 `/api/email/status` 的 401，
  属登录前的正常探测。

**修法**：新增 `tests/e2e/support/app-ready.ts`，导出 `waitForAppMounted(page)`（等 `#root` 非空）与
`reloadAndWaitForApp(page)`（reload + 等挂载）。两个 spec 里共 19 处 `await page.reload();` 全部换成
`await reloadAndWaitForApp(page);`。

不用 `waitForLoadState('networkidle')`：本仓 `useServerSync.ts:220` 与 `InventoryPanel.tsx:167` 都有 15s 轮询，
networkidle 要等 500ms 静默窗口，且它不直接回答「React 挂载了没有」；等 `#root` 有子节点更贴近事实。

定点复跑两条：**2 passed (43.9s)**。

## 结果

| 项目 | 修前 | 修后 |
| --- | --- | --- |
| 232 全量 E2E | 124 passed / 4 failed / 13 skipped / 16 did not run | 见「复跑记录」 |
| 本机 `npm run gate` | — | 206 文件 / 1451 项通过 + 1 跳过；check-size 353、check-boundaries 329、check-ui 通过、check-registry 248 例 |

## 复跑记录

| 轮次 | 结果 | 失败项 |
| --- | --- | --- |
| #1（26.3m） | 135 passed / 3 failed / 19 skipped | `funds-accounts:1095`（借还人文案，当轮已修）、`inventory-movements-layout:52`（本轮改动引入，当轮已修）、`mobile-layout:300`（偶发，复跑即过） |
| #2（23.7m） | 117 passed / 3 failed / 19 skipped / 18 did not run | `invoice-allocation:100`、`supplierSettlementTabs:137`、`supplierSettlementTabs:242` |
| #3（22.5m） | 117 passed / 3 failed / 19 skipped / 18 did not run | 同上三条（18879/18871 又被新僵尸占住） |
| #4（28.3m） | 115 passed / 6 failed / 19 skipped / 16 did not run | `invoice-allocation:100` + `supplierSettlementTabs` 全部 6 条（5211/5219 被残留 vite 占住，整组跑在旧页面上） |
| #5（22.6m） | 119 passed / 3 failed / 19 skipped / 16 did not run | `invoice-allocation:232`（页面崩溃）、`supplierSettlementTabs:140`、`supplierSettlementTabs:245`（401） |
| 定点复跑 | **24 passed (4.4m)** | 清干净端口后单独跑 `invoice-allocation` + `supplierSettlementTabs` 两个 spec，全部通过 |
| #6 | 中断（只跑到 29/157，无总结行） | 作废，不计入 |
| #7（25.4m） | 117 passed / 5 failed / 19 skipped / 16 did not run | `invoice-allocation:100` + `supplierSettlementTabs` 的 `:140`/`:245`/`:294`/`:329` —— 端口被残留实例占住，整组跑在旧页面上 |
| #8（22.4m） | 122 passed / 2 failed / 19 skipped / 14 did not run | `invoice-allocation:232`、`supplierSettlementTabs:140`；均已定位为 reload 后未等挂载 |
| #9（22.8m，`ulimit -n 65536`） | 122 passed / 2 failed / 19 skipped / 14 did not run | 同上两条；fd 上限假设否证 |
| 定点复跑（加 `reloadAndWaitForApp` 后） | **2 passed (43.9s)** | 两条失败用例单独复跑均通过 |
| #10（23.2m，口令传错） | 124 passed / 7 failed / 12 skipped / 14 did not run | 真失败只 1 条 `invoice-allocation:233`；另 6 条是口令误传（常驻实例口令 `admin123`，传了 fixture 的 `Test!0bd6...`），用正确口令复跑 3 个文件 **10 passed / 2 skipped** 全过 |
| #11（24.3m） | 128 passed / 2 failed / 13 skipped / 14 did not run | `invoice-allocation:233`（trace 8 次 `ERR_INSUFFICIENT_RESOURCES`）、`supplierSettlementTabs:141`（teardown `-122`） |
| #12（24.3m） | 128 passed / 2 failed / 13 skipped / 14 did not run | `invoice-allocation:233` 因 3 轮×15s 超出用例 30s 预算报 timeout；`supplierSettlementTabs:141` `browserContext.close: Unknown system error -122` |
| 定点复跑（清理 99 个残留 profile + 加 90s 预算后） | **2 passed (45.0s)** | 两条再次单独通过 |
| #13 | 中断（跑到 120 passed 时按用户要求停，准备给 232 扩容重启） | 中断时 `mobile-layout:303` 一条失败 |
| **#14（24.4m，232 扩容 + `TMPDIR` 到磁盘）** | **144 passed / 0 failed / 13 skipped / 0 did not run** | 无 |
| **#15（24.2m，五个提交入库后复跑）** | **144 passed / 0 failed / 13 skipped / 0 did not run**（`E2E_EXIT=0`） | 无 |

### #10–#12 的定性：232 资源耗尽，不是代码缺陷

加 `reloadAndWaitForApp` 之后，`invoice-allocation:233` 的失败方式从「15s 内 `#root` 空」变成「15s 内 `#root` 仍空，且 trace 里 5–8 次 `net::ERR_INSUFFICIENT_RESOURCES`」。关键对照：

- 单跑整个 `invoice-allocation.spec.ts`：**18 passed (3.0m)**
- `funds-accounts.spec.ts` + `invoice-allocation.spec.ts`：**38 passed (6.0m)**
- 只有跑到全量第 106 条时才失败

所以是该机跨 spec 累积的 Chromium 资源耗尽（内核直接拒绝模块请求，页面永久白屏，等多久都不挂载），不是用例逻辑也不是业务缺陷。`tests/e2e/mobile-layout.spec.ts:325` 早已记录同一现象，那里靠每 5 次换新 context 规避。本处不能换 context（会丢 localStorage 与登录态），改为检测到该错误码时 `goto('about:blank')` 卸载释放后重载，最多 3 轮。

`supplierSettlementTabs:141` 的 `browserContext.close: Unknown system error -122` 同源：`-122` 即 `EDQUOT`，teardown 写盘时配额/资源不足。

**结论**：这两条要在 232 扩容（内存 + `/tmp` 所在的 tmpfs）后重跑全量确认；清理残留 profile 后的定点复跑已经能稳定通过。

### 收口：真正的开关是 `TMPDIR`，不是扩容

用户扩了云盘（400G）与 CPU（8 核），**内存没扩**，所以 3.6G 的 tmpfs `/tmp` 没变大。扩容后第一次全量（#13 中断）仍有一条失败。真正的解法是把 Playwright 的临时目录挪出内存盘：

```bash
export TMPDIR=/home/wangke/tmp-e2e   # 落在 /home，195G
```

改完后 #14 全量 **144 passed / 0 failed / 13 skipped / 0 did not run**，且全程 `/tmp` 只占 **12K**、`ERR_INSUFFICIENT_RESOURCES` 出现 **0 次**。`/home/wangke/tmp-e2e` 里只剩 `node-compile-cache` 与 `playwright-transform-cache-1000` 两项（8.0M），Chromium profile 在用例结束时自行回收，不再累积。

### 提交后复跑（#15）

五个提交（`f88e8e8` 挂载时序与 TMPDIR、`13ddb73` 零风险清理、`9c5f07d` 三处缺陷修复、`fae005f` fixture 端口与探活、`22fcb82` 基线文档）入库后，在同一个 `/home/wangke/xoa-e2e` 上复跑全量：**144 passed / 0 failed / 13 skipped / 0 did not run（24.2 分钟，`E2E_EXIT=0`）**，`ERR_INSUFFICIENT_RESOURCES` 0 次、`/tmp` 峰值 11M。与 #14 逐项一致，确认这批提交没有引入 e2e 回归。

注意这次跑的是**提交后的代码**，而 `gate` 本身不含 E2E —— 所以「gate 绿」与「全量绿」是两条独立证据，发版前两条都要有。

顺带记两件环境事实：

- 232 的云盘扩容只到块设备层（`sda` 400G），`sda3` 分区与 LVM 仍停在 196.9G。需要在系统里跑 `growpart /dev/sda 3` → `pvresize` → 两个 LV 各 `lvextend +100G` + `resize2fs` 才真正生效；本机 `sudo` 免密，已做完，`/` 与 `/home` 各 195G。
- `/tmp` 是 tmpfs 且带 `usrquota`，但镜像里没装 `quota`/`repquota`，查不了配额明细。`-122` 的 `EDQUOT` 更可能来自 tmpfs 写满后内核的 ENOSPC/EDQUOT 映射，而非用户配额超限。

### 为什么 #2 的三条是假失败

`invoice-allocation:100` 与 `supplierSettlementTabs:242` 报的都是 `Fixture login failed: 401`
（`tests/inventory-fixture.mjs:91`）。根因不在代码：

`inventoryFixture(port)` 用**固定端口**（`invoice-allocation` 用 18879、`supplierSettlementTabs` 用 18871），
并在登录前用 `fetch(`${baseURL}/api/auth/me`)` 探活。232 上残留了两个更早的 fixture 子进程占着这两个端口
（pid 1045538 于 05:07、1049543 于 05:15 起，cwd 都是 `/tmp/xoa-1212`），探活因此打到了**旧实例**上 ——
旧实例的库里是上一轮随机生成的密码，`admin` 登录自然 401。fixture 的 `close()` 在异常路径上会杀子进程，
但 Playwright 被 Ctrl-C 或整体超时时子进程会留下。

清理后（`kill 1045538 1049543` + `rm -rf /tmp/xinke-inventory-*`，共 28 个残留目录），这三条单独复跑
**7 passed (1.6m)**，`supplierSettlementTabs:137` 也随之通过。

**更深一层的原因：三个 spec 共用固定端口。**

`playwright.config.ts` 是 `fullyParallel: false`，但 232 只有 **2 核**，Playwright 仍按文件并行。
fixture 端口在多个 spec 之间重复：

| 端口 | 冲突的 spec |
| --- | --- |
| 18859 | `mobile-layout.spec.ts`、`purchaseProductPicker.spec.ts` |
| 18869 | `customer-refund-management.spec.ts`、`purchaseSources.spec.ts` |
| 18871 | `cost-payments.spec.ts`、`supplierSettlementTabs.spec.ts` |

两个 spec 同时开跑时，后启动的那个 fixture 用 `fetch('/api/auth/me')` 探活，探到的是**前一个实例**，
于是直接拿自己的库去登录别人的服务 → 401（或拿到别人的数据 → 断言错乱）。这解释了为什么
`invoice-allocation:100` 单独跑能过、全量跑就挂，以及 `supplierSettlementTabs` 两条失败在不同轮次
来回换位置。

**修法**：给冲突的 spec 各自分配唯一端口（`purchaseProductPicker` 18859→**18861**、
`purchaseSources` 18869→**18873**、`supplierSettlementTabs` 18871→**18874**），分配后全仓
`inventoryFixture(N)` 的 N 无重复。

**还有第二层：vite 端口也重复，且探活会打到别人的实例。**

各 spec 自起的预览 vite 也有重复端口（`5196`/`5197`/`5198`/`5199`/`5209`/`5229`/`5251` 各被 2–3 个
spec 共用）。`--strictPort` 让后来的 vite 直接退出，但 `beforeAll` 的探活只 `fetch(端口)` ——
端口上**前一个实例还在响应**，于是 `return` 成功，整组用例跑在别人的页面上。
`supplierSettlementTabs`（5211）与 `invoice-allocation`（5219）就是这样：自己的 vite 早退，
页面来自 8 小时前的残留实例，渲染不全 → 连续超时。

两处一起修：

1. **端口唯一化**：冲突的 vite 端口挪到 `5301`–`5308`（`productImport`/`productScan`/`mobile-layout`/
   `inventory-permission-entry`/`purchaseProductPicker`/`purchaseSources`/`inventory-actual-funds`/
   `payroll-payments`），fixture 端口挪到 `18861`/`18873`/`18874`。现在全仓 `inventoryFixture(N)` 与
   `'--port', 'N'` 都无重复。
2. **探活加子进程存活检查**：`tests/inventory-fixture.mjs` 与 20 个 spec 的 `beforeAll` 循环里，
   `fetch` 之前先判 `if (child.exitCode !== null) throw new Error(...)`。这样端口被占时**当场报
   「server exited early on port N」并附 stderr**，而不是伪装成 401 或断言失败。
   登录失败的错误信息也带上了 `port` 与子进程状态、stderr 尾部 2000 字符。

**第三层：端口唯一化只是把撞车推迟了，真正的病根是「固定端口 + 孤儿进程」。**

`#3`–`#5` 三轮说明，只要还有固定端口，就迟早会被上一轮的孤儿占住。于是改成**自动挑端口**：
`tests/inventory-fixture.mjs` 新增 `portAvailable(port)`（用 `net.createServer()` 试绑 `127.0.0.1`）
与 `pickFreePort(preferred)`（可用就用首选端口，否则 `listen(0)` 取系统分配的空闲端口）。
签名变为 `inventoryFixture(preferredPort = 18789, { setupPayload, strictPort = false })`，
函数首行 `const port = await pickFreePort(preferredPort, strictPort)`；调用方拿到的 `api.baseURL`
已经是实际端口，因此绝大多数 spec 无需改动。

`strictPort: true` 留给**把 `VITE_API_TARGET` 写死**的两个 spec（`cost-payments` 18871、
`customer-payment-editor` 18979）：vite 只在启动时读一次 target，端口一漂移就会打到别的实例上，
所以这两个宁可当场报「port already in use，先清残留再跑」，也不要静默换端口。

端口唯一化保留下来（18861/18873/18874、vite 5301–5308），作为「首选端口」——正常情况下仍走它们，
只有被占时才漂移。

**给后续跑全量的人**：跑之前先 `ss -ltn | grep -E ":(51|52|53)[0-9][0-9]|:18[0-9]{3} "` 看有没有占用，
有就先杀；`/tmp/xinke-inventory-*` 也清（一轮全量会留 20+ 个）。

**清理时别把常驻实例一起杀掉。** `TEST_EXTERNAL_SERVER=true` 下 `playwright.config.ts` 的
`baseURL` 是 `http://127.0.0.1:5173`，`business.spec.ts` 等直接 `request.post("/api/...")` 的 spec
全靠这个常驻 vite（转发到常驻 API 8790）。2026-12-12 用 `pkill -f xoa-1212` 清残留时，
常驻实例的 cwd 也是 `/tmp/xoa-1212`，被一并杀掉，全量从第 3 条起就 `ECONNREFUSED 127.0.0.1:5173`。
**按 pid 杀，不要按 cwd/命令行模式杀**；跑前先 `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5173`
确认是 200。常驻实例的启动方式（`.env` 里 `API_PORT=8790`、`SQLITE_PATH=/tmp/xoa-1212/state.sqlite`）：

```bash
cd /tmp/xoa-1212 && export PATH=/home/wangke/.local/node22/bin:$PATH
setsid nohup node server.mjs > /tmp/xoa-api.log 2>&1 < /dev/null &
VITE_API_TARGET=http://127.0.0.1:8790 setsid nohup \
  node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173 --strictPort > /tmp/xoa-vite.log 2>&1 < /dev/null &
```
Playwright 被 Ctrl-C 或整体超时时，fixture 子进程会变成孤儿，这是复现的根源。
2026-12-12 清过一次：17 个历史孤儿 `server.mjs`（最早 12-04 起）+ 1 个残留 vite，清理后端口全空。

## 采集环境

- 代码：232 `/tmp/xoa-1212`（本机 `rsync -az src/ tests/ server/ playwright.config.ts` 同步；
  注意该目录里 `src/` 才是 vite 入口，**根下同名 `components/`、`hooks/`、`services/` 是旧副本，
  `rsync` 时必须写 `src/` 而不是 `components/`**，否则跑的还是旧代码）。
- 常驻实例：API 8790、vite 5173；`TEST_EXTERNAL_SERVER=true`。
- Node：`/home/wangke/.local/node22/bin`（非交互 ssh 需手动 `export PATH`）。
- 已知噪声：`browserContext.close: ENOENT … .playwright-artifacts-*/traces/*.network` 偶发，
  属采集产物写入竞态，不是断言失败，复跑时注意区分。
