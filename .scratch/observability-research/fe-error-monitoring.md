# 前端运行时错误监控与排错方案调研（xinke-OA）

> 调研日期：2026-12-08。所有结论尽量追溯到一手来源（GitHub 仓库文件、官方文档、npm/bundlephobia、MDN/caniuse）。
> 无法从一手来源确证的，明确标注「未获一手确证」。
>
> 触发背景：生产环境财务人员反馈「录入表单过程中页面卡死、无响应，只能关掉重开」。
> 当前项目前端 **0 处** `window.onerror` / `unhandledrejection` / Sentry SDK / `console.error`；
> 唯一错误边界 `src/components/DeferredModule.tsx` 只包 4 个懒加载页面，class 组件的
> `getDerivedStateFromError` 返回 `{failed:true}`，失败渲染 `role="alert"` 的「{name}加载失败，请刷新页面后重试。」
> 技术栈：React 19.1 + Vite 7 + TS 5.9(strict)，Node ESM 后端（systemd + nginx），MySQL 单表 `app_state`。

---

## 0. 结论速览

| 方案 | 许可 | 自建资源 | React 19 | Session Replay | 长任务检测 | 单机 VPS 可行性 |
|---|---|---|---|---|---|---|
| Sentry self-hosted | FSL-1.1-Apache-2.0 | 4C/16GB RAM+16GB swap/20GB 盘，需 Docker Compose | ✅ 官方 `reactErrorHandler` | ✅ 内置 | ✅ BrowserTracing 采 long task | ❌ 资源不现实 |
| Sentry SaaS | 商业（免费 Developer 档） | 无需自建 | ✅ | ✅（默认全遮蔽） | ✅ | ✅ 但数据出境 |
| GlitchTip | MIT | README 称「as little as 512MB RAM」+ Postgres | ✅ 兼容 Sentry SDK | ❌ 代码库无 replay 模块 | 部分（有 performance app） | ✅ |
| Highlight.io | 分目录：Apache-2.0 + enterprise | README 建议 8GB RAM/4C/64GB 盘，Docker | 未一手确证 | ✅ | 未一手确证 | ⚠️ 官网已并入 LaunchDarkly |
| OpenReplay | AGPLv3（ee/ 商业） | README：2 vCPU/8GB RAM/50GB 盘单 VM | 未一手确证 | ✅ | 未一手确证 | ✅ 但 AGPL |
| rrweb（自拼） | MIT | 无服务端 | 无关 | ✅ 录制端 | 需自己写 | ✅ 但要自建存储+回放 UI |
| 纯自研 | 自有 | 复用现有 Node 后端 | ✅ `createRoot` error hooks | ❌ | ✅ 自己写 PerformanceObserver | ✅ 成本最低 |

**一句话**：这个项目（单机 VPS、1-2 人、财务数据敏感、无 Docker 编排经验）应当 **先自研轻量采集层**（错误 + 长任务 + 卡死心跳），**不建议**上 Sentry self-hosted；如果要开箱即用的 UI，选 **GlitchTip 自建**（MIT、512MB 起、兼容 Sentry SDK），SaaS 只作为临时对照手段。

---

## 1. Sentry

### 1.1 开源协议：FSL，不是 BSL

`getsentry/sentry` 仓库的 LICENSE 为 **Functional Source License 1.1**（SPDX：`FSL-1.1-Apache-2.0`，GitHub API 的 license 字段显示 `NOASSERTION` 是因为该标识未收录）。

原文关键条款（https://github.com/getsentry/sentry/blob/master/LICENSE.md）：

- 「A Permitted Purpose is any purpose other than a Competing Use.」
- 「A Competing Use means making the Software available to others in a commercial product or service that: 1. substitutes for the Software; 2. substitutes for any other product or service we offer using the Software that exists as of the date we make the Software available; or 3. offers the same or substantially similar functionality as the Software.」
- 「Grant of Future License … effective on the second anniversary of the date we make the Software available」→ 满两年自动转 **Apache License 2.0**。

**对本项目**：内部 OA 自用属于 Permitted Purpose（不对外提供监控服务、不构成 Competing Use），可以合法使用。注意这不是 OSI 意义上的开源许可，公司合规若要求「仅 OSI 许可」需另议。

