<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-TITLE: xinke-OA 生产环境卡死与排错能力建设 -->
<!-- DSH-STATUS: closed -->
<!-- DSH-LABELS: wayfinder:map -->
<!-- DSH-IDEMPOTENCY-KEY: deck-plan-observability-2026-12-08-map -->
<!-- DSH-CREATED: 2026-12-08T03:29:38.022Z -->

## 目的
生产环境财务人员在录入表单时反复遇到页面卡死 / 无响应，只能关掉重开。目前团队手里没有任何现场证据：前端零错误捕获、后端零可观测，故障发生后无法定位。

本图要回答三个问题：
1. 卡死到底可能出在哪里——是架构问题，还是若干缺口叠加？
2. 当前项目对 debug / log 能力的完善程度如何？
3. 若不完善，一份可直接派工的排错能力方案应当包含什么（允许集成 GitHub 开源项目，不要求全部自研）。

## 终点
一份《排错能力方案规格》，写到能直接派工：能力清单、开源集成决策与理由、脱敏红线、存储与保留期、查看入口、在 232 上的验收线。

**已达成**：`docs/observability-spec.md`（658 行），已在 `docs/README.md` 的「设计与研究」表登记。

## 不在范围内
- 不重构 app_state 单行全量存储（架构级改造另行立图）。
- 不引入 OpenTelemetry 全家桶。
- 不改现有 Playwright / ego-browser 验证体系。
- 不在本图内直接改业务代码；实施由规格派生。

## 已确认的决策（Q1–Q9）
- 终点只要规格，不要求本轮修掉卡死根因。
- 财务数据一律不出服务器：只允许自托管或自研上报到自己的 /api/。
- 信号清单要 ①JS 未捕获错误 ②React 错误边界覆盖到表单弹窗层 ③未处理 Promise / 网络失败 ④主线程长任务 ⑤慢请求耗时 ⑦用户主动上报；不要 ⑥会话回放。
- 脱敏走白名单：只报错误类型 / 堆栈 / 路由名 / 耗时数字。
- 存储用 JSONL 按天切、保留 30 天 + logrotate。
- 查看入口 = SSH grep + 右上角隐藏诊断面板；不做每日邮件汇总。
- 验收 = 在 232 上人为制造 4 类故障（抛异常、Promise 拒绝、接口 500、主线程阻塞 3 秒），每类都能在诊断面板与日志文件里查到带时间、路由、堆栈的记录。

## 笔记（已核实的现状事实）

> ⚠️ 本节建图初期写的几条推断已被 232 实测推翻，下面标注「**实测修正**」的条目是最终版本。实测底稿：`.scratch/observability-research/fe-freeze-attribution.md`。

**前端**
- 零捕获：`src/main.tsx:16` 直接 `createRoot(...).render(...)`，全仓 `src/` 里 `window.onerror`、`unhandledrejection`、`console.error` 各 0 处。
- 唯一错误边界 `src/components/DeferredModule.tsx:9` 只包 4 个懒加载页，失败只渲染文案，不上报不记录；财务录入路径（`RecordModal`、`useRecordDomain`、`useCostDomain`）无任何边界。
- 每 15 秒轮询一次全量状态（`src/hooks/useServerSync.ts:202`）；`applyServerSnapshot` 让 21 个集合每次换新引用，React 无法 bail out，`App.tsx`（1736 行）必然整树重渲染。
- **实测修正**：5 处循环（`useServerSync.ts:220/289/325/360/409`）**不是忙等**——循环体里有 `await new Promise(r => setTimeout(r, 25))`，每 25 ms 让出事件循环，**不冻结主线程**。正确描述是「**静默挂起**最长 20 秒，界面无任何反馈，然后抛『数据正在同步，请稍后重试』」。
- **实测修正（重大）**：发现**自激回路**。远端 version 变 → apply → 21 集合换引用 → ① `App.tsx:1017` 全量落盘 ② `useServerSync.ts:148-161` 的 450 ms debounce 触发全量 `PUT /api/state` → version+1 → 其他客户端下次轮询再 apply，**永不收敛**。2 个客户端零操作 60 秒，服务端 version 净增 8。
- **实测修正**：`src/services/stateMerge.ts:6-8` 的 `storedDataEqual` 实现是 `JSON.stringify(l) === JSON.stringify(r)`（两次完整 stringify），不是逐字段比较；在 `useServerSync` 里被调用 7 次。
- 无 sourcemap：`vite.config.ts` 无 `build.sourcemap` 配置，232 上 `dist/assets/*.map` 计数 0 → 生产堆栈无法还原源码行号。

