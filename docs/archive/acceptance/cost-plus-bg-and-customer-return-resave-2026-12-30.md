# 成本弹窗 + 号浅底色与客户退货重存（232 复验）

日期：2026-12-30　环境：232（`~/xinke-oa`，常驻服务 `xinke-oa-232-test`，8788）

## 1. 成本弹窗上下游 + 号改浅底色

- 现象：`.form-grid .cost-supplier-add` 命中 34×34，但 `.icon-btn` 静息态是透明底 + 透明边框，显示成裸「+」。
- 改动（`src/ui-ux-overrides.css`）：`border-radius: 7px; background: var(--ui-brand-soft); color: var(--ui-brand-dark)`；hover 保持同底色、边框换 `--ui-border-hover-soft`；disabled 降透明度。
- 232 实测（`/home/wangke/probes/plus-rest-probe.mjs`）：静息 `34×34`、底色 `rgb(231, 243, 239)`、前景 `rgb(15, 81, 77)`、圆角 7px；hover 底色不变、边框 `rgb(141, 184, 174)`；1280 宽三列仍同行（上下游 / 发票要求 / 报销人）。
- 顺带修窄屏：票 62 的显式列序（`grid-column: 2/3`）只在 `@media (min-width: 761px)` 生效。390 宽实测上下游输入框恢复到整行（右缘 356，按钮 34 宽不再被压成 1/3），整页无横向溢出（`scrollWidth == 390`）。

## 2. 删除客户退货记录后无法保存

- 结论：服务端校验只统计 `status === 'confirmed'` 的退货，草稿/已取消/已撤销都不挡重存；挡路的是前端两处——(a) 退货明细被删空时 `customerReturnError` 只在 `lines` 非空时才会报错，空明细直接过校验、由服务端回「请填写1至100条商品明细」，用户看到的是灰色「保存草稿」+ 无提示；(b) 已选原出库单后删除明细，`sourceId` 仍保留，点保存只会得到空校验。
- 改动（`src/components/InventoryPanel.tsx`）：`customerReturnError` 在 `!document.lines?.length` 时返回「请添加至少一条退货商品明细」，让空明细有明确指引而不是静默失败。
- 回归用例（`tests/unit/inventoryRegression.spec.ts`）：新增两条——已撤销的退货不计入已退数量可重存；已取消（删除）的退货草稿可重存。232 上该文件 14 passed。
- 232 实测：退货管理 → 添加客户退货 → 选可退原出库单（`2026101610002`）→ 保存草稿成功（生成 `2026123000001` 草稿）→ 删明细后保存按钮置灰、补一条明细后保存成功；探针产生的草稿随后用「取消草稿」清掉（状态 cancelled，无库存流水），不污染 232 数据。
- 注：232 库中多数历史出库单已被全额退货，选它们会如实提示「已无可退销售数量，不能保存退货草稿」——这是超退校验，不是本次故障。

## 3. 添加上下游报 `crypto.randomUUID is not a function`

- 现象：从 `http://10.1.5.232`（局域网 IP，非安全上下文）打开时，成本弹窗 → 上下游 + → 填名称/联系人/电话 → 保存，报红 `crypto.randomUUID is not a function`。
- 根因：浏览器只在 HTTPS / localhost 这类安全上下文暴露 `crypto.randomUUID`；仓库已有统一封装 `src/services/uuid.ts` 的 `randomUUID()`（原生优先，退化用 `getRandomValues` 拼 v4），但 `src/App.tsx:439` 的 `addCostSupplier` 仍在裸调 `crypto.randomUUID()`，是全仓唯一一处漏网的。
- 改动：`src/App.tsx:439` 改为 `randomUUID()`（该文件已 import）；顺带修正 `src/services/uuid.ts` 兜底分支的切片——原先按 4-2-2-2 切出 `68f0-7d-19-e3-...` 这种非标准形态，现改为 8-4-4-4-12。
- 回归用例（`tests/unit/randomUuidFallback.spec.ts`）：摘掉原生实现后仍返回 RFC 4122 v4 形态且两次不同；原生可用时优先走原生。
- 232 实测（`/home/wangke/probes/supplier-add-ip-probe.mjs`，从 `http://10.1.5.232` 打开）：`isSecureContext:false`、`crypto.randomUUID: undefined`；点 + 弹出「添加上下游」→ 填名称/联系人/联系电话 → 保存成功，弹窗关闭、成本弹窗自动选中新上下游并显示「联系人：… · 电话：…」，库内 `supplierEntities` 已含新条目。
- 清理：探针在 232 写入的几条「探针上下游IP…」已从 `supplierEntities` 删除（未被任何单据引用，删前核对过引用数 0）。