### 1.2 自建资源要求：单机 VPS 基本不可行

https://develop.sentry.dev/self-hosted/（页面标注 Last updated: November 9, 2026）：

- 依赖 **Docker 19.03.6+** 与 **Docker Compose 2.32.2+**，用官方 `install.sh` 拉起一整套容器。
- 最低配置：**4 CPU 核、16 GB RAM + 16 GB swap、20 GB 空闲磁盘**；官方建议 **32 GB RAM**。
- ClickHouse 26.6+ 的 x86-64 镜像要求 CPU 支持 **x86-64-v3（含 AVX2）**，老 VPS 直接跑不起来。
- 文档自述：「Self-hosted Sentry relies heavily on disk I/O because it runs databases, message brokers, and other services on a single machine.」

**对本项目**：一台跑 OA + MySQL 的单机 VPS 再塞 16GB 常驻的 Sentry，等于给财务系统加一个随时 OOM 的邻居。**不推荐**。

### 1.3 React 19 支持

https://docs.sentry.io/platforms/javascript/guides/react/ 有专门章节「Capture React Errors (React 19+)」：

> React 19 introduced error hooks that integrate directly with Sentry. Configure `createRoot` or `hydrateRoot` with error handlers using `reactErrorHandler` for comprehensive error capture.

即 `createRoot(container, reactErrorHandler())`。React 19 的三个钩子见第 6 节。

### 1.4 体积

bundlephobia（2026-12-08 查询 https://bundlephobia.com/package/@sentry/browser@11.24.0）：

- `@sentry/browser@11.24.0`：**size 434,774 B / gzip 145,241 B（≈142 KB gzip）**，deps=6。
- 依赖构成里 `@sentry/replay` 占 257,712 B、`@sentry/feedback` 占 110,731 B —— **session replay 与 feedback 已打进主包**，即便不用也会被 tree-shaking 部分保留（视 import 方式而定）。

对比：`rrweb@2.4.0` 269,196 B / gzip 82,043 B（≈80 KB gzip）。

### 1.5 Source map 上传

https://docs.sentry.io/platforms/javascript/sourcemaps/uploading/vite/：

- 用 `@sentry/bundler-plugins/vite` 的 `sentryVitePlugin({ org, project, authToken })`，或 `npx @sentry/wizard@latest -i sourcemaps`。
- 「You don't need to turn on source maps. When `build.sourcemap` isn't set, the plugin turns on hidden source maps, uploads them to Sentry, and removes them from the build output.」
- `authToken` 通过 `SENTRY_AUTH_TOKEN` 环境变量或 `.env.sentry-build-plugin`（须 gitignore）。
- 「Plugin Order Matters」：Sentry 插件必须放在 plugins 数组最后。

**注意**：上传 source map 等于把完整源码交给托管方。自建可控，SaaS 则是把财务系统的业务逻辑外泄，这一点对本项目是硬约束。

### 1.6 长任务与性能采集（第 6 问的核心）

https://docs.sentry.io/platforms/javascript/tracing/instrumentation/automatic-instrumentation/ 明确列出 BrowserTracing 的采集项：

| 类别 | 内容 |
|---|---|
| Page Loads | LCP、CLS、TTFB |
| Navigations | 客户端路由切换 |
| HTTP requests | 所有 fetch/XHR 的耗时、状态码、URL |
| Responsiveness | Interaction to Next Paint (INP) |
| **Long tasks** | **Main thread blocking > 50ms — Duration, attribution** |

即 Sentry 原生覆盖「主线程长任务」，这正是本 bug 需要的能力。

### 1.7 定价（SaaS）

https://docs.sentry.io/pricing/：

- 免费 **Developer** 计划，预设量：**50k errors / 5GB logs / 5GB application metrics / 5M spans / 50 replays / 1 uptime monitor / 1 cron monitor / 1GB attachments**。
- Team/Business 按量计费，errors >50k–100k 区间 Team Reserved **$0.00029/条**、Business Reserved $0.00089/条。
- 14 天 Business 全量试用。

**数据出境**：https://docs.sentry.io/organization/data-storage-location/ —— 存储区域只有 **US（Iowa）** 与 **EU（Frankfurt）** 两个选项，且「once selected, your data storage location can't be changed. The only way to switch it is by creating a new organization.」

