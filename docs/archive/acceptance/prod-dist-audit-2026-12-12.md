# 阿里云生产与本地差异勘察（2026-12-12）

> 只读勘察。勘察对象：阿里云生产 `39.104.116.114`（`/home/xinke-oa/current`）与本地主工作区 `/Users/wangke/项目/xinke-OA`（HEAD `7f590bb`）。
> 结论全部来自本机 `sha256sum` 与远端 `sha256sum` 的逐文件比对、`journalctl -u xinke-oa` 日志、nginx access log、`git` 历史与 `node` ESM 实测。勘察期间未在生产做任何写操作。
>
> **后续**：文中的唯一实际故障（缺 `printer-D9NIOcTa.js`）已于 2026-12-12 11:54 修复并三层验证，记录见 [printer-chunk-missing-2026-12-12.md](printer-chunk-missing-2026-12-12.md)。本文保持勘察当时的状态描述，2.5 节与第 8 节已按后续查证结果订正。

## 1. 结论摘要

生产与本地**源码层面基本同步**，但**生产缺一个前端 chunk，导致工资管理与进销存管理两个页面打不开**。这是本次勘察唯一的实际故障，且**已有真实用户踩到**（一名华为手机浏览器用户，17 次 404，见 2.5）。

| 维度 | 状态 |
|---|---|
| 后端 `server/`（70 个 `.mjs`） | 68 个与本地 HEAD 完全一致；2 个差异仅因本地有未提交改动 |
| 后端 `server.mjs` | 与本地 HEAD 逐字节一致 |
| `shared/`（18 个文件）、`package.json`、`package-lock.json` | 与本地逐字节一致 |
| 前端 `dist/` 非 map 文件 | 本地 14 个，13 个与生产 sha256 一致；**缺 `printer-D9NIOcTa.js`** |
| 前端 `dist/` 的 `.map` | 本地 8 个，生产 2 个；`.map` 一律被 404（`server/static.mjs:43`），差异无影响 |
| 部署的提交 | `1c5ebf1`（12-11 10:26），但前端产物晚于该提交 |
| 本地未提交改动 | 13 个文件（3 个后端、1 个组件、9 个测试） |

## 2. 实际故障：生产缺 `printer-D9NIOcTa.js`

### 2.1 事实

- 生产 `/home/xinke-oa/current/dist/assets/` 共 14 个文件（12 个 js/css/png + 2 个 `.map`），**其中无 `printer-D9NIOcTa.js`**。
- 本地 `dist/assets/printer-D9NIOcTa.js` 存在，**320 字节**，sha256 `a8ebfc35f75e7024f0808bc5ffa4ea86ea8e6e9272e2207d3aa833aa31fb8c4c`，构建于 12-11 19:18。
- 该文件内容是一个 lucide 图标 chunk：
  ```js
  import{c as e}from"./index-CC_lThvz.js";
  const t=[["path",{d:"M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2",key:"143wyd"}],...];
  const r=e("printer",t);export{r as P};
  ```

### 2.2 依赖链（已逐层验证）

1. `dist/index.html` 加载 `/assets/index-CC_lThvz.js`。
2. `index-CC_lThvz.js` 的 `__vite__mapDeps` 依赖表第 `[2]` 项就是 `"assets/printer-D9NIOcTa.js"`：
   ```
   __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/PayrollPanel-A0GWOHHg.js","assets/react-vendor-BoyhPyfY.js","assets/printer-D9NIOcTa.js",...
   ```
3. **静态 import 只有两个 chunk**：
   ```
   dist/assets/InventoryPanel-B-nw9MrA.js: from"./printer-D9NIOcTa.js"
   dist/assets/PayrollPanel-A0GWOHHg.js: from"./printer-D9NIOcTa.js"
   ```
   `index-CC_lThvz.js` 里的那一处出现在 `__vite__mapDeps` 预加载表里，不是 `import` 语句（`grep -c 'from"./printer-D9NIOcTa.js"'` 结果为 0），只影响 modulepreload 提示。

对全部 chunk 做 import 引用解析后，**唯一「被静态引用但生产缺失」的文件就是它**。

