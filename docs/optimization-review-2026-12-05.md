# 网站优化空间评估（2026-12-05）

只列「不改功能、不改页面观感」的项。每条都有实测证据、改法、预期收益、风险与验证方式。

## 实测基线

| 项 | 实测 |
| --- | --- |
| `npm run build` | 23.17s；主 chunk `index-CbK3FQaz.js` 428.15 KB（gzip 120.82 KB） |
| 最大独立 chunk | `exceljs.min-CIthcCNI.js` 936.99 KB（gzip 270.75），已动态 import，仅导出时加载 |
| 全局 CSS | `index-Dr2Yj-Ds.css` 171.15 KB（gzip 28.80）；21 个 CSS 文件 |
| `app_state` payload | 529 KB；gzip 77 KB（**14.5%**），version 2621 |
| `/api/state` 响应 | `server/http.mjs` 的 `send()` 直接 `res.end(json)`，**无 gzip、无 ETag** |
| 静态资源 | `server/static.mjs` 已有 `public, max-age=31536000, immutable` |
| 字体 | 三组 Google Fonts 已于 2026-12-05 晚合并为 `index.html` 的一个 `<link rel="stylesheet">`（DM Sans / Space Grotesk / Plus Jakarta Sans，含两个 preconnect），两处 `@import` 已删除 |
| 图片 | 仅剩 `src/assets/xinke-logo-transparent.png` 65.7 KB（被用）；`xinke-logo-full.png`、`xinke-logo.png` 已于 2026-12-05 晚删除 |
| CSS 类名 | 622 个定义，543 个在源码中出现，**79 个未引用（12.7%）** |
| 疑似死文件 | 已于 2026-12-05 晚删除：`ClientDirectory.tsx`、`ProductScan.tsx`、`useModuleSync.ts`、`moduleState.ts`；`FundsPermissionGroup.tsx` 的纯函数迁至 `src/services/fundsPermissions.ts` 后删除（`ui/index.ts` 是 barrel，非死） |
| 主 chunk 来源 | 49 个静态组件共 336 KB 源码；仅 4 个页面已懒加载（FundsAccounts / InvoiceLedger / PayrollPanel / InventoryPanel） |

## 一、传输层

### 1. API 响应 gzip（最高收益、最低风险）
- 证据：`server/http.mjs:1` 的 `send()` / `sendWithHeaders()` 无 `content-encoding`；`/api/state` 每次返回 529 KB。
- 改法：`send()` 与 `sendWithHeaders()` 里按 `accept-encoding` 判断，用 `zlib.gzipSync`（或 `createGzip` + `pipeline`）压缩 JSON，设置 `content-encoding: gzip` 与 `vary: accept-encoding`。
- 收益：529 KB → 77 KB（-85%）。页面加载一次、每次保存一次都受益。
- 风险：低。浏览器 `fetch` 自动解压；`fetch` 的 `response.json()` 行为不变。
- 验证：`curl -H 'accept-encoding: gzip'` 比对解压后内容；E2E 全跑；232 上实测首屏时间。

### 2. 字体外链改为 `<link>` + preconnect（已完成 2026-12-05 晚）
- 证据：`src/styles.css:1` 与 `src/ui-ux-overrides.css:1` 都用 `@import`；`@import` 会让 CSS 应用串行等待，Google Fonts 在部分网络不可达时阻塞首屏。
- 改法：把三组字体合并成 `index.html` 的一个 `<link rel="stylesheet">`（保留 `display=swap`），并加 `<link rel="preconnect" href="https://fonts.googleapis.com">` 与 `fonts.gstatic.com`；删除两处 `@import`。
- 收益：样式不变（字体族、字重、字号都不动），但首屏 CSS 不再等字体。
- 风险：低。需确认三组字体都仍被加载。
- 验证：截图基线 5 页逐像素对比 + 字体可用性检查（`document.fonts.check`）。

### 3. `theme-color` 对齐品牌色
- 证据：`index.html` 的 `theme-color` 是 `#2563eb`（蓝），品牌色 `--ui-brand` 是 `#176b64`。
- 改法：把值改成 `#176b64`（或 `--ui-brand` 的实值）。
- 收益：移动端浏览器地址栏/状态栏颜色与应用一致；页面渲染不变。
- 风险：零。