---

## 2. GlitchTip

### 2.1 定位与兼容性

https://gitlab.com/glitchtip/glitchtip-backend/-/blob/master/README.md 原文：

> GlitchTip is an open source, **Sentry API compatible** error tracking platform. It is a **partial fork/mostly re-implementation** of Sentry's open source codebase before it went proprietary.

> A modern development environment with Python 3, Django 6, async, and types. … Simplicity over features. We use Postgres to store error data.

> Lightweight - GlitchTip runs with as little as **512MB of ram**. We use PostgreSQL. Valkey is optional improved performance.

> Respects your privacy. No massive JS bundles. No invasive tracking. No third party spying. … **Self hosted GlitchTip will never report home.**

> With our **MIT license**, you can use it for anything you'd like and even sell it.

**结论**：兼容 Sentry SDK 意味着前端可以先用 `@sentry/browser` 埋点，将来换后端不用改代码（这是关键的**可逆性**优势）。

### 2.2 资源要求

- README：512MB RAM 起，PostgreSQL 必需，Valkey 可选。
- 官方文档侧栏（https://glitchtip.com/documentation）列出：Error tracking SDK integration、Performance monitoring、Uptime monitoring、Logs、Integrations、MCP (AI integration)、CLI (beta)、Self-hosting Installation guide、HIPAA compliance。
- **注意**：glitchtip.com 的文档页是 Angular 客户端渲染，`web_fetch` 只能拿到导航壳；`/documentation/faq`、`/documentation/error-tracking/sdk-integration`、`/documentation/feature-guides/performance` 均 404。因此**具体功能细节未能逐条从官方文档正文确证**。

### 2.3 功能缺口：没有 session replay（有代码级一手证据）

查询 GitLab API 的仓库目录 `apps/`（https://gitlab.com/api/v4/projects/glitchtip%2Fglitchtip-backend/repository/tree?path=apps），实际存在的模块为：

```
alerts, api_tokens, difs, environments, event_ingest, files, importer, issue_events,
logs, mcp, oauth, observability, organizations_ext, performance, projects, releases,
shared, sourcecode, stats, stripe, symbolication, teams, uptime, users, wizard
```

**没有 replay / session-replay 模块**。→ 「GlitchTip 不做 session replay」这一点由仓库结构直接确证（比文档更硬）。

另有 `apps/difs`（Debug Information Files）与 `apps/symbolication`，包含 `stacktrace_processor.py`、`proguard.py`，说明**支持 source map / 符号化**，可把压缩后的堆栈还原成源码位置。

### 2.4 对本项目的意义

- MIT 许可、512MB 起、纯 Django + Postgres，是**唯一一个能在现有 VPS 上真正跑起来**的成熟方案。
- 但它是「错误跟踪」，不含 replay、不含前端长任务采集（长任务要靠 Sentry SDK 的 tracing 采集后上报，GlitchTip 是否解析 long task span **未获一手确证**）。

---

## 3. Highlight.io

### 3.1 许可

https://github.com/highlight/highlight/blob/main/LICENSE 首行 `Copyright (c) 2020-2023 Highlight Inc.`，采用**目录级分许可**：`highlight.io/` 与 `enterprise/` 各自 LICENSE，其余目录 Apache 2.0。

### 3.2 自建资源

README（https://github.com/highlight/highlight）Hobby self-hosted 用 Docker 一行部署，原文建议：

> we recommend at least **8GB of RAM, 4 CPUs, and 64 GB of disk space**

功能定位：Session Replay + Error Monitoring + Logging + Traces。

### 3.3 现状警告：官网已并入 LaunchDarkly

- `api.github.com/repos/highlight/highlight`：`archived=false`、`pushed_at=2026-10-23T23:31:08Z`、`stars=9398`（仓库仍活跃）。
- 但 `curl -sI https://www.highlight.io/` 与 `https://highlight.io/` 均返回 **HTTP/2 308** → `location: https://launchdarkly.com/`（`server: Vercel`，`refresh: 0;url=https://launchdarkly.com/`）。
- `blog.highlight.io` fetch failed；`launchdarkly.com/press/highlight-io/` 与 `/blog/highlight-io-joins-launchdarkly/` 均 404。→ **收购公告本身未获一手确证**，只能确证「官网域名已跳转到 LaunchDarkly」。

