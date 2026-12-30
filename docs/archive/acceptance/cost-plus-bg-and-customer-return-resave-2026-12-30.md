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