源码侧对应：`src/components/InventoryPanel.tsx:16` 与 `src/components/PayrollPanel.tsx:5` 都从 `lucide-react` 引入 `Printer` 图标，是这两个 chunk 需要该模块的原因。

### 2.3 实测（node ESM 对照）

把生产三个 chunk 复制到 `/tmp/printer-test/` 用 `node` 加载：

| 场景 | 结果 |
|---|---|
| 缺 `printer-D9NIOcTa.js` | `ERR_MODULE_NOT_FOUND` |
| 补上该文件 | 错误变为 `document is not defined`（模块图已解析成功，只差浏览器环境） |

### 2.4 用户侧表现

两个面板都是懒加载，打开页面时才炸：

- `src/components/pages/PayrollView.tsx:5` — `lazy(() => import("../PayrollPanel")...)`
- `src/components/pages/InventoryView.tsx:9` — `lazy(() => import('../InventoryPanel')...)`

两者都包在 `DeferredModule` 里（`PayrollView.tsx:11` 传 `name="工资管理"`、`InventoryView.tsx:28` 传 `name="进销存管理"`），错误边界在 `src/components/DeferredModule.tsx:15`：

```jsx
<p role="alert" className="red">{this.props.name}加载失败，请刷新页面后重试。</p>
```

所以用户看到的是「工资管理加载失败，请刷新页面后重试。」或「进销存管理加载失败，请刷新页面后重试。」，带一个重试按钮。**不白屏，但功能不可用，且刷新也不会好。**

受影响的入口：侧栏「工资管理」与「进销存管理」两个一级模块（`src/components/AppSidebar.tsx:78`）。注意进销存只在进入其懒加载面板时触发，总览、客户、财务等页面不受影响。

### 2.5 是否已有真实用户踩到

**有，至少一名真实用户反复踩到。**

> 本节初稿写的是「没有」，那是错的——当时只查了 `journalctl`（应用日志），没查 nginx。应用日志只记走到 Node 的请求，而 `assets/` 下的静态文件由 Node 的 `server/static.mjs` 提供、确实会记，但那段时间窗口选得不对，只圈住了我自己的 3 次探针。真正的判据在 nginx access log，见下。

**nginx 侧（`/var/log/nginx/oa.xinke518.com.access.log`）**：

| 客户端 | 身份 | printer 请求 |
| --- | --- | --- |
| `112.86.94.120` | 华为手机（`ICL-AL10`，HarmonyOS 12，`HuaweiBrowser/17.10.3.302`）——**不是探针** | **404 × 17** |
| `106.125.211.127` | 本次勘察的探针（Mac Chrome 158 / curl 8.7.1） | 404 × 7 |
| `39.104.116.114` | 生产机本地 curl 8.18.0（修复后） | 200 × 1 |

真实用户的 17 次 404 分两段：`06:05:42`–`06:07:54` 共 15 次、`09:50:48`–`09:50:51` 共 2 次。行为链是同 IP 当日 244 个请求里 `POST /api/auth/login` 200 五次（05:57:08、05:57:23、06:07:46、09:50:15、09:50:32），`06:05:42` 取 `InventoryPanel-B-nw9MrA.js` 得 200、紧随 printer 404，之后进入「反复 `GET /` + `POST /api/telemetry` + printer 404」的刷新重试循环，`06:07:46` 重新登录后再试，`09:50` 又登录重试两次。这就是「加载失败，请刷新页面后重试」的现场。

**前端遥测侧（`/home/xinke-oa/current/var/telemetry/`）**：29 条 error 事件里 18 条是 `Failed to fetch dynamically imported module: .../InventoryPanel-B-nw9MrA.js`，`source: errorBoundary`、`meta.component: Lazy`、`buildId: 7f590bb`，时间 `2026-12-11T22:05:42.812Z`–`2026-12-12T03:23:11.901Z`（UTC，+8 即本地 06:05–11:23），与 nginx 的 17 次逐条对应（第 18 条是我 11:23 的探针）。