**数据量（实测修正）**
- 库内 `app_state.payload` 在 232 上是 **562,420 字节**；但 `server/access.mjs:11-35` 的 `publicPayload` 剥掉 inventory / supplierEntities / customerLifecycle / payroll / funds / recordNumbering 六个字段，**浏览器实际只收 191,284 字节**（响应体 191,350）。
- nginx gzip 后传输 **30,088 字节**。232 与生产都通过 `/etc/nginx/conf-enabled/gzip.conf` 全局开了 gzip（`gzip_min_length 10240`）；**仓库里的 `infra/oa.xinke518.com.nginx` 本身没写 gzip** —— 换机器时会静默丢失，规格里要求显式补上。
- 下发量里 `auditLogs` 一个集合占 **51%**（415 条 / 97,403 字节）。生产 MySQL 的真实 payload 大小**未知**，是最大未知数。
- 一次编辑的磁盘写量 ≈ payload 的 4 倍（undo + redo + 溢出页 + binlog full），全部 fsync；单行表所有写争同一行锁。

**后端**
- 路由 `server/router.mjs:172` 裸调用 `route.handler(...)`，无 try/catch、无 requestId、无耗时、无访问日志；进程级只有 SIGINT/SIGTERM，无 uncaughtException / unhandledRejection 钩子，`server.on('error')` / `('clientError')` 也没有。
- Node 22 默认在未处理 rejection 时打印堆栈并以 exit code 1 退出；配合 systemd `Restart=always` / `RestartSec=5`，表现为「静默重启」——用户看到的是轮询拿 502。
- 13 处 `console.*` 中 6 处 `console.error` 全部只传 `error.message`，无时间戳、无 reqId、无 stack。
- `server.mjs:596` 的 `cleanCustomerFiles()` 与 `useServerSync.ts:193-197` 的 `pollNow` 失败都是 `catch {}` 完全吞错。

**运维与门禁**
- 可复用先例：`infra/xinke-oa-slow-logrotate`（logrotate 模板）、`infra/70-xinke-oa-monitoring.cnf`（MariaDB 慢查询 `long_query_time=1`）。
- `scripts/check-size.mjs` 单文件上限 1200 行；`scripts/check-boundaries.mjs` 分层 shared(0) ← types(1) ← services(2) ← hooks(3) ← components(4) ← App/main(5)，**src 根只允许 App.tsx 与 main.tsx**，新增采集代码必须落 services 或 hooks 层。
- 部署脚本 `scripts/deploy-production.ps1` 对 `/home/xinke-oa/current` 做 `cp -a` 覆盖；持久数据应放 `/home/xinke-oa/shared`（`.env` 已在那儿），日志与崩溃报告同源。

**232 环境**
- Ubuntu 26.04、2 vCPU / 7.3 GiB；Node v22.23.5 手工解包在 `~/.local/node22`，**不在 PATH**，ssh 非交互须前置 `PATH=$HOME/.local/node22/bin:$PATH`。
- 仓库副本 `~/xinke-oa`（无 `.git`，node_modules 已装）；存储是 SQLite `data/xinke-email.sqlite`；API 端口 **8788**（生产是 8787）。
- Playwright chromium_headless_shell-1243 可用；口令 `admin/admin123`，**登录 body 字段名是 `identifier` 不是 `username`**（用错字段名会返回 401，极易误判为口令错）。