## 4. 关联费用出库（mode=linked）支持撤销与删除

- 现象：商品出库里对「关联费用出库」单据（如 `2026123010002`）点撤销，弹窗报「单据已有退货、收款或退款，请通过退货调整」，无法撤销，也就无从删除。
- 根因：`server/inventory.mjs` 的 `reverseDocument` 对 dispatch 一视同仁，把「已确认客户退货 / 该 feeDocId 有退款 / 有收款 / 费用单 paid>0」四类条件都当成撤销拦截。其中收款/退款挂在既有费用单上，只有独立销售（`mode=sale`）的出库才是那张费用单的业务（撤销时把费用单置零并标 reversed）；关联费用出库（`mode=linked`）确认时不生成也不改动费用单，只在确认时记一条 `sourceVersion=confirmation` 的成本行，撤销时冲减该成本行，费用单上的收款/退款与它无关。拿费用单的收款/退款当拦截理由，让这类出库在费用单收过款或退过款后永远撤不了。
- 改动（`server/inventory.mjs`，`reverseDocument`）：
  - 拦截条件拆开：dispatch 一律只拦「本单有已确认客户退货」（`inventory.documents.some(item => item.sourceId === document.id && item.status === 'confirmed')` → 抛「单据已有退货，请通过退货调整」）；收款/退款拦截只对 `document.mode === 'sale'` 生效（抛「单据已有收款或退款，请通过退货调整」）。
  - 成本冲回：只认本次确认号的正向成本行（`sourceId === document.id && sourceVersion === document.confirmation && amount > 0`）；关联出库缺成本行或明细行对不上时抛「关联出库成本记录缺失/不完整，暂不能撤销」；冲回时复制原行、金额取负、`adjustment: true`、`note: '出库撤销冲减'`。
  - 顺带修正：此前误改的采购分支（流水方向、设备状态）已恢复原样（采购撤销仍把设备置 `reversed`）。
- 删除：服务端 `document.delete` 只认 `cancelled`，`document.cancel` 只认 `draft`；前端对 `reversed` 单据提供「编辑」按钮，点编辑把单据按草稿重新保存，再走取消→删除。这条链路未改代码，测试覆盖之。
- 回归用例：`tests/unit/inventoryRegression.spec.ts` 新增两条（① 关联出库在费用单有收款、退款时仍可撤销，成本整笔冲回、库存回补、费用单与收退款不动；② 有已确认客户退货时仍拦截撤销，删除须走撤销→编辑→取消→删除）；`tests/unit/linkedDispatchReverseApi.spec.ts` 新增一条走真实 HTTP 命令入口的同类用例（独立 fixture 服务 + 临时库）。
- 232 验证：`npm run gate` 退出码 0（247 files / 1784 passed + 2 skipped；check-size 376、check-boundaries 352、check-ui 通过、check-registry 308）。在 232 上以 `inventoryCommand` 对真实状态副本演练：`2026123010002`（confirmed v3，成本 509.7）撤销后 status=reversed、成本行 [509.7, -509.7]、库存 29000→30000、成本值 1468432→1519402、原费用单 5000 与收款 [500, 1000] 不动；继续 撤销→保存草稿→取消→删除 后单据从 documents 消失，库存与成本保持冲回后的值。