**为什么初稿会漏**：`journalctl -u xinke-oa --since '2026-12-11 19:31'` 里该路径的 404 只有 **3 次**（`Dec 12 00:06:44` 两次，reqId `071c25c6` / `b5a49c60`；`00:10:00` 一次，reqId `cce452a2`），全部是我的探针。而 `/var/log/nginx/access.log` 是**另一个 server 块**的日志，里面 `printer-D9NIOcTa` 命中数为 0——两个文件都不是判据，`oa.xinke518.com.access.log` 才是。教训：查生产静态资源 404 先看对应域名的 nginx access log，别只看应用日志，更别 grep 错 server 块。

同段日志里另有两条与本故障无关但值得记的事实：

- 12-11 19:33:56 有一批旧 hash 404（`/assets/index-MRbt5W5E.js`、`/assets/index-ilekPTER.css`、`/assets/FundsAccounts-D898M9z2.js`），说明当时有浏览器持有旧 `index.html` 缓存。
- 该时段 `request completed` 计数：`index-CC_lThvz.js` 10 次、`index-BraZrdzq.css` 6 次、`PayrollPanel-A0GWOHHg.js` 4 次、`printer-D9NIOcTa.js` 3 次（即那 3 次探针 404）。

### 2.5.1 附带发现：SPA fallback 让扫描器路径返回 200

同一段日志里，12-11 23:42–23:44 有大量路径扫描（`/pathscan-*.env`、`/.rclone.conf`、`/.credentials`、`/.aws/config`、`/.docker/config.json` 等），全部返回 **200**。

原因是 `server/static.mjs:55`：非 `assets/` 下、且文件不存在的路径会 fallback 到 `index.html` 返回 200——这是 SPA 前端路由的命脉（注释 `:13-14` 明确说明），返回的是 `index.html` 内容，**不泄露被探测的文件本身**。但对扫描器而言，200 会被误判为「路径存在」，可能招来后续更深入的探测。

与本次故障无关，仅作记录。若要收敛，可考虑对明显非前端路由的路径（如以 `.env`、`.config` 结尾）直接 404，但那属于另一个议题。

### 2.6 根因

不是部署脚本的问题。`scripts/deploy-production.ps1` 走整目录：

- `:107` `Copy-Item ... 'dist' ... -Recurse -Force`
- `:129` `& scp -r (Join-Path $runtimeDir 'dist') "${Target}:$releaseDir/"`
- `:198` `cp -a "$release_dir/dist/." "$current_dir/dist/"`

整目录 scp 不会漏单文件。而生产 `dist/assets` 里的文件属主与时间分成两组：

| 属主 | 时间 | 文件（附字节数） |
|---|---|---|
| `501:root` | 12-11 19:30 | `FundsAccounts-C34CXKLR.js`(57882)、`FundsAccounts-DpCdjX20.css`(8907)、`InventoryPanel-B-nw9MrA.js`(162397)、`InvoiceLedger-C1n3b4Yx.js`(36594)、`PayrollPanel-A0GWOHHg.js`(32638)、`index-BraZrdzq.css`(178272)、`index-CC_lThvz.js`(498215) —— **7 个** |
| `xinke-email` | 12-11 10:35 | `InventoryPanel-CqAnmAI-.css`(4912)、`PayrollPanel-CyHgEhQW.css`(7711)、`exceljs.min-CIthcCNI.js`(936989)(+map)、`react-vendor-BoyhPyfY.js`(221994)(+map)、`xinke-logo-transparent-BhGZWNLp.png`(67314) —— **6 个** |

这 7 个 `501:root` 文件的字节数与本地 `dist/assets/` 同名文件**逐一相同**（已核对），内容也对得上（第 4.1 节 sha256）。说明传的是同一批产物，只是漏了 printer 这一个。

**结论：19:30 那次是一次绕过脚本的手工上传，只传了 7 个文件，漏掉了 320 字节的 printer chunk。** 属主 `501` 是 macOS 首个普通用户 uid（本地 `wangke` 的 uid），是手工 `scp` 留下的痕迹。

## 3. 后端代码比对

### 3.1 `server/` 逐文件 sha256

70 个 `.mjs` 文件中 **68 个与本地 HEAD 完全一致**，仅 2 个不同：