**对本项目**：产品重心已转移，把财务系统的监控押在一个刚被收编的项目上，风险偏高。

---

## 4. OpenReplay

### 4.1 许可

https://github.com/openreplay/openreplay 为 monorepo 多许可：主体 **AGPLv3**，部分目录 MIT，`ee/` 为商业许可。

**AGPL 的实际影响**：自用（不分发）没有触发网络条款的风险，但如果 OA 将来对外交付/私有化部署给客户，AGPL 的传染性需要法务确认。这一点对小团队是隐性成本。

### 4.2 自建资源

README 原文：

> All you need is a **single VM on a baseline of 2 vCPUs, 8 GB of RAM, and 50 GB of storage**

支持 AWS/GCP/Azure/Scaleway/OVHcloud/Kubernetes(Helm)/Docker/Ubuntu bare metal/from source。
（`docs.openreplay.com/en/deployment/deploy-docker/` 正文为客户端渲染，抓取为空，仅确认该页存在、文档版本 v1.28.0。）

### 4.3 隐私配置

- 采集期脱敏：https://docs.openreplay.com/en/sdk/sanitize-data/ —— 可按 CSS selector mask、redact inputs、sanitize network payload。
- 私有模式：https://docs.openreplay.com/en/sdk/private-mode/ —— 默认遮蔽**所有文本与输入**。

### 4.4 对本项目

2 vCPU/8GB 对单机 VPS 仍然偏重，且是「重放优先」的产品，对「卡死」的诊断帮助有限（卡死时它自己也在主线程上，录不到东西）。

---

## 5. 轻量级替代

### 5.1 只装 `@sentry/browser`（不装 `@sentry/react`）

- `@sentry/react` 主要提供 `ErrorBoundary` 组件与 `reactErrorHandler`；React 19 已经有原生 error hooks，**这个包可以不要**。
- 但 `@sentry/browser` 本体就是 142 KB gzip，且 replay/feedback 已在依赖树里。
- 若目标只是「抓错误」，用不到 5 KB 自研代码即可覆盖，见 5.4。

### 5.2 rrweb（session replay 库）

https://github.com/rrweb-io/rrweb ，npm `rrweb@2.4.0`：unpackedSize 6717 KB，bundlephobia gzip 82,043 B（≈80 KB）。更细的 `@rrweb/record@2.4.0` unpackedSize 1976 KB。

隐私选项（`packages/rrweb/src/types.ts` 的 `recordOptions` 原文）：

```
blockClass, blockSelector, ignoreClass, ignoreSelector,
maskTextClass, maskTextSelector, maskAllInputs, maskInputOptions,
maskInputFn, maskTextFn, slimDOMOptions, ignoreCSSAttributes,
inlineStylesheet (自 2.0.0 起 deprecated),
checkoutEveryNth, checkoutEveryNms, sampling, hooks
```

**代价**：rrweb 只负责「录」，不负责「存」和「回放 UI」。要真正用起来，得自己写上报端点、存储、回放页面 —— 对 1-2 人团队是数周级投入，且 DOM 快照体积巨大（一次 checkout 动辄数百 KB）。

### 5.3 LogRocket 的开源替代

- 纯开源的 LogRocket 等价物：**rrweb（录制）+ 自建后端**，或 **OpenReplay**（AGPL，见第 4 节）。
- **PostHog** 也做 session replay 且提供自建：LICENSE（https://github.com/PostHog/posthog/blob/master/LICENSE）为**目录级分许可**，`ee/` 等目录为商业许可，其余为 **MIT Expat**。但 PostHog 的自建是 ClickHouse + Kafka + Redis 全家桶，**比 Sentry 还重**，`posthog.com/docs/self-host` 页面正文被脚本污染未能提取出准确的资源数字 → 资源要求**未获一手确证**，从架构看对单机 VPS 不现实。

### 5.4 纯自研的成本（推荐路线的基础）

需要的 API 全部是 Baseline Widely available：

