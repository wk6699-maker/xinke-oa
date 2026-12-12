# 生产缺 printer chunk 致进销存与工资管理加载失败

## 问题

阿里云生产 `https://oa.xinke518.com/` 的**进销存管理**与**工资管理**两个页面打开即显示「加载失败，请刷新页面后重试」，刷新无效。

两个页面都是按需加载的模块，由 `src/components/DeferredModule.tsx` 包裹：懒加载 chunk 加载失败时，错误边界在 `:15` 渲染 `{name}加载失败，请刷新页面后重试。`——线上看到的那句提示就是它。

真实用户从 2026-12-12 06:05:42 起反复踩到，详见「验证」节。

## 原因

生产 `/home/xinke-oa/current/dist/assets` 缺 `printer-D9NIOcTa.js`（320 字节）。

`PayrollPanel.tsx:5` 与 `InventoryPanel.tsx:16` 都从 `lucide-react` 静态引入 `Printer` 图标，Vite 把它单独切成一个 chunk，于是**两个面板 chunk 都静态 import 这个 320 字节的文件**。它 404，整个面板 chunk 就无法求值，页面落到错误边界——影响的是整个页面，不只是打印按钮。

成因是**一次绕过部署脚本的手工 scp**，与代码、构建都无关：

- 那批文件的属主是 `501:root`，本机 UID 501 在远端没有对应用户，是 scp 留下的痕迹；目录 `..` 属主仍是 `xinke-email:xinke-email`。
- 时间戳统一为 `Dec 11 19:30`，共 **7 个**文件（`FundsAccounts-C34CXKLR.js`、`FundsAccounts-DpCdjX20.css`、`InventoryPanel-B-nw9MrA.js`、`InvoiceLedger-C1n3b4Yx.js`、`PayrollPanel-A0GWOHHg.js`、`index-BraZrdzq.css`、`index-CC_lThvz.js`），`printer-D9NIOcTa.js` 不在其中。
- `scripts/deploy-production.ps1:129` 是 `& scp -r (Join-Path $runtimeDir 'dist') "${Target}:$releaseDir/"`，整目录上传，走脚本不可能漏单个文件。

同一批还漏了 6 个 `.map`，但那是无害的：`server/static.mjs:43-46` 对 `.map` 扩展名一律返回 404（排在「文件是否存在」之前，防止压缩前源码外发），磁盘上有没有都不可见。

## 修复

从生产自己的备份取同版本产物，只改 import 路径后补入——不从本地构建拷，避免跨构建哈希不匹配。

| 项 | 内容 |
| --- | --- |
| 目标 | `/home/xinke-oa/current/dist/assets/printer-D9NIOcTa.js` |
| 来源 | `deploy-backups/20261211-1934/dist-old/assets/printer-YUjRRudJ.js`，把其中的 `import ... from "./index-MRbt5W5E.js"` 改为 `./index-CC_lThvz.js` |
| 大小 / 哈希 | 320 字节，`a8ebfc35f75e7024f0808bc5ffa4ea86ea8e6e9272e2207d3aa833aa31fb8c4c`（与本地构建产物逐字一致） |
| 属主 / 权限 | `xinke-email:xinke-email`，644（与服务运行身份一致） |
| 落盘时间 | 2026-12-12 11:54:55 |
| 目录文件数 | 14 → 15 |
| 临时目录 | `/tmp/printer-fix` 已删除 |

服务未重启：`ActiveEnterTimestamp=Fri 2026-12-11 10:35:35 CST`，PID 309564 全程不变。静态文件按请求读取，无需重启。

## 验证

### 修复前：真实用户确实踩到（nginx access log）

判据在 `/var/log/nginx/oa.xinke518.com.access.log`。注意 `/var/log/nginx/access.log` 是**另一个 server 块**的日志，里面 `printer-D9NIOcTa` 命中数为 0——只看它会得出「没有真实用户」的错误结论（本次勘察中确实先踩了这个坑）。

| 客户端 | 身份 | printer 请求 |
| --- | --- | --- |
| `112.86.94.120` | 华为手机（`ICL-AL10`，HarmonyOS 12，`HuaweiBrowser/17.10.3.302`） | **404 × 17** |
| `106.125.211.127` | 本次勘察的探针（Mac Chrome 158 / curl 8.7.1） | 404 × 7，修复后 200 × 1 |
| `39.104.116.114` | 生产机本地 curl 8.18.0 | 200 × 1（修复后） |

真实用户的 17 次 404 分布在两段，中间隔了一次重新登录：

- `06:05:42` 至 `06:07:54` 共 15 次
- `09:50:48`、`09:50:51` 共 2 次

行为链还原（同 IP 当日 244 个请求，`POST /api/auth/login` 200 共 5 次：05:57:08、05:57:23、06:07:46、09:50:15、09:50:32）：