| 文件 | 本地 HEAD | 生产 | 差异原因 |
|---|---|---|---|
| `server/inventory.mjs` | `c29e64b0…` | `c29e64b0…` | **HEAD 版本与生产一致**；本地工作区有未提交改动（`754bad58…`） |
| `server/invoice-registry.mjs` | `505e29f2…` | `505e29f2…` | 同上（本地工作区 `ebe6f44c…`） |

即：**生产跑的就是本地 HEAD 的后端代码**，差异来自本地工作区里尚未提交的改动。

### 3.2 `server.mjs`

- 本地 HEAD：`b24c741a210076965c0fea8248fc656ae436be3dad6f18b018800654422a1bb4`
- 生产：`b24c741a210076965c0fea8248fc656ae436be3dad6f18b018800654422a1bb4`
- 本地工作区：`c3f66a52d86f9d79ff2dbea49a881614a9ef5c76c69154744d5277a2ca088844`（有未提交改动）

**逐字节一致（HEAD 版本）。**

### 3.3 `shared/`、`package.json`、`package-lock.json`

- `shared/` 18 个文件清单完全相同。
- `package.json` sha256 `aebead3d…`、`package-lock.json` `624bb352…`，两端一致。
- 生产 Node 版本 `v22.22.1`，服务 `active`，`ActiveEnterTimestamp` = `Fri 2026-12-11 10:35:35 CST`。

## 4. 前端产物比对

### 4.1 文件差集

- 本地 `dist`：22 个文件 = 14 个非 map（13 个 assets + `index.html`）+ 8 个 `.map`
- 生产 `dist`：15 个文件 = 13 个非 map（12 个 assets + `index.html`）+ 2 个 `.map`

`comm -23` 求出的完整差集共 **7 个文件**（1 个 js + 6 个 map）。其中 13 个非 map 文件与生产 sha256 逐一相同：

| 生产缺的文件 | 性质 |
|---|---|
| `assets/printer-D9NIOcTa.js` | **★ 实际故障**（见第 2 节） |
| 6 个 `assets/*.js.map` | 无影响：`.map` 被 `server/static.mjs:43` 一律 404，见 4.2 |

### 4.2 `.map` 在生产上根本不会外发，缺失完全无影响

`server/static.mjs` 的静态服务有明确判定顺序（该文件 `:6-19` 的注释写明了设计意图），其中第 2 条：

```js
// :43-46
if (extname(filePath).toLowerCase() === ".map") {
  send(res, 404, { error: "Not found" });
  return;
}
```

**`.map` 扩展名一律 404，排在「文件是否存在」之前。** 注释解释了为什么必须这样：`.map` 一旦被构建产出，它就是 `assets/` 下真实存在的文件，靠「文件不存在才 404」拦不住，会把压缩前源码公开出去。

所以：

- 生产上 `.map` 在不在磁盘上，**对任何 HTTP 请求者都不可见**，都是 404。
- 12-11 19:33:56 日志里那批 `.map` 404（`index-CC_lThvz.js.map`、`react-vendor-BoyhPyfY.js.map`、`exceljs.min-CIthcCNI.js.map`），是服务端主动拒绝，**不是文件缺失**。
- 反过来，生产磁盘上保留的 2 个 map 与本地同哈希，只是因为 vendor chunk 内容没变、hash 相同，不是特意保留的。

生产 `index.html` 只加载：

```html
<script type="module" crossorigin src="/assets/index-CC_lThvz.js"></script>
<link rel="modulepreload" crossorigin href="/assets/react-vendor-BoyhPyfY.js">
<link rel="stylesheet" crossorigin href="/assets/index-BraZrdzq.css">
```

**结论：第 8 节里「补齐 .map」这条建议没有实际价值，可以删掉。**

### 4.3 sourcemap 堆栈还原是一条建好但没接线的能力

这一节与 4.2 是两件不同的事：

- **4.2** 说的是 `.map` 不对外发（`server/static.mjs:43` 主动 404），这是**安全设计**。
- **4.3** 说的是**服务端自己读 `.map` 来还原堆栈**的能力，与对外发不发无关。

现状：