| API | 支持情况 | 来源 |
|---|---|---|
| `window.addEventListener("error")` / `window.onerror` | Baseline Widely available，**2015 年 7 月起**跨浏览器可用；`onerror` 是唯一接收 5 个参数（message/source/lineno/colno/error）的事件处理属性 | https://developer.mozilla.org/en-US/docs/Web/API/Window/error_event |
| `window.addEventListener("unhandledrejection")` | 标准事件，`PromiseRejectionEvent.reason` 取原因 | https://developer.mozilla.org/en-US/docs/Web/API/Window/unhandledrejection_event |
| `navigator.sendBeacon()` | Baseline Widely available，**2018 年 4 月起**；单次队列上限 **64 KiB**；页面卸载时仍能发出 | https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon |
| React 19 `createRoot` error hooks | `onCaughtError` / `onUncaughtError` / `onRecoverableError` | https://react.dev/reference/react-dom/client/createRoot |

**工作量估计**：前端采集 ~150-250 行（含去重、采样、限流、脱敏），后端 `POST /api/telemetry` ~80-120 行（复用 `server/http.mjs` 的 `send()`、`server/router.mjs` 的 `buildRoutes()`），落盘用 JSONL 或 MySQL 表。**1-2 天可跑通**，远低于接入任何平台的集成与运维成本。

**注意门禁**：`scripts/check-size.mjs` 规定单文件 ≤1200 行，新模块天然满足；但新文件必须落在 `SCAN_ROOTS = ["src","server","shared","scripts"]` 内才会被检查，也意味着必须遵守这条上限。

---

## 6. 卡死 / 无响应的检测能力（本 bug 的关键）

### 6.1 先说一个残酷的事实

**主线程被占满时，页面里的任何 JS 都无法上报。** 所以「卡死」这一类问题，**不能靠「卡住时发一条日志」解决**，只能靠下面三种间接手段：

1. **心跳 + 下次启动时对账**：每 N 秒写 `localStorage["hb"] = Date.now()`。用户「关掉重开」后，新页面读到最后心跳时间，若与当前时间差远大于 N，说明上次会话卡死过 —— **这是唯一能 100% 捕获「用户被迫重开」的机制**。
2. **`beforeunload` / `visibilitychange`** 时用 `sendBeacon` 补发一次「我还活着」+ 最近 N 条 breadcrumb，用来区分「卡死」与「直接关页」。
3. **长任务观测**（下述 API）在**卡顿尚未完全锁死**时留下证据。

### 6.2 Long Task API（`PerformanceLongTaskTiming`）

- **MDN 标注**：「Limited availability」「Experimental」「Non-standard」，原文「This feature is not Baseline because it does not work in some of the most widely-used browsers」。
  https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming
- **BCD 数据**：`chrome=58`、`firefox=false`、`safari=false`，`status={experimental:true, standard_track:false}`。
- **caniuse 全局使用率 78.88%**（https://caniuse.com/mdn-api_performancelongtasktiming）：Chrome 58+ ✅、Edge 79+ ✅、**Firefox 全版本 ❌、Safari 全版本 ❌（含 iOS Safari）**。

**对本项目**：如果 OA 在内网统一使用 Chrome/Edge（企业环境常见），long task 可用；**只要有 Safari 或 Firefox 用户就不能依赖**，必须有降级路径。

### 6.3 Long Animation Frames（LoAF，更细的长任务归因）

- BCD：`chrome=123`、`firefox=false`、`safari=false`，`experimental:true`。
  https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming
- 比 longtask 强的地方：能给出**具体是哪个脚本/函数**阻塞了渲染（attribution），对定位「哪个表单组件死循环」极有价值。

### 6.4 Event Timing（INP，卡顿的用户体感）

- BCD：`chrome=76`、`firefox=89`、`safari=26.2`，`status={experimental:false, standard_track:true}`。
  https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming
- 关键细节：默认只在 `duration ≥ 104ms` 时才暴露；`durationThreshold` 可调（最低 16ms，按 8ms 取整，默认 104ms），**只有 duration ≥ 阈值的条目会被 buffer**；`"first-input"` 例外，低于阈值也上报并 buffer。

**对本项目**：把 `durationThreshold` 调到 100-200ms，就能拿到「财务点了一下保存，输入延迟了 800ms」这类证据，且 Safari 26.2 起也支持。

### 6.5 白屏检测

没有任何标准 API 能直接检测「React 边界之外的白屏」。可行手段：

