# UI 约束与布局规范

本文件记录 2026-12 间与产品确认后落地的界面约束；改这些页面前先对一遍这里，避免来回返工。

## 财务二级板块（资金账户 / 发票台账 / 客户退款 / 供应商采购结算 / 供应商退款 / 客户零星付款）

1. **顶栏** = 白卡（`.financial-record-panel`）+ `.supplier-accounting-header`：左侧 `h3` 标题，右侧工具栏**单行**排列，顺序固定：
   筛选 → 搜索框（带放大镜）→ 状态下拉 → **清除筛选** → **导出** → 操作按钮（如「+ 独立登记发票」「+ 多业务登记发票」）。
2. **页签行**在工具栏下方独立一行；`[role="tab"]` 统一 `padding: 7px 10px`、1px 边框、圆角 5px、字号 13px，选中色 `#08755b`、未选中 `#254b3c`。
3. **搜索框** `.search-wrap`：`flex: 0 1 280px; min-width: 110px; max-width: 280px`，高 40px，始终带放大镜图标。
4. **工具栏不要换行**：财务页 `.inventory-toolbar` 用 `flex-wrap: nowrap`，按钮与下拉 `flex-shrink: 0; white-space: nowrap`（「筛选」二字不得竖排）。
5. **状态下拉不要再带「状态」二字的前置标签**，直接「全部状态 / 启用 / 停用」。
6. 窄屏兜底：1020 视口下除发票台账（两个登记按钮挤不下、自动换行）外，其余五页均单行；宽屏（≥1256）全部单行。

## 进销存 / 公司台账（2026-12 统一）

1. 页面统一白卡外壳：`margin-top: 25px`、1px 边框、9px 圆角、`--ui-surface` 底（`.inventory-page:not(:has(.financial-record-panel))` 与各 `*-page` 覆盖）。
2. 进销存每个视图（统计概览 / 商品 / 供应商 / 采购入库 / 商品出库 / 退货管理 / 库存管理 / 库存损益 / 库存流水 / 期初与盘点）顶部用 `.supplier-accounting-header`：左侧 `h3` 标题，右侧就地工具栏（`FinancialToolbar standalone={false}`），**不再**用 portal 投到顶栏槽位。
3. 公司台账各页（费用统计 / 工资管理 / 借款还款 / 日常费用 / 公司信息）同款结构；控件多时允许第二行，操作按钮成组靠右。
4. 借款还款页签用按钮式：`padding: 7px 10px`、圆角 5px、13px、选中下划线 2px `--ui-brand-link`。

## 弹窗

1. 底部操作行统一**右下角**：`.modal-actions` / `.form-actions` 用 `display: flex; justify-content: flex-end; gap: 8px`；取消在左、主操作在右。
2. 筛选下拉（`.dashboard-filter-dropdown`）里的「确定」同样右对齐。

## 借款 / 还款

1. 借款还款记录以**卡片**展示（正面关键信息、背面「查看」展开用途/内容/对方/凭证），不再用表格行。
2. 借款人姓名、电话、卡号、开户行来自**借还人名册**（「借还人管理」页签维护）；用途、内容、对方是记录级自由文本。
3. 敏感借还人字段只在借款域可见（服务端 `approver.readRate` 已收窄）。

## 编号规则

1. 新记录统一 `前缀-YYYYMMDD-5位流水`：`JK` 借款、`HS` 还款、`CG` 采购、`SK` 客户收款、`KT` 客户退款、`TK` 供应商退款、`FK` 供应商付款、`CD` 供应商抵扣、`FP` 发票、`KC` 资金流水、`SY` 盘盈盘亏。
2. 13 位纯数字仅用于库存单据；存量 12 位数字（如 `202611150001`）尚未迁移，展示层用 `displaySourceNumber` 兜底。
3. 资金核实页「来源编号」可点击：跳到来源模块并**按该编号预筛**（借款页已支持 `initialKeyword`）。

## 部署与验收（写代码以外必守）

1. 232 部署一律**无空窗**：解包到 `/tmp/xinkeN` → `mv dist dist.prev` → `mv /tmp/xinkeN dist`，禁止先 `rm -rf dist` 再解包。
2. 浏览器验收在 232 上用 ego：登录必须真实键盘输入（`ego_click` 聚焦 + `ego_key` 输入，JS setter 会被 React 重置）；URL 加 `?nocache=N` 强制加载新构建。
3. 验收视口以 ego 窗口为准（常见 1020 / 1256 / 1912），汇报时写清视口宽度。