- `server/sourcemaps.mjs` **未被任何文件 import**（`grep` 全仓 `server.mjs`、`server/`、`shared/` 零命中）。
- 本地 `var/sourcemaps/` 目录不存在。
- `scripts/archive-sourcemaps.mjs` 只挂在 `package.json:17` 的 `build:archive-maps` 脚本上，从未执行过。

也就是说，设计上是「构建时把 map 归档到仓库外 → 服务端从归档目录读 map 还原堆栈」，两半都写好了，但没接上。**与本次故障无关，是另一件待办。**

## 5. 「版本落后」的正确口径

生产部署的是 `1c5ebf1`（12-11 10:26）。本地 HEAD 是 `7f590bb`，之间 **15 个提交**：

| 提交 | 时间 | 性质 |
|---|---|---|
| `7f590bb` | 17:00 | docs |
| `7a52eec` | 15:35 | docs |
| `ce65ac8` | 15:35 | docs |
| `53f5288` | 15:35 | docs |
| `537edfd` | 15:29 | docs |
| `899688e` | 15:27 | docs |
| `a144f31` | 15:20 | docs |
| `b438a10` | 15:07 | docs |
| `7584440` | 15:07 | docs |
| `41ef845` | 11:41 | docs |
| `1d1843f` | 11:35 | **fix(mobile)** |
| `8428449` | 11:04 | docs |
| `e10711c` | 10:56 | **fix(dashboard)** |
| `832ddb1` | 10:55 | **fix(dashboard)** |
| `994c94e` | 10:34 | docs |

`git diff --stat 1c5ebf1..HEAD -- server/ shared/ server.mjs package.json` **输出为空**——15 个提交里后端一行没动。

改动只涉及 `docs/` 与 `src/`：

```
M docs/archive/README.md
A docs/archive/acceptance/e2e-failure-attribution-2026-12-11.md
M docs/archive/acceptance/json-equality-and-payroll-history-2026-12-11.md
M docs/current-state.md
M docs/tests-registry.md
M src/components/AuditLogPanel.tsx
M src/components/DashboardOperatingSummary.tsx
M src/components/ModulePages.tsx
M src/components/OverviewPage.tsx
M src/components/pages/DashboardView.tsx
M src/mobile-overrides.css
A src/services/dashboardOperating.ts
M src/services/dashboardSummary.ts
M src/services/formatters.ts
M src/services/profitAnalysis.ts
A tests/unit/clientSortFallbacks.spec.ts
A tests/unit/dashboardLatestClients.spec.ts
A tests/unit/dashboardOperating.spec.ts
A tests/unit/dashboardOperatingSummaryPermissions.spec.tsx
```

### 5.1 这三个 fix 已经在生产上了

本地 `dist` 构建于 12-11 19:18，晚于全部 15 个提交，且已包含它们的产物：

| 提交 | 验证方式 | 结果 |
|---|---|---|
| `832ddb1` 客户排序兜底 | `grep -c "NEGATIVE_INFINITY" dist/assets/index-CC_lThvz.js` | 2 次命中 |
| `e10711c` 经营收支按权限收敛 | `grep -c "统计不完整" dist/assets/index-CC_lThvz.js` | 1 次命中 |
| `1d1843f` 审计日志占位文案 | 新文案「搜索时间、操作人或内容」1 次命中；旧文案「输入时间、操作人、动作或类型关键字」0 次 | 已是新版 |

生产 `index-CC_lThvz.js` 与本地 sha256 相同（`41b37627…`），所以**这三个 fix 的生产前端产物已经就位**。

### 5.2 修正一个先前的误判

先前记录里「生产落后本地多个模块，`server/` 48 个 `.mjs` vs 本地 55 个」**已不成立**——那是 12-07 快照时期的数字。当前两端都是 **70 个** `.mjs`。

## 6. 本地未提交改动（部署前需先处理）

```
 M server.mjs
 M server/inventory.mjs
 M server/invoice-registry.mjs
 M src/components/CustomerRefundManagement.tsx
 M tests/e2e/cost-payments.spec.ts
 M tests/e2e/customer-returns.spec.ts
 M tests/e2e/inventory.spec.ts
 M tests/e2e/invoice-allocation.spec.ts
 M tests/e2e/mobile-layout.spec.ts
 M tests/e2e/purchaseProductPicker.spec.ts
 M tests/e2e/purchaseSources.spec.ts
 M tests/e2e/supplierSettlementTabs.spec.ts
 M tests/unit/inventoryPermissions.spec.ts
```