- **`PerformanceObserver.supportedEntryTypes` 探测**（https://developer.mozilla.org/en-US/docs/Web/API/PerformanceObserver）：MDN 标注 Baseline Widely available（2020-01 起全浏览器）。Chrome 129 主线程返回 `["element","event","first-input","largest-contentful-paint","layout-shift","long-animation-frame","longtask","mark","measure","navigation","paint","resource","visibility-state"]`，**Worker 只有 `["mark","measure","resource"]`**。→ 用它做能力探测，不要硬写 `entryTypes`。
- **`observe()` 用法约束**：`type` + `buffered` + `durationThreshold` 一组，或 `entryTypes`（不可与前者同用）；未识别类型会被**静默忽略**，不会抛错 —— 所以能力探测必须显式做。
- **白屏自检**：`#root` 的 `childElementCount === 0` 或 `innerText.trim() === ""` 且 `document.readyState === "complete"` 超过 N 秒 → 上报「疑似白屏」。
- **渲染心跳**：在 App 顶层 `useEffect` 里 `requestAnimationFrame` 循环计数，若 1 秒内帧数 < 某阈值 → 上报卡顿。

### 6.6 React 错误边界之外

React 19 的 `createRoot` 三个钩子（https://react.dev/reference/react-dom/client/createRoot）原文：

> By default, React will log all errors to the console. To implement your own error reporting, you can provide the optional error handler root options `onUncaughtError`, `onCaughtError` and `onRecoverableError`.

- `onCaughtError(error, errorInfo)`：错误边界捕获时调用，`errorInfo.componentStack` 给出组件栈。
- `onUncaughtError(error, errorInfo)`：**没有被任何错误边界捕获**时调用 —— 这正是当前 `DeferredModule` 覆盖不到的那部分。
- `onRecoverableError(error, errorInfo)`：React 自动恢复时调用，部分错误带 `error.cause`。

**结论**：**不装任何 SDK，也能拿到完整的 React 组件栈**。当前项目 4 个懒加载页面之外的错误是彻底静默的，加上这三个钩子就能补齐。

---

## 7. 数据隐私：默认上报什么、怎么脱敏

### 7.1 Sentry 的默认采集

https://docs.sentry.io/platforms/javascript/configuration/options/ 原文：

> In version 10 of the SDK, the defaults below apply only when you set the `dataCollection` option. Without it, the deprecated `sendDefaultPii` option controls data collection. **Starting with version 11, the defaults always apply.**

| 选项 | 默认 | 说明 |
|---|---|---|
| `userInfo` | **true** | 填充 `user.*`（`id`、`email`、`username`、`ip_address`），SDK 会推断 IP |
| `maxBreadcrumbs` | 100 | 最多保留 100 条面包屑 |
| 内置敏感 denylist | 启用 | 含 `auth`、`token`、`password` 等 |

**面包屑**（https://docs.sentry.io/platforms/javascript/enriching-events/breadcrumbs/）原文：

> the browser JavaScript SDK will automatically record clicks and key presses on DOM elements, XHR/fetch requests, console API calls, and all location changes

→ **默认会记录点击与键盘输入**（不是明文内容，但能重建操作序列）、所有 fetch/XHR 的 URL、以及全部路由跳转。对财务系统，URL 里若带客户名/单号就是敏感数据。

**Session Replay 隐私**（https://docs.sentry.io/platforms/javascript/session-replay/privacy/）：

- 默认 `maskAllText=true`、`maskAllInputs=true`、`blockAllMedia=true`，即「masks all DOM text content, images, and user input」。
- 网络请求/响应体是 **opt-in**（默认不采）。
- 可用 `sentry-block` / `sentry-ignore` / `sentry-mask` CSS 类做逐元素控制，`maskFn` 可自定义。

### 7.2 脱敏手段清单