## 二、前端体积

### 4. 把页面级组件改为懒加载
- 证据：49 个静态组件共 336 KB，只有 4 个页面懒加载。页面级且只在切换时用的大件：`ModulePages` 30 KB、`UnpaidCostsPanel` 28 KB、`CustomerRefundManagement` 18 KB、`BorrowingPage` 13 KB、`SupplierSettlementDetails` 9 KB、`ProfitAnalysisPanel` 8 KB、`BusinessInvoiceDetails` 8 KB、`DailyExpensesPage`、`CompanyExpensePage` 7 KB。
- 改法：复用现有 `lazy()` + `<Suspense>`（`DeferredModule` 已有 fallback），只把 import 换成 `lazy(() => import(...))`。
- 收益：主 chunk 428 KB 估算降到 280–320 KB（gzip 120 → ~80）。
- 风险：低。加载时序变化；已懒加载的 4 个页面证明模式可用。
- 验证：切页冒烟（每页至少一次）+ E2E + 截图基线。

### 5. `manualChunks` 拆出图标库
- 证据：`vite.config.ts` 的 `manualChunks` 只拆 `react-vendor`；`lucide-react` 打在主 chunk 里。
- 改法：加 `lucide: ['lucide-react']`。
- 收益：首屏并行下载，缓存命中外页面切换更快。
- 风险：零（只影响分块）。

### 6. 图片清理（两个未引用文件已于 2026-12-05 晚删除；透明 logo 转 WebP 待做）
- 证据：`xinke-logo-full.png`（65.8 KB）、`xinke-logo.png`（1.2 KB）未被任何源码/CSS 引用；`xinke-logo-transparent.png` 65.7 KB 被 CSS 用两次。
- 改法：删未引用的两个；在用的那个转 WebP（保留原 PNG 作为回退或直接替换 `url()`）。
- 收益：删 67 KB 源码资产；WebP 可再省 ~40 KB。
- 风险：低。转格式需像素对比（透明通道与缩放要一致）。
- 验证：截图基线 5 页（logo 出现在侧栏）逐像素对比。

## 三、样式与代码体积（需像素对比）

### 7. 删除 79 个未引用 CSS 类
- 证据：622 个类名中 79 个在源码里找不到（`borrow-entity-*`、`funds-*`、`permission-*`、`unpaid-cost-*` 等），集中在 `styles.css` 27 个、`region-directory.css` 12 个、`borrow-entity.css` 7 个、`ui-ux-overrides.css` 7 个。
- 改法：按文件逐条删，保留动态拼接可能命中的前缀类（本次扫描已按模板前缀放宽，仍剩 79 个）。
- 收益：171 KB 全局 CSS 估算 -8～12 KB。
- 风险：低到中。动态类名或运行时拼接若被漏判，会丢样式。
- 验证：删后 5 页截图逐像素对比；再扫一次类名。

### 8. `App.css` 与 `styles.css` 去重
- 证据：同色 `#304543`、`#94a09d` 各在两个文件里出现 5 次/3 次；两文件内容高度重叠（`App.css` 35.6 KB、`styles.css` 34.6 KB）。
- 改法：确认两者加载顺序（`main.tsx` 引入顺序），保留一份，或合并成一个。
- 收益：估 -30 KB CSS。
- 风险：中。CSS 层叠顺序变化会改观感，必须像素对比。
- 验证：5 页逐像素 + 弹窗（`Modal`）与表格（`records-table`）重点看。

### 9. 死文件删除
- 证据：5 个文件没有任何静态或动态 import。
- 改法：确认后删除；同时把 `src/components/ui/index.ts` 这类 barrel 的引用方式核对一遍（它被 `from './ui'` 使用，不算死）。
- 收益：少量体积与维护成本。
- 风险：零（确认无引用后）。
- 验证：`tsc` + 全量单测 + `check-boundaries`。

## 四、非零风险（仅记录，不建议本轮做）

- **全量 payload**：`/api/state` 每次读写 529 KB 并整段 `JSON.parse`；可加进程内缓存 + `ETag`/304，但会改同步语义。
- **附件上传**：前端 `base64` 转 dataUrl（体积 +33%），服务端 `writeFileSync` 整文件进内存（`server/uploads.mjs:117` 的 `readFileSync` 同理）；改 multipart 流式属接口改动。
- **测试时长**：924 项单测 134 s（`--maxWorkers=2`）；提高并行或拆分慢用例可提速，但不影响产品。