`06:05:40 GET /api/state` → `06:05:42 GET /assets/InventoryPanel-B-nw9MrA.js` **200** → 紧随 `printer-D9NIOcTa.js` **404** → 之后进入「反复 `GET /` + `POST /api/telemetry` + printer 404」的刷新重试循环 → `06:07:46` 重新登录后再试 → `09:50` 又登录重试两次 → 最后活动 `09:51:52`。

面板 chunk 本身是 200，只有它静态依赖的 printer 是 404——这正是「页面骨架在、内容整块报错」的现场。

### 修复前：前端遥测佐证

`/home/xinke-oa/current/var/telemetry/` 下两份文件（`2026-12-11.jsonl`、`2026-12-12.jsonl`）共 29 条 error 事件，其中 **18 条**是同一故障：

```
message: Failed to fetch dynamically imported module: https://oa.xinke518.com/assets/InventoryPanel-B-nw9MrA.js
source:  errorBoundary
meta:    {component: "Lazy", boundary: "error-boundary"}
buildId: 7f590bb
```

时间从 `2026-12-11T22:05:42.812Z` 到 `2026-12-12T03:23:11.901Z`（UTC，+8 即本地 06:05–11:23），与 nginx 的 17 次 404 逐条对得上（第 18 条是 11:23 我自己探针触发的）。其余 7 条是 12-11 的 HTTP 401/403，与本故障无关；另有 1 条 12-12 03:56 的 `removeChild` 报错来自勘察时强删遮罩，也不相关。

`buildId` 记的是 `7f590bb`（`vite.config.ts:21` 取 `git rev-parse --short HEAD`，构建时注入），说明前端产物构建于该提交；生产 `server/` 代码与 `1c5ebf1` 一致——两者不矛盾，因为 `1c5ebf1..7f590bb` 之间的提交没有动过 `server/`。

### 修复后：三层验证

**① 文件层**：`dist/assets` 由 14 个文件变为 15 个，`sha256sum` 与本地构建产物完全一致。

**② HTTP 层**：本地回环 `curl http://127.0.0.1:8787/assets/printer-D9NIOcTa.js` → `200 text/javascript; charset=utf-8 320`；公网域名同样 200。响应头从错误处理程序兜底的 `application/json` 变为 `public, max-age=31536000, immutable`，与其它静态资源一致。`index.html` 引用的 13 个资源现全部 200：

```
printer-D9NIOcTa.js             200  320      ← 本次补入
index-CC_lThvz.js               200  498215
react-vendor-BoyhPyfY.js        200  221994
FundsAccounts-C34CXKLR.js       200  57882
InventoryPanel-B-nw9MrA.js      200  162397
InvoiceLedger-C1n3b4Yx.js       200  36594
PayrollPanel-A0GWOHHg.js        200  32638
exceljs.min-CIthcCNI.js         200  936989
index-BraZrdzq.css              200  178272
FundsAccounts-DpCdjX20.css      200  8907
InventoryPanel-CqAnmAI-.css     200  4912
PayrollPanel-CyHgEhQW.css       200  7711
xinke-logo-transparent-*.png    200  67314
```

**③ 浏览器层**（真实 Chromium 访问 `https://oa.xinke518.com/`，登录后逐页核对）：

- 工资管理：正常渲染，表格、筛选、「登记工资」按钮齐全，无错误提示。
- 进销存管理：统计概览正常（商品种类 147、供应商 79、库存数量 650、库存价值 54436.30）。
- 商品出库：13 行单据正常，**12 个 printer 图标真实渲染**（16×16，所属按钮 `aria-label="打印 / 导出 PDF"`），`role="alert"` 数量为 0。
- 模块本身：`import("/assets/printer-D9NIOcTa.js")` 返回的 `P` 是有效的 React `forwardRef`（`$$typeof: Symbol(react.forward_ref)`，`render` 是函数），图标含 `M6 18H4…`、`M6 9V3…`、`<rect x=6 y=14>` 三条真实图形。

**修复后回归**：`journalctl -u xinke-oa --since '2026-12-12 11:50'` 中该路径自 `11:54:59` 起全部 200（11:54:59 ×3、11:55:03、11:55:16、11:59:46），nginx 侧 11:55 之后 **0 次 404**。

## 未做的事

- **没有重启服务、没有重新部署**。修复只是往静态目录补一个文件，`server/` 与 `dist/index.html` 均未改动。
- **没有在 232 上复现**。故障在生产产物层面（缺文件），与运行环境无关；232 上的代码树完整，无对应路径可复现。
- **没有改部署脚本**。`scripts/deploy-production.ps1` 本来就是整目录上传，问题出在没走脚本。若要防再犯，方向是让手工上传不可能发生（例如只允许通过脚本发布），而不是改脚本。

用户侧无需操作：404 响应是 `cache-control: no-store`，浏览器不会缓存它；其余资源是 immutable 且内容未变。已打开旧页面的用户刷新一次即可，不必清缓存。