其中后端改动（`server.mjs` +3 行、`server/inventory.mjs` +9 行、`server/invoice-registry.mjs` +18 行）是一组关联修复：

1. **`server/inventory.mjs`**：`protectInventorySync` 的 `comparable` 增加 `comparableAttachment`，附件只比 `id` 与 `url`。原因写在注释里：`mime`/`size` 是浏览器端 `normalizeAttachments` 补出来的展示字段，服务端 `paymentAttachments` 落库只保留 `{id,name,url}`，逐字段比较会把同一附件判成改动。
2. **`server/invoice-registry.mjs`**：新增导出 `syncLegacyRecordNumbers(payload)`，把 `assignRecordNumbers` 写库时补发的 `recordNumber` 同步到 `legacyEntries`，只在两边都存在的同一条目上同步，不覆盖业务内容。
3. **`server.mjs`**：import 该函数，并在 `writeState` 的两个分支（SQLite 与内存）各调用一次。

**这三处尚未提交、也未部署。** 生产当前是 HEAD 版本，不含这些修复。

## 7. 生产机其它事实

- `/home/xinke-oa/current` **不是 git 仓库**（`git rev-parse HEAD` 失败），无法从机器上直接读出部署的提交号。
- 备份目录 `/home/xinke-oa/deploy-backups/` 有大量历史快照，最近三个：`20261211-1934`（含 `dist-old` 与 `server.tar.gz`）、`20261211-1932`（空）、`20261211-dist-sync`。
- `20261211-1934/dist-old/assets/` 里有旧版 `printer-YUjRRudJ.js`（引用 `./index-MRbt5W5E.js`），证明**上一个版本是带 printer chunk 的**，是这次上传把它弄丢了。
- 遥测：`/home/xinke-oa/current/var/telemetry/` 只有 `2026-12-11.jsonl`（88172 字节，最后写入 18:52），`grep 'printer|chunk|Importing a module|Failed to fetch dynamically'` **零命中**。心跳条目最后到 `2026-12-11T10:52:33Z`。

## 8. 建议处置

按影响面从小到大：

1. **立即补文件**（唯一实际故障，无副作用）——**已于 2026-12-12 11:54 执行**，但方式与本节的初版建议不同：没有从本地 `dist/` scp，而是从生产自己的备份 `deploy-backups/20261211-1934/dist-old/assets/printer-YUjRRudJ.js` 取同版本产物、只把 import 路径改成当前主 chunk `index-CC_lThvz.js` 后补入，避免跨构建哈希不匹配。落盘后 320 字节、`a8ebfc35…`，与本地构建产物逐字一致。静态资源，未重启服务。完整记录见 [printer-chunk-missing-2026-12-12.md](printer-chunk-missing-2026-12-12.md)。

2. **未提交的后端修复单独走流程**：这三处改动需要先提交、跑 `npm run gate`、在 232 验证，再决定是否上生产——不要与本次补文件混在一起。**现状**：`1c5ebf1..HEAD` 的后端差异为空（见第 3 节），本节初稿写作时提到的「未提交后端修复」已在后续提交中落地或撤回，部署前需按第 6 节重新核一遍工作区。

3. **给部署加护栏**（后续）：`scripts/deploy-production.ps1` 是整目录上传，本身不会漏文件；问题出在手工上传。可考虑在上传后加一步校验——把 `dist` 的 sha256 清单与远端对比，不一致则中止。

4. **查真实用户影响面**（后续）：本次只确认了 `112.86.94.120` 一名用户。若要评估完整影响面，用 `grep 'printer-D9NIOcTa' /var/log/nginx/oa.xinke518.com.access.log*` 按 IP 汇总即可；注意日志轮转只保留有限天数。

> 原「补齐 `.map`」一条已删除：`.map` 被 `server/static.mjs:43` 一律 404，传上去也不会外发，见 4.2。