## 建议顺序

1 → 2 → 4 → 3 → 6 → 7 → 8 → 9。前四项都能用现有门禁与截图基线验证，且不碰业务逻辑。

## 二轮复核（2026-12-05 晚，232 实测）

### 已过时、需要更新的基线
- `/api/state` 在 232 上已带 `content-encoding: gzip`（nginx 压缩），实测 170,895 字节、38ms、version 4207；但仓库 `server/http.mjs` 自身无压缩，部署到无 nginx 的环境会退回明文。上文「API 响应 gzip」一项在 232 已由 nginx 兜住，剩下的是给 server 补兜底。
- 单测时长已降到 64.96s（162 文件 / 898 项），`npm run build` 22.57s，主 chunk `index-CrJLxALt.js` 432.54 KB（gzip 121.83）。
- `src/App.tsx` 已降到 2980 行（本次清理 -20 行），距 `check-size.mjs` 的 App.tsx 目标上限 3000 行仅剩 20 行；任何新增仍会先卡这条检查。
- ESLint 已于 2026-12-05 晚清零（0 warnings / 0 errors，原 139 条 `no-unused-vars` 与 `react-hooks/exhaustive-deps` 全部按补依赖 / `useCallback` / `useRef` 修复）。
- 死文件已于 2026-12-05 晚全部删除（`ClientDirectory.tsx`、`ProductScan.tsx`、`useModuleSync.ts`、`moduleState.ts`，以及纯函数迁至 `src/services/fundsPermissions.ts` 后删除的 `FundsPermissionGroup.tsx`）。
- 字体 `@import` 已于 2026-12-05 晚移除（三组字体合并为 `index.html` 的 `<link rel="stylesheet">` + 两个 preconnect）；`index.html:6` 的 `theme-color` 也于同日改为 `#176b64`，与品牌色 `--ui-brand` 一致。

### 新增优化项
10. **清理 139 条 ESLint 警告**：已于 2026-12-05 晚完成（0 warnings / 0 errors）；`--fix` 只修 1 条，其余手工清（未使用变量、依赖数组、`useCallback` / `useRef` 稳定引用）。收益：可维护性，零视觉风险。
11. **server 端 gzip 兜底**：在 `server/http.mjs` 的 `send()`/`sendWithHeaders()` 按 `accept-encoding` 压缩 JSON，设 `content-encoding` 与 `vary`。收益：没有 nginx 的环境也能省 80% 传输；风险低（浏览器自动解压）。
12. **拆分 `src/App.tsx`**（3000 行已到上限）：优先把「费用统计页」相关状态（companyExpense 系列约 770–826 行）与「模块注册表/页面路由」抽成 hooks 或 `src/pages/`；不碰样式与交互，只做文件搬迁 + 类型整理。收益：解锁后续开发（否则新功能无法通过 `check-size`）。
13. **状态文件原子写**：`server/state.mjs` 目前整份 `writeFileSync`；改为 `写 tmp + rename(2)`，进程中断不会留下半个 JSON。不影响功能与样式，只提升可靠性。
14. **给导出/页签类新增功能补 E2E 断言**（现状 `tests/e2e/` 未纳入 `gate`）：至少覆盖「费用统计页签切换」「导出 CSV 按钮可见性（有权限/无权限）」。收益：回归保护。
15. **可访问性小改**：图标按钮统一 `aria-label`——2026-12-05 晚已扫全站 `src/**/*.tsx` 的 324 个 `<button>`，14 处看似缺 label 的实为「图标 + 文字」按钮，纯图标按钮 0 缺口（`src/components/ui/Pagination.tsx:42/53`、`src/components/Common.tsx:25`、`src/components/InventoryPanel.tsx:380` 的 `icon()` 帮手均带 label）；焦点样式已有 `:focus-visible`，无需改视觉。

### 不建议本轮做
- 拆 CSS 与删未引用类（第 7、8 项）：需要逐像素截图对比，12-05 的基线截图是临时文件，不构成稳定回归网，先补截图基线再动。
- `state` 增量同步（ETag/304）：会改同步语义，按上文「非零风险」保留。