| 手段 | 位置 | 用途 |
|---|---|---|
| `beforeSend(event, hint)` | SDK 配置 | 「it's called immediately before the event is sent to the server, this is your last chance to decide not to send data or to edit it」——可 `delete event.user.email` 或 `return null` 丢弃 |
| `ignoreErrors` | SDK 配置 | 按消息字符串/正则过滤噪音 |
| `allowUrls` / `denyUrls` | SDK 配置 | 按 **stack frame 的来源域名**过滤，不是页面 URL |
| `beforeBreadcrumb(breadcrumb, hint)` | SDK 配置 | 示例：`return breadcrumb.category === "ui.click" ? null : breadcrumb` |
| `sendDefaultPii` | SDK 配置 | v11 起被 `dataCollection` 取代；仍可用于旧版 |
| `dataCollection` | SDK 配置 | v11 起生效，`CollectBehavior = boolean \| {allow:string[]} \| {deny:string[]}` |
| `maskAllText` / `maskAllInputs` | Session Replay | 默认已开 |
| `maskTextSelector` / `maskInputOptions` 等 | rrweb | 自建 replay 时逐项配置 |

来源：https://docs.sentry.io/platforms/javascript/configuration/filtering/

### 7.3 对本项目的硬约束

财务数据的敏感性决定了三条底线：

1. **不上传 DOM 文本与输入值**（session replay 要么不开，要么 `maskAllText + maskAllInputs` 且**不开网络体采集**）。
2. **不上传 URL 的 query 与 hash**（单号、客户名常在 URL 里）。
3. **优先自建/内网**：数据不出公司网络是最省事的合规答案。Sentry SaaS 只有 US/EU 两个区域且选定后不可改，对国内企业是硬伤。

---

## 8. 对这个项目的推荐

### 8.1 结论

**分两步走：先自研轻量采集层（1-2 天），需要 UI 时再上 GlitchTip 自建（半天）。不建议 Sentry self-hosted，不建议任何 SaaS。**

### 8.2 为什么

| 约束 | 影响 |
|---|---|
| 单机 VPS，无 Docker 编排经验 | Sentry 要 16GB RAM + Docker Compose 全家桶，**直接出局**；GlitchTip 512MB 起、单容器 + Postgres，**可接受** |
| 财务数据敏感 | SaaS 数据出境（仅 US/EU）不可接受；session replay 默认遮蔽虽好，但「上传完整 DOM 快照」这件事本身在合规上就要走审批 |
| 团队 1-2 人 | 任何需要长期运维（ClickHouse/Kafka）的方案都是负债；自研 200 行代码的维护成本最低 |
| 当前 0 采集 | 先有数据比先有平台重要 —— **没有数据，再好的平台也是空的** |
| 卡死问题 | 必须有心跳对账机制，这是任何现成平台都**不提供**的能力（它们假设进程还活着） |

### 8.3 落地清单（按优先级）

**第 1 步：自研采集层（必须做，1-2 天）**

1. `src/telemetry/report.ts`（≤1200 行，符合 `check-size.mjs`）：
   - `window.addEventListener("error")` + `window.addEventListener("unhandledrejection")`
   - `createRoot(container, { onUncaughtError, onCaughtError, onRecoverableError })` —— 补齐 `DeferredModule` 覆盖不到的 95% 页面
   - `PerformanceObserver` 采集 `longtask`（先 `supportedEntryTypes.includes("longtask")` 探测）与 `event`（`durationThreshold: 104`）
   - **卡死心跳**：`setInterval` 每 5s 写 `localStorage["xinke.hb"]`；启动时读上次心跳，若 `Date.now() - hb > 30000` 则上报 `kind: "freeze_recovered"`
   - 白屏自检：`#root` 空 + `readyState === "complete"` + 3s 超时 → 上报
   - 上报用 `navigator.sendBeacon("/api/telemetry", ...)`（64 KiB 上限足够），失败降级 `fetch(..., {keepalive:true})`
2. `server/handlers/telemetry.mjs` + `server/router.mjs` 加一条 `{ method: "POST", path: "/api/telemetry", handler }`，落 JSONL（`var/telemetry/YYYY-MM-DD.jsonl`），配 logrotate。
3. **脱敏默认开启**：URL 只留 pathname、错误消息里 `\d{6,}` 与 `[一-龥]{2,4}(公司|有限)` 打码、**不采任何 DOM 文本与 input value**。
4. 采样与限流：同一 `message + stack 首行` 的指纹 5 分钟内只报 1 次，单会话上限 50 条。

**第 2 步：需要可视化时上 GlitchTip（可选，半天）**