## 至今的决策
- 调研结论（前端）：Sentry self-hosted 需 4C/16GB RAM + 16GB swap + 20GB 盘且 ClickHouse 要求 x86-64-v3，单机 VPS 出局；Sentry SaaS 数据仅 US/EU，财务数据不出境的硬约束下出局；Highlight.io 官网已 308 跳 LaunchDarkly；OpenReplay 需 2vCPU/8GB/50GB 且 AGPLv3。结论是「先自研轻量采集层，需要 UI 时再上 GlitchTip（MIT、512MB 起、兼容 Sentry SDK），不碰任何 SaaS」。
- 不装 SDK 也能拿到完整 React 组件栈：React 19 的 createRoot 支持 onUncaughtError / onCaughtError / onRecoverableError 三个钩子（已用 `types/react-dom@19.3.0` 的 `client.d.ts` 原文核实）。
- longtask 只能当补充信号：MDN 标注为 experimental、非 Baseline；需要能力探测后再启用。
- 埋点前先做零成本分流：卡死时若 CPU 100% 是死循环 / 大计算（longtask 能抓），CPU 不高则可能是同步 XHR 或死锁（需要另一类证据）。
- 调研结论（后端）：Node 官方明确「uncaughtException 之后恢复运行不安全」，正确姿势是 `uncaughtExceptionMonitor` 记录后放手让进程死，重启交给 systemd；另加 `--report-uncaught-exception` 零依赖拿崩溃现场。
- 日志选型：`pino` + `pino-http`，理由不是性能而是 **NDJSON 能被 `journalctl` + `jq` 直接消费**，落 stdout 交给 journald，轮转免维护。不引 OpenTelemetry（单进程单库，ROI 低于先把日志和 event loop lag 做起来）。
- 上报通道用 `fetch({keepalive: true})` 而不是 `navigator.sendBeacon`：后者有 64 KiB 队列上限且读不到响应；页面离开用 `visibilitychange` 而不是 `pagehide` / `beforeunload`（MDN 明说 pagehide 不可靠）。
- 卡死无法在卡死当时上报（主线程被占满时页面里的 JS 都跑不了）。唯一能 100% 捕获「用户被迫重开」的是**心跳 + 下次启动对账**。

## 尚未确定

建图初期列的 5 条，现状：
1. ~~卡死真凶排序~~ → **已定**：191 KB 下 longtask 恒为 0、最大掉帧 33 ms，整树重渲染不是当前主因；「点不动」= 20 秒静默挂起；「持续劣化」= 自激回路。
2. ~~后端缺口清单与静默重启频次~~ → **缺口已定**（见笔记）；**频次仍未知**，需 P0 落地后用 `systemctl show -p NRestarts` 观察。
3. ~~开源集成 vs 自研边界~~ → **已定**：后端 pino，前端自研，其余全否。
4. ~~诊断面板形态~~ → **已定**：`AppTopBar` 的 `.account-menu-popover` 里加按钮，仅 `session.role === "管理员"` 可见，展示最近 50 条 + 一键复制现场。
5. ~~心跳对账阈值~~ → **仍开放**：心跳间隔与「多久没心跳算异常结束」的阈值留到落地时按实测调。

新增一条真正的大未知数：
6. **生产 MySQL 的 `/api/state` 到底多大？** 232 是 191 KB / 415 条 auditLogs，生产可能到 MB 级。规格里 529 KB / 1 MB / 2 MB 三档全是线性推算，未实测。这条决定了 P2 的排期紧迫度。

## 进度

- 进度：100%（2026-12-08T11:55:49+08:00）：五张子票全部关闭，规格已落盘并登记
- 进度：100%（2026-12-08T11:55:00+08:00）：五张子票全部关闭，规格已落盘并登记

- 2026-12-08：建图，5 张子票（01/02/03 research，04 task 产出规格，05 grilling 定边界）。
- 2026-12-08：01 前端选型调研、05 边界与取舍 → 关闭。
- 2026-12-08：03 后端可观测性调研 → 关闭（报告 605 行，含 Node 22 崩溃行为实测、pino 基准、InnoDB 写放大四份写、零依赖骨架在 232 跑通）。
- 2026-12-08：02 卡死归因实测 → 关闭（301 行，Playwright + 真实 HTTP，推翻初稿三处推断，发现自激回路）。
- 2026-12-08：04 撰写规格 → 关闭，`docs/observability-spec.md` 落盘（658 行 / 28,901 字节），`docs/README.md` 登记。