- 前端改 `Sentry.init({ dsn, beforeSend })` 指向自建 GlitchTip，**代码几乎不用重写**（因为 GlitchTip 兼容 Sentry API）。
- 但**保留自研的心跳与白屏检测** —— GlitchTip 不提供这两项。

**明确不做**

- ❌ Sentry self-hosted（资源不够，Docker 复杂度超团队预算）
- ❌ Sentry SaaS（数据出境 + source map 外泄）
- ❌ Highlight.io（官网已跳转 LaunchDarkly，产品前景不明）
- ❌ OpenReplay（8GB/2vCPU 偏重，AGPL 对将来交付有隐性成本）
- ❌ rrweb / PostHog self-host（replay 的存储与回放 UI 是数周级投入，当前 bug 不需要）

### 8.4 关于「卡死」这个具体 bug 的额外建议

在埋点之前，可以先做一个**零成本的验证**：让财务同事在卡死时按 `F12` → Console 输入 `performance.getEntriesByType("longtask").length`（若浏览器支持），或直接在任务管理器看 CPU。如果卡死时 CPU 100%，是死循环/大计算（long task 能抓到）；如果 CPU 不高但页面无响应，可能是同步 XHR 或死锁（需要另一种证据）。**这两类根因的处理方式完全不同**，埋点前先分流能省很多时间。

---

## 附：来源清单

**Sentry**
- LICENSE: https://github.com/getsentry/sentry/blob/master/LICENSE.md
- Self-hosted: https://develop.sentry.dev/self-hosted/
- React guide: https://docs.sentry.io/platforms/javascript/guides/react/
- Vite source maps: https://docs.sentry.io/platforms/javascript/sourcemaps/uploading/vite/
- Automatic instrumentation: https://docs.sentry.io/platforms/javascript/tracing/instrumentation/automatic-instrumentation/
- Pricing: https://docs.sentry.io/pricing/
- Options: https://docs.sentry.io/platforms/javascript/configuration/options/
- Breadcrumbs: https://docs.sentry.io/platforms/javascript/enriching-events/breadcrumbs/
- Session Replay privacy: https://docs.sentry.io/platforms/javascript/session-replay/privacy/
- Filtering: https://docs.sentry.io/platforms/javascript/configuration/filtering/
- Data storage location: https://docs.sentry.io/organization/data-storage-location/

**GlitchTip**
- Backend README: https://gitlab.com/glitchtip/glitchtip-backend/-/blob/master/README.md
- Docs: https://glitchtip.com/documentation
- Repo apps/ tree: https://gitlab.com/api/v4/projects/glitchtip%2Fglitchtip-backend/repository/tree?path=apps

**Highlight.io**
- LICENSE: https://github.com/highlight/highlight/blob/main/LICENSE
- README: https://github.com/highlight/highlight
- （官网 308 → https://launchdarkly.com/）

**OpenReplay**
- README: https://github.com/openreplay/openreplay
- Sanitize data: https://docs.openreplay.com/en/sdk/sanitize-data/
- Private mode: https://docs.openreplay.com/en/sdk/private-mode/

**rrweb / PostHog**
- rrweb: https://github.com/rrweb-io/rrweb
- rrweb recordOptions: https://github.com/rrweb-io/rrweb/blob/master/packages/rrweb/src/types.ts
- PostHog LICENSE: https://github.com/PostHog/posthog/blob/master/LICENSE

**浏览器 API**
- Window error event: https://developer.mozilla.org/en-US/docs/Web/API/Window/error_event
- unhandledrejection: https://developer.mozilla.org/en-US/docs/Web/API/Window/unhandledrejection_event
- sendBeacon: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon
- PerformanceLongTaskTiming: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming
- caniuse longtask: https://caniuse.com/mdn-api_performancelongtasktiming
- PerformanceLongAnimationFrameTiming: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongAnimationFrameTiming
- PerformanceEventTiming: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming
- PerformanceObserver: https://developer.mozilla.org/en-US/docs/Web/API/PerformanceObserver

**React**
- createRoot error hooks: https://react.dev/reference/react-dom/client/createRoot

**体积**
- @sentry/browser: https://bundlephobia.com/package/@sentry/browser@11.24.0
- rrweb: https://bundlephobia.com/package/rrweb@2.4.0
