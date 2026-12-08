# Node.js 后端可观测性 + 单行全量状态存储的性能陷阱（xinke-OA）

> 调研日期：2026-12-08。所有结论尽量追溯到一手来源（Node 官方文档源码 / MySQL 官方手册 / systemd 官方手册 / pino 仓库 / opentelemetry.io）。
> 标注 **【实测·232】** 的条目全部在 232（Ubuntu 26.04 / 2 vCPU / Node **v22.23.5**）上跑出来，与生产同大版本，可直接采信为量级参考。
> 标注 **【读码】** 的条目来自本仓库代码，行号以当前 worktree 为准。

## 取证边界（重要，先读）

- **生产是 MySQL**（`infra/xinke-oa.service` → `/home/xinke-oa/current`，`User=xinke-email`），但**测试机 232 上跑的是 SQLite**（`~/xinke-oa/data/xinke-email.sqlite`，1,036,288 B，app_state 一行、payload **491,729 B**、version **2314**）。232 上另有 MariaDB 11.8.6 在跑（3306 仅本机），但**没有 OA 的 MySQL 库**。
- 因此本文第 3 节的 MySQL 开销（undo / redo / 溢出页 / binlog）**全部来自 MySQL 8.4 官方手册的机制推导 + 按 529KB 的算术**，**不是**在本环境实测的数字。凡属推算，文中已标注。
- 232 主机：Ubuntu 26.04、**2 vCPU** Xeon E5-2670 v3、7.3 GiB RAM、4 GiB swap、83 G 可用盘、时区 Etc/UTC。2 核意味着**并发实测会互相干扰**，任何压测数字都要打折看。
- 232 上 Node 不在 PATH，是手工解包在 `~/.local/node22`（**v22.23.5**）。非交互 ssh 必须前置：`ssh xinke-232 'PATH=$HOME/.local/node22/bin:$PATH node -v'`。
- 本文所有【实测】都在 232 上跑，用 `~/.local/node22` 的 Node v22.23.5。探测脚本写到 `/tmp`，**未改动 232 上任何既有文件、未重启任何服务**。

---

## 0. 结论速览

| 问题 | 结论 |
|---|---|
| Node 22 未捕获 Promise 拒绝 | **默认崩溃进程**（不是 warn），退出码 1。--unhandled-rejections=throw 是默认值 |
| Node 22 未捕获同步异常 | 打印栈到 stderr 并以 **code 1** 退出 |
| 生产兜底写法 | uncaughtExceptionMonitor 记录 + **让进程死** + 交给 systemd 重启；**不要**在 uncaughtException 里恢复运行 |
| 结构化日志 | pino 10.4.0（≈690KB / 11 依赖），比 winston 快约 2.3×；无框架 http 用 pino-http 的 logger(req, res) |
| requestId 关联 | pino-http 的 genReqId + Node 官方 AsyncLocalStorage（Stability 2） |
| 单行全量状态有公认反模式名吗 | **没有**。最接近的官方命名是 Azure 的 **Monolithic Persistence antipattern**；write amplification 是闪存术语，不能挪用 |
| 529KB 读一次在 event loop 上占多久 | **14.35 ms**（232 实测：parse 7.16 + 深拷贝 2.07 + stringify 5.11），纯同步不可中断 |
| 529KB LONGTEXT 每次 UPDATE 的真实开销 | 不是 JSON 序列化，而是 **off-page 溢出页整链重写 + undo + redo + binlog（默认 full）** 四份写（机制推算，非本环境实测） |
| 轮询带宽 | 单客户端 **114 MB/小时** 明文；nginx 开 gzip 后约 17~20 MB（232 实测 + 保守折算） |
| OpenTelemetry 值得上吗 | 单机 VPS + 1~2 人 + 无 collector 可以跑，但 **ROI 低于先把日志和 event loop lag 做起来** |
| 崩溃怎么知道 | systemctl show -p NRestarts + journalctl -u <unit> -b -p err |
| 慢请求怎么测 | perf_hooks.monitorEventLoopDelay，纳秒单位，看 percentile(99) |

---

## 1. Node.js 22 的异常默认行为

### 1.1 unhandledRejection 默认 = 崩溃（不是告警）

Node 官方 CLI 文档 --unhandled-rejections=mode 一节原文（doc/api/cli.md，v22.x 分支）：

> **throw**: Emit unhandledRejection. If this hook is not set, raise the unhandled rejection as an uncaught exception. **This is the default.**

同一节的变更历史写明：**v15.0.0** 起默认模式由 warn 改为 throw（PR nodejs/node#33021）。也就是说 Node 22 上「未处理的 Promise 拒绝只打一条 warning」这个认知**在 15.0.0 就已经失效**。

来源：
- https://nodejs.org/docs/latest-v22.x/api/cli.html#--unhandled-rejectionsmode
- 源码：https://github.com/nodejs/node/blob/v22.x/doc/api/cli.md

process 文档的 'unhandledRejection' 事件段补充：

> If an 'unhandledRejection' event listener is not registered … the rejection is **raised as an uncaught exception**.

并且明确：**ESM 入口在静态加载阶段的拒绝，总是按 uncaughtException 处理**，不受 --unhandled-rejections 影响。

来源：https://nodejs.org/docs/latest-v22.x/api/process.html#event-unhandledrejection

### 1.2 uncaughtException 默认行为

> By default, Node.js handles such exceptions by **printing the stack trace to stderr and exiting with code 1**, overriding any previously set process.exitCode.

来源：https://nodejs.org/docs/latest-v22.x/api/process.html#event-uncaughtexception

### 1.3 【实测】这两条在本项目结构下是活路径

**【实测·232】在 232 上用 `~/.local/node22`（**Node v22.23.5**，与生产同大版本）跑了最小复现：**

    崩溃探针 /tmp/be-probe2.mjs：
      crash-sync   （handler 内同步 throw）        → exit=1
      crash-reject （handler 内 Promise.reject）   → exit=1

两者都是**进程直接死**，栈打到 stderr，退出码 1。不是打 warning 继续跑。

这个数字很关键：`Restart=always` 看到 exit=1 会重启，所以**崩溃在外部表现为「服务重启了一下」**，在 nginx 上表现为 5 秒 502。

对应到本仓库：

- server.mjs:719 — const server = createServer((req, res) => router(req, res)); **没有 try/catch**
- server/router.mjs:172 — route.handler(req, res, pathname, match, deps); **没有 try/catch**
- ~~server/http.mjs:5 — send() 里 res.writeHead(...) 无 try/catch~~ —— **这条不成立，已排除**。232 上实测：客户端提前断开后，Node 22 下 `res.writeHead()` / `res.end()` **不抛错**。所以「写已关闭的响应 → ERR_STREAM_WRITE_AFTER_END → 崩溃」是伪路径，**不要**把它当风险项，也不要为它加 try/catch。

结论：**任何一个 handler 同步抛错 → 冒泡到 http server 的 'request' 事件 → uncaughtException → 进程退出 → systemd 5 秒后重启 → 这 5 秒内所有用户 502**。这不是理论风险，是当前代码结构的确定行为。

真正需要担心的是**异步链路漏掉的 catch**：`server/handlers/` 下多数是 `.then().catch()` 风格，但 catch 只覆盖链上的那一段；只要有一处 `void somePromise`、一处 `setTimeout(() => { ... })` 里的 throw、或一处 `catch` 里再抛，就是 unhandledRejection → 进程死。529KB 全量状态 + 多人同时编辑，这类漏网分支只在并发下才走到，**本地永远复现不出来**。

【读码】grep 结果（已逐条核实）：

- `server.mjs:732` / `server.mjs:735` —— 进程级只有 `process.on("SIGINT")` / `process.on("SIGTERM")` 两个优雅退出钩子
- `uncaughtException` / `unhandledRejection` 在 `server.mjs` 与 `server/` 下**各 0 处**
- `server.mjs:719` 的 `createServer(...)` **没有 `server.on("error")`、没有 `server.on("clientError")`** —— 意味着 `EADDRINUSE`、`EMFILE` 这类 listen/accept 层错误同样裸奔，且无法记录畸形请求
- `console.(log|error|warn)` 共 **5 处**，全是 `console.error("<模块> failed:", error?.message || error)` —— 无时间戳、无 requestId、无 stack

这四条合起来说明：**进程级可观测性是零**。不是「日志写得少」，是「没有任何一个地方会告诉你进程为什么停下来」。

### 1.4 官方推荐的兜底写法

官方 uncaughtException 文档有一整节 **Warning: Using 'uncaughtException' correctly**，要点原文：

> 'uncaughtException' is a **crude mechanism** for exception handling intended to be used **only as a last resort**.
> It is **not safe to resume normal operation** after 'uncaughtException'.
> To restart a crashed application in a more reliable way … **an external monitor should be employed in a separate process**.

以及：在 handler 内再抛错不会被捕获，进程会以非零码退出。

来源：https://nodejs.org/docs/latest-v22.x/api/process.html#warning-using-uncaughtexception-correctly

所以正确姿势是三层：

1. **uncaughtExceptionMonitor** —— 官方明确它「不改变默认行为，进程仍会崩溃」：
   > Installing an 'uncaughtExceptionMonitor' listener **does not change the behavior** once an 'uncaughtException' event is emitted. The process will still crash.
   
   https://nodejs.org/docs/latest-v22.x/api/process.html#event-uncaughtexceptionmonitor
   
   → 用它做「上报/落盘一条结构化日志」，然后**放手让进程死**。

2. **process.on('unhandledRejection')** —— 记录后**主动退出**（process.exit(1) 或设 process.exitCode），不要假装没事继续跑。否则你会得到一个状态已损坏但仍在服务用户的服务。

3. **重启交给 systemd**（Restart=always）—— 这正是官方说的 "external monitor … in a separate process"。

**不推荐**：在 uncaughtException 里写 process.exit(0)（会被 systemd 当成正常退出），或在 handler 里继续处理请求。

### 1.5 崩溃现场取证：diagnostic report

Node 自带 --report-uncaught-exception（Stability 2 - Stable，v11.8.0 加入）：

> With the report option enabled, diagnostic reports can be triggered on **unhandled exceptions, fatal errors and user signals**.

报告含 JS/native 栈、heap 统计、平台信息、资源使用。v18.8.0 起「异常被 handler 处理了就不生成报告」。

来源：https://nodejs.org/docs/latest-v22.x/api/report.html 、 https://nodejs.org/docs/latest-v22.x/api/cli.html#--report-uncaught-exception

对本项目：在 ExecStart 加 --report-uncaught-exception --report-directory=/home/xinke-oa/shared/reports 是**零依赖**拿到崩溃现场的办法。

---

## 2. 结构化日志

### 2.1 版本与体积（npm registry /latest，2026-12-08）

| 包 | 版本 | unpackedSize | 直接依赖数 |
|---|---|---|---|
| pino | 10.4.0 | 705,711 B（≈690 KB） | 11 |
| pino-http | 11.0.0 | 85,685 B（≈84 KB） | 4 |
| winston | 3.19.0 | 274,893 B（≈269 KB） | 11 |
| @opentelemetry/sdk-node | 0.302.0 | 554,585 B | 24 |
| @opentelemetry/auto-instrumentations-node | 0.84.1 | 117,879 B | 49 |

注意：unpackedSize 是**解包后**体积，winston 看起来更小，但它的实际安装树远大于此（含 logform / triple-beam / colors 等）。真正的对比看下面的吞吐。

### 2.2 pino vs winston vs 纯 console

pino 官方基准（docs/benchmarks.md，pino.info('hello world') 10000 次，取平均值，越低越好）：

| 实现 | 平均耗时 |
|---|---|
| Pino | **114.801 ms** |
| Pino（minLength 优化） | 70.968 ms |
| Pino（Node stream） | 159.192 ms |
| **Winston** | **270.249 ms** |
| Bunyan | 377.434 ms |
| Debug | 220.527 ms |

对象负载：PinoObj 119.315 ms vs WinstonObj 273.120 ms；深对象 PinoDeepObj 2.256 vs WinstonDeepObj 5.604。

来源：https://github.com/pinojs/pino/blob/main/docs/benchmarks.md

pino-http 官方基准（README，MacBook Pro 2013，autocannon 100 连接 × 10 pipeline）：

| 配置 | req/sec |
|---|---|
| 无 logger | 46,139.64 |
| pino-http | 21,496 |
| http-ndjson | 7,730.73 |

→ pino-http 大约是裸 http 的一半吞吐，但比手写 NDJSON 快 2.8×。

**纯 console 的定位**：零依赖、零体积，但 console.log(obj) 走 util.inspect，输出是给人看的多行文本、**不可机器解析**、无 level 字段、无时间戳、无 requestId。它的真正问题是「没法 grep 也没法聚合」，不是性能。对 1~2 人团队，console 的隐形成本是排障时的时间。

**给这个项目的判断**：pino 的 690KB 对服务端可忽略；吞吐差 2.3× 在你们 QPS 下也几乎测不出来。选 pino 的理由应该是「NDJSON 能被 journalctl + jq 直接消费」，而不是性能。

### 2.3 无框架 http server 的接入方式

pino 官方 docs/web.md 的 **Pino with Node core http** 一节给出的就是无框架写法：

    const http = require('http')
    const server = http.createServer(handle)
    const logger = require('pino-http')()

    function handle (req, res) {
      logger(req, res)          // 把 req.log / res.log 挂上去
      req.log.info('something else')
      res.end('hello world')
    }

来源：https://github.com/pinojs/pino/blob/main/docs/web.md#pino-with-node-core-http

对应到本项目：在 server.mjs:719 的 createServer((req,res) => router(req,res)) 外面套一层即可，**不需要改 183 行的 router.mjs**。

pino-http 会为每个请求自动输出两条（收到 + 完成），完成那条含 responseTime。

### 2.4 requestId 关联的标准做法

**两条路，官方都给了出处：**

**(a) pino-http 的 genReqId** —— README 原文：

> genReqId: you can pass a function which gets used to generate a request id. The arguments are (req, res) and the function should return a string or number. As fallback pino-http is just using an integer. **This default might not be the desired behavior if you're running multiple instances of the app.**

来源：https://github.com/pinojs/pino-http#options（注意：main 分支 README 404，用 master 分支或 npm 页面）

最后那句正是本项目的场景 —— 如果将来多进程/多实例，整数 id 会撞。用 randomUUID() 即可。

另外 quietReqLogger: true 可让 req.log 只带 reqId，不把整个 headers 塞进每一行。

**(b) Node 官方 AsyncLocalStorage** —— 用于「handler 内部深层调用也能拿到 requestId」，不用一路传参。

doc/api/async_context.md，**Stability: 2 - Stable**（v13.10.0 加入，v16.4.0 转 Stable，PR #37675）。官方给的示例**就是**「用 ALS 给每个 HTTP 请求分配 id 的 logger」：

    const { AsyncLocalStorage } = require('node:async_hooks')
    const asyncLocalStorage = new AsyncLocalStorage()
    let idSeq = 0

    http.createServer((req, res) => {
      asyncLocalStorage.run(idSeq++, () => {
        // ... 内部任何地方都能 asyncLocalStorage.getStore() 拿到 id
        console.log(asyncLocalStorage.getStore() + ': start')
      })
    }).listen(1337)

来源：https://nodejs.org/docs/latest-v22.x/api/async_context.html

配合 pino 的 mixin 选项（每次日志调用都会执行，返回对象并入该行 JSON）即可做到**零传参**的 requestId：

    pino({ mixin: () => ({ reqId: als.getStore() }) })

mixin 官方说明：https://github.com/pinojs/pino/blob/main/docs/api.md#opt-mixin
（注意官方提醒：返回的对象会被 pino 变更，每次应返回新对象）

### 2.5 落盘与轮转（systemd 场景）

pino docs/help.md 原文要点：
- systemd 下用管道很别扭：「systemd makes it complicated to use pipes in services」，绕法是 ExecStart=/bin/sh -c '/path/to/node app.js | pino-transport'
- 推荐 logrotate（copytruncate 有丢行窗口）或 dest.reopen() + SIGHUP

**对本项目更简单的答案**：不要自己写文件。pino() 默认输出到 **stdout**，systemd 默认把 stdout 收进 journald，轮转、压缩、按 boot 索引全都不用自己做。这是 systemd 场景下最省事也最正确的做法。

异步日志（docs/asynchronous.md）的注意点：sync:false 时「调用与写入不是一一对应」，「系统故障时最近的缓冲可能丢」。对 stdout + journald 场景，用默认同步输出即可，不必开 sonic-boom。

---

## 3. 单行全量状态存储的性能陷阱

### 3.1 有没有公认的反模式名？

**结论：没有**。调研了以下来源，没有任何权威资料把「单行全量状态表」命名为某个标准反模式：

- martinfowler.com/bliki/GodObject.html → **404**
- Wikipedia "Database antipattern" 条目 → **不存在（404）**

最接近的官方命名是 **Microsoft Azure Architecture Center 的 "Monolithic Persistence antipattern"**：

> Putting all of an application's data into a single data store can weaken performance, either because it leads to **resource contention** or because the data store isn't a good fit for some of the data.

解法："Separate data according to its use."

来源：https://learn.microsoft.com/en-us/azure/architecture/antipatterns/monolithic-persistence/

同系列可借用的近亲：
- **Busy Database antipattern** — 把本该在应用层做的处理卸载到数据库：https://learn.microsoft.com/en-us/azure/architecture/antipatterns/busy-database/
- **Chatty I/O antipattern** — 大量小交互：https://learn.microsoft.com/en-us/azure/architecture/antipatterns/chatty-io/
- **Noisy Neighbor antipattern** — https://learn.microsoft.com/en-us/azure/architecture/antipatterns/noisy-neighbor/

**"God object"** 是面向对象层面的 code smell（"an object that references a large number of distinct types"），可以作类比，但**不是数据库术语**：
https://en.wikipedia.org/wiki/God_object

**"Write amplification" 不能挪用**。Wikipedia 的定义明确限定在闪存/SSD：
> the actual amount of information physically written to the storage media is a multiple of the logical amount intended to be written

来源：https://en.wikipedia.org/wiki/Write_amplification
→ 描述 InnoDB 行更新开销时，应当直接讲 **undo log / redo log / off-page 溢出页**，而不是借用 write amplification。

### 3.2 529KB 的 LONGTEXT 在 InnoDB 里到底发生了什么

**（a）它必然存在页外（off-page）**

InnoDB Limits 原文：

> The maximum row size, excluding any variable-length columns that are stored off-page, is slightly less than half of a page … for the default innodb_page_size of 16KB is **about 8000 bytes**.
> If it exceeds half a page, **variable-length columns are chosen for external off-page storage** until the row fits within half a page.

来源：https://dev.mysql.com/doc/refman/8.4/en/innodb-limits.html

Row format 文档进一步说明外部存储列的结构：记录头里用 2 字节长度表示「内部 768 字节 + 20 字节指针」，20 字节指针指向真实的溢出页链。

来源：https://dev.mysql.com/doc/refman/8.4/en/innodb-row-format.html

→ 529KB 的 payload 会被拆成约 **70 个 16KB 溢出页**，用**单链表**串起来。每次 UPDATE 都要重写整条链。

**（b）一次全量 UPDATE 实际写了几份？**

| 写入目标 | 内容 | 量级 |
|---|---|---|
| undo log（前镜像） | 旧的 529KB | ≈529KB |
| redo log | 新的 529KB 的物理变更记录 | ≈529KB |
| 溢出页本身 | 新的 529KB | ≈529KB |
| **binlog（默认 binlog_row_image=full）** | before + after 两个完整镜像 | **≈1MB** |

redo log 定义："The redo log is a disk-based data structure used during crash recovery to correct data written by incomplete transactions."（https://dev.mysql.com/doc/refman/8.4/en/innodb-redo-log.html）

undo log 定义："contains information about how to **undo the latest change** by a transaction to a clustered index record"（https://dev.mysql.com/doc/refman/8.4/en/innodb-undo-logs.html）

binlog 默认值原文（binlog_row_image）：
> Default Value: **full** — Log all columns
> Valid Values: full (Log all columns) / minimal (Log only changed columns) / noblob (Log all columns, except for unneeded BLOB and TEXT columns)

来源：https://dev.mysql.com/doc/refman/8.4/en/replication-options-binary-log.html

→ **单次编辑的磁盘写入量约为 payload 的 4 倍**。按 529KB 算，一次防抖后的全量 PUT 约写 **2MB**，且全部要 fsync。

> ⚠️ **本节数字是机制推算，不是本环境实测。** 生产 MySQL 库不在测试机上（232 只有 SQLite），这里依据的是 MySQL 8.4 官方手册对 redo / undo / 溢出页 / binlog 的定义与默认值，加上 payload 大小的算术。要拿到真实数字，需要在 MariaDB 11.8.6 上建一个临时库灌同尺寸 payload，用 `SHOW ENGINE INNODB STATUS` 的 `Log sequence number` 差值与 `binlog` 文件增长量来测——这是一项独立的验证工作，不在本文范围内。

**（c）行锁：所有写串行化**

单行表意味着**任何两个写请求都会争同一行**。innodb_lock_wait_timeout：

> Default Value: **50**
> The length of time in seconds an InnoDB transaction waits for a row lock before giving up.

来源：https://dev.mysql.com/doc/refman/8.4/en/innodb-parameters.html#sysvar_innodb_lock_wait_timeout

【读码】server.mjs:559-582 的写路径已经是 beginTransaction() → SELECT … FOR UPDATE → UPDATE → commit()。也就是说：**后到的写要等前一个事务完整提交（含 fsync + binlog flush）**，而不是等它算完 JSON。50 秒的上限对 2MB 的写来说很宽松，真正的代价是**排队延迟**——第二个用户的编辑要等第一个用户的 2MB 落盘。

**（d）max_allowed_packet：当前不是瓶颈，但要记着**

> Default Value: **67108864**（64MB）
> Minimum Value: 1024, Maximum Value: **1073741824**（1GB）
> The maximum size of one packet or any generated/intermediate string … **You must increase this value if you are using large BLOB columns or long strings.** It should be as big as the largest BLOB you want to use. The protocol limit … is 1GB.

来源：https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html#sysvar_max_allowed_packet

→ 529KB 距离 64MB 默认值还很远，**不是当前瓶颈**。但要记住两个陷阱：
1. 服务端默认 64MB，而 **mysqldump 客户端默认只有 24MB、mysql 客户端 16MB** —— 备份/恢复大 payload 时可能在这里炸。
2. 客户端库默认 1GB，mysql2 也一样；真正限制在服务端。

【读码】server/config.mjs:70 有 STATE_MAX_BYTES = 5 * 1024 * 1024，但 server/http.mjs:61 的 readJsonBody 默认 maxBytes = 1024*1024（1MB）。**529KB 已经在 1MB 上限的一半**，payload 再涨一倍就会被 PAYLOAD_TOO_LARGE 拒掉。这是一个**具体的、可预测的悬崖**。

### 3.3 序列化本身不是瓶颈【实测】

**【实测·232，Node v22.23.5，2 vCPU】** 合成一个与生产同量级的 payload（**500,022 B**，结构模仿 payments/costs/users/companyInfoEntries），20 次平均：

| 操作 | 单次耗时 |
|---|---|
| `JSON.parse` | **7.16 ms** |
| `publicPayload` 式逐条深拷贝（map + spread） | **2.07 ms** |
| `JSON.stringify` | **5.11 ms** |
| **合计（读一次的全部同步开销）** | **14.35 ms** |

**结论：整个读路径的同步开销约 14ms，不是卡顿主因。** 真正的成本在 MySQL 端的四份写 + fsync + 锁排队。

但注意 14ms 的含义：**这是纯同步、不可中断的 14ms**。10 个用户同时刷新，就是 140ms 的 event loop 排队；如果再把 `syncInventoryCustomerRecords()` 的多轮遍历算上（这里没模拟），只会更长。这也解释了为什么 §6 的 lag 监控对本项目特别有用。

同样重要的推论：**换 faster-json / CBOR / structuredClone 基本没意义** —— 7ms 里能省下 2ms 顶天了，方向应该放在减少写入频率和减少写入量上。

这个结论很重要 —— 它意味着**「换 faster-json / 换成 CBOR」这类优化基本没意义**，方向应该放在减少写入频率和减少写入量上。

### 3.4 但 event loop 上还有别的活

【读码】server.mjs:538 —— 每次 readState() 都要过一遍 syncInventoryCustomerRecords(JSON.parse(row.payload))（server/inventory-customer-records.mjs，64 行，对 documents/records/payments/costs 做多轮遍历 + Map 构建 + JSON.stringify 做 key）。**读也带写级别的 CPU 成本**。

【读码】server/access.mjs:11 的 publicPayload() 每次读都要全量深拷贝 + 多轮 .map()（payments、costs、users、companyInfoEntries），并对每个 payment 调 receiptReviewView()。对 529KB 的 payload 做这些，量级远大于 JSON.parse 本身。

### 3.5 一个被忽略的放大：【读码】+【实测】gzip 没开

infra/oa.xinke518.com.nginx 的 location / 里**只有 proxy_pass 和超时**，没有 gzip on。nginx 的 gzip 指令默认值是 **off**：

> Syntax: gzip on | off; **Default: gzip off;**

来源：https://nginx.org/en/docs/http/ngx_http_gzip_module.html

**【实测·232，Node v22.23.5】** 对合成的同量级 payload（500,022 B）用 `zlib.gzipSync` 测（`level: 1`，正是 nginx `gzip_comp_level` 的默认值）：

| 负载 | gzip L1 | 压缩比 | 单客户端/小时 明文 → gzip |
|---|---|---|---|
| 200,118 B | 19,096 B | 0.095 | 46 MB → 4 MB |
| **500,022 B** | **45,960 B** | **0.092** | **114 MB → 11 MB** |
| 1,000,215 B | 90,617 B | 0.091 | 229 MB → 21 MB |

`gzipSync(500KB, level=1)` 单次 **2.50 ms**（对比读路径的 14ms，可以接受；nginx 做压缩时在 worker 里，不占 Node 的 event loop）。

⚠️ **压缩比要打折看**：这是**合成数据**，字段高度重复，所以压到 0.09。真实业务数据（客户名、地址、备注、金额各异）压缩比会差得多——在 macOS 上用更接近真实结构的样本测得 **0.175**。**按 0.15~0.18 保守估算**：

→ 前端每 15 秒拉一次 529KB **明文**，单客户端每小时约 **114 MB** 下行；gzip 后约 **17~20 MB**。5 个用户同时开着就是 **~570 MB/小时 → ~90 MB/小时**。

注意：这是仓库里的 nginx 配置，**生产实际配置可能被 Certbot 之外的改动覆盖**，需要上 232 上 nginx -T | grep gzip 核实。

---

## 4. OpenTelemetry

### 4.1 成熟度（官方状态表）

docs/languages/js/index.md 的组件成熟度表：

| 组件 | 状态 |
|---|---|
| **Traces** | **Stable** |
| **Metrics** | **Stable** |
| **Logs** | **Development** |

浏览器侧 instrumentation 明确写着 "experimental and mostly unspecified"。

来源：https://opentelemetry.io/docs/languages/js/

### 4.2 ESM 的额外成本（这个项目是纯 ESM）

opentelemetry-js/doc/esm-support.md 原文：

> Much of OpenTelemetry JS documentation is written assuming the compiled application is run as **CJS**.
> … add the loader hook --experimental-loader=@opentelemetry/instrumentation/hook.mjs

CJS 用 --require ./telemetry.js，**ESM 用 --import ./telemetry.js**（或 loader hook）。官方说明未来会改用 module.register(...)（issue #4933）。

来源：https://github.com/open-telemetry/opentelemetry-js/blob/main/doc/esm-support.md

### 4.3 零代码接入

官方 zero-code 文档给的最小路径：

    npm install --save @opentelemetry/api @opentelemetry/auto-instrumentations-node
    export OTEL_TRACES_EXPORTER="otlp"
    export OTEL_EXPORTER_OTLP_ENDPOINT="your-endpoint"
    export OTEL_SERVICE_NAME="your-service-name"
    export NODE_OPTIONS="--require @opentelemetry/auto-instrumentations-node/register"
    node app.js

（ESM 项目把 --require 换成 --import。）

来源：https://opentelemetry.io/docs/zero-code/js/

**成本**：auto-instrumentations-node 有 **49 个直接依赖**，会 monkey-patch 你依赖的每一个库（http / mysql2 / dns / fs …）。对 183 行的 router 来说这是不成比例的一层。

### 4.4 单机 VPS 要不要 collector？

官方 Collector 文档原文：

> **in a development or small-scale environment you can get decent results without a collector**

Collector 的价值在于 offload、重试、批处理、加密、敏感数据过滤 —— 也就是「多服务 + 多后端」的场景。Collector 自身各组件的成熟度是 "mixed"。

来源：https://opentelemetry.io/docs/collector/

→ 单机、单服务、1~2 人团队：**不需要 collector**。如果真要上 OTel，直接 OTEL_TRACES_EXPORTER=otlp 打到一个 SaaS/自建后端即可。

---

## 5. 崩溃检测（systemd）

### 5.1 重启计数器：NRestarts

org.freedesktop.systemd1(5) 的 Service 接口有：

    readonly u NRestarts = ...;
    readonly t ExecMainStartTimestamp = ...;
    readonly u ExecMainPID = ...;
    readonly i ExecMainCode = ...;
    readonly i ExecMainStatus = ...;

来源：https://www.freedesktop.org/software/systemd/man/latest/org.freedesktop.systemd1.html
（源码佐证：src/core/dbus-service.c 里 SD_BUS_PROPERTY("NRestarts", "u", bus_property_get_unsigned, offsetof(Service, n_restarts), ...)）

**用法**：

    systemctl show xinke-oa -p NRestarts -p ExecMainStatus -p ExecMainCode -p ActiveEnterTimestamp

systemctl show 官方定位："This command is intended to be used whenever **computer-parsable output** is required."
来源：https://man7.org/linux/man-pages/man1/systemctl.1.html

→ 这一个数字就是「进程崩过几次」的权威答案。可以每 5 分钟采一次写进日志/看板，NRestarts 增长 = 出过事。

### 5.2 日志取证：journalctl

    journalctl -u xinke-oa -b -p err        # 本次 boot 内，error 及以上
    journalctl -u xinke-oa --since "-1h"    # 最近一小时
    journalctl -u xinke-oa -b --no-pager -o short-iso

官方选项原文：
- -u, --unit=UNIT|PATTERN — "Show messages for the specified systemd unit UNIT (such as a service unit), or for any of the units matched by PATTERN."
- -p, --priority= — "Filter output by message priorities or priority ranges. Takes either a single numeric or textual log level (i.e. between 0/'emerg' and 7/'debug')"
- --since=, --until= — 支持 "yesterday" / "now" / "-1h"
- -b, --boot — 可加 all 取全部 boot

来源：https://man7.org/linux/man-pages/man1/journalctl.1.html

### 5.3 RestartSec 造成的窗口期 —— 以及一个更危险的东西

当前 unit（infra/xinke-oa.service）：

    Restart=always
    RestartSec=5

RestartSec= 官方默认值其实是 **100ms**，你们显式设了 5s：

> **RestartSec=** … Defaults to **100ms**.

来源：https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html

→ 每次崩溃有 **至少 5 秒的 502 窗口**（nginx 会返回 502，因为 upstream 连不上）。这个窗口本身是可接受的；问题在于**连续崩溃**。

**关键发现：默认的启动限流会救你，也会坑你。**

systemd-system.conf(5)：

> DefaultStartLimitIntervalSec= defaults to **10s**. DefaultStartLimitBurst= defaults to **5**.

来源：https://www.freedesktop.org/software/systemd/man/latest/systemd-system.conf.html

systemd.unit(5)：

> Units which are started more than burst times within an interval time span are **not permitted to start any more**.
> … units which are configured for Restart=, and which reach the start limit are **not attempted to be restarted anymore**.
> systemctl reset-failed 会清零重启计数。

来源：https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html

→ 你们的 unit **没有覆盖**这两个默认值。也就是说：**10 秒内崩 5 次，服务就彻底停住不再重启，直到有人手动 systemctl reset-failed。**

这个行为在「上线了一个必然崩溃的版本」时是保护（避免无限重启打爆磁盘），但在「偶发 OOM 后连续崩」时是**静默死亡**——而且没有任何告警。

**建议**：显式写上 StartLimitIntervalSec=60 / StartLimitBurst=10，并配一个 OnFailure= 单元做告警，或者用一个定时任务检查 NRestarts 与 ActiveState。

### 5.4 关于 Restart=always 的一个语义陷阱

官方 Table 1「Exit causes and the effect of the Restart= settings」显示 always 在 **Clean exit code or signal / Unclean exit code / Unclean signal / Timeout / Watchdog / OOM** 六种起因下全部重启。

→ 好处：哪怕代码里写了 process.exit(0) 也会被拉起来。
→ 坏处：**你们永远收不到「进程正常退出了」这个信号**，崩溃和优雅退出在 systemd 眼里没区别。唯一的区分手段就是 NRestarts + journal。

---

## 6. 慢请求 / event loop lag 检测

### 6.1 官方 API

perf_hooks.monitorEventLoopDelay([options])（v11.10.0 加入）：

> Creates an IntervalHistogram object that samples and reports the **event loop delay** over time. **The delays will be reported in nanoseconds.**
> Using a timer to detect approximate event loop delay works because the execution of timers is tied specifically to the lifecycle of the libuv event loop. That is, **a delay in the loop will cause a delay in the execution of the timer**.

    import { monitorEventLoopDelay } from 'node:perf_hooks';

    const h = monitorEventLoopDelay({ resolution: 20 });
    h.enable();
    // ...
    h.disable();
    console.log(h.min, h.max, h.mean, h.stddev);
    console.log(h.percentile(50), h.percentile(99));

- resolution：采样间隔毫秒，**默认 10**
- histogram.exceeds：**"The number of times the event loop delay exceeded the maximum 1 hour event loop delay threshold."**（注意：这个阈值是 1 小时，日常用不上，别拿它当告警依据）
- 单位是**纳秒**，打印前要 / 1e6 转毫秒

### 6.1.1 【实测·232】一个必须知道的采样陷阱

**直接 `enable()` → 干重活 → 立刻 `disable()` 会拿到全 0 或 NaN。** 232 上实测：

    A  阻塞 800ms 后立即 disable         → mean=NaN    p99=0.0    max=0.0     ← 全丢
    B  阻塞 800ms 后等 400ms 再 disable  → mean=10.3   p99=11.3   max=11.3    ← 仍然没记到那 800ms
    C  setInterval(200ms) 周期读取        → samples=0.0, 11.3, 11.3            ← 同样

原因：直方图**靠定时器采样**，而定时器本身被阻塞了；阻塞期间没有任何采样点，恢复后的采样又只记录「恢复之后」的小延迟。所以**一次性测法测不出长阻塞**。

用纯 `while` 自旋验证它确实能工作（关键是**阻塞前后都给事件循环留出采样时间**）：

    纯 spin(1000ms) + 前后各留 200~300ms → mean=30.5  p99=1004.5  max=1004.5  exceeds=0
    spin(500ms) resolution=5             → mean=10.5  p99=6.4     max=503.6

对照 `setInterval(20ms)` 手工探测同一段阻塞：**最大间隔 517ms**，与直方图的 `max=503.6` 吻合。

**生产正确写法**：`enable()` 常驻不关，用 `setInterval` 每 30~60 秒读一次 `percentile(99)` 然后 `h.reset()`。这样阻塞结束后的第一个采样点会带上真实的长延迟，不会漏。**千万不要「进入重活前 enable、结束后 disable」** —— 那样永远是 0。

来源：https://nodejs.org/docs/latest-v22.x/api/perf_hooks.html#perf_hooksmonitoreventloopdelayoptions

### 6.2 典型阈值

**Node 官方没有给出任何推荐阈值**（文档只描述了 API 语义）。以下是业界经验值，**不是官方标准**，应按你们自己的 SLO 校准：

| p99 延迟 | 含义 | 动作 |
|---|---|---|
| < 20 ms | 健康 | — |
| 20–50 ms | 有同步重活 | 记日志观察 |
| 50–200 ms | 用户能感知卡顿 | 告警 |
| > 200 ms | 请求开始排队 | 严重告警 |

**为什么这套阈值对本项目特别相关**：publicPayload() 的全量深拷贝 + syncInventoryCustomerRecords() 的全量遍历都在 event loop 上跑，且随 payload 线性增长。lag 直方图会把「payload 长大了」这件事**在用户抱怨之前**暴露出来。

### 6.3 配合 http 层的慢请求检测

【读码】server.mjs 里**没有设置** server.timeout / requestTimeout / headersTimeout，全部走 Node 默认值：

| 选项 | 默认值 |
|---|---|
| server.requestTimeout | **300000**（5 分钟） |
| server.headersTimeout | **60000** |
| server.keepAliveTimeout | **5000** |
| server.keepAliveTimeoutBuffer | **1000**（v22.19.0 新增） |

来源：https://nodejs.org/docs/latest-v22.x/api/http.html#httpcreateserveroptions-requestlistener

**注意这里有个错配**：nginx 的 proxy_read_timeout 60s 会在 60 秒无数据时切断连接，而 Node 的 requestTimeout 是 5 分钟。也就是说**慢请求在 Node 侧永远不会触发超时**，nginx 先断、Node 继续把活干完（结果没人收）。已实测：这不会抛 ERR_STREAM_WRITE_AFTER_END，也**不会导致崩溃**；代价是**白算一遍**——对一个要做 529KB 全量深拷贝的接口来说，白算一次就是几百毫秒的 event loop 被占住。

→ 建议：把 server.requestTimeout 调到 **55s**（比 nginx 的 60s 略短），让 Node 自己先放弃。理由不是防崩溃，而是**别把 CPU 浪费在已经没人要的结果上**，同时让超时在 Node 侧留下一条日志（否则你只能从 nginx 的 504 反推）。

---

## 7. 对这个项目的推荐

**前提**：单机 VPS、1~2 人团队、无 K8s、无 Docker 编排、财务数据敏感、529KB 单行状态。以下按 ROI 从高到低排。

### P0 — 不做会继续丢现场（半天内可完成）

1. **加 uncaughtExceptionMonitor + unhandledRejection，记录后让进程死。**
   不是加 uncaughtException 去「兜住」。当前 `server/router.mjs:172` 裸调用 handler、无 try/catch，任何一个 handler 同步抛错就是进程死；而现在死了之后**什么都不会留下**——进程级只有 `server.mjs:732/735` 的 SIGINT/SIGTERM 钩子，`uncaughtException` / `unhandledRejection` 各 0 处，console 只有 5 处 `error?.message`（无 stack、无时间戳）。加 20 行代码换来「知道为什么死」。

   顺带补 **`server.on("error")` 和 `server.on("clientError")`**：`server.mjs:719` 的 createServer 两者都没有，`EADDRINUSE`（端口被占，重启风暴时很常见）会以未捕获异常的形式直接打穿进程，而你只能看到一行默认栈。

2. **ExecStart 加 --report-uncaught-exception。**
   零依赖拿到崩溃瞬间的完整 JS/native 栈 + heap 统计。配合 --report-directory 落到 shared/reports。

3. **崩溃检测三件套**（一个 cron 脚本即可）：

       systemctl show xinke-oa -p NRestarts -p ActiveState -p ExecMainStatus
       journalctl -u xinke-oa -b -p err --no-pager | tail -50

   NRestarts 增长或 ActiveState=failed 就告警。**特别注意**：当前 unit 用默认的 StartLimitBurst=5 / IntervalSec=10s，**10 秒崩 5 次就永久停住不再重启**，且没有任何提示。建议显式写 StartLimitIntervalSec=60 + StartLimitBurst=10，并加 OnFailure= 告警。

### P1 — 一周内（投入小、直接省带宽和排障时间）

4. **nginx 开 gzip。** 232 实测 500KB → 46KB（合成数据 0.092，真实数据按 0.15~0.18 保守估）。前端 15 秒轮询 529KB 明文，单客户端 **114MB/小时**；开了之后约 **17~20MB**。这是**性价比最高的一处改动**，一行配置。
   先上 232 核实生产是否真的没开：`nginx -T | grep -E 'gzip|proxy_read_timeout'`（232 上的 nginx 是在跑的，别重启）。

5. **pino + pino-http + genReqId（randomUUID）。**
   - pino() 默认输出 stdout → systemd 自动进 journald，**不用自己管轮转**
   - logger(req, res) 套在 createServer 外层，**不改 router.mjs**
   - genReqId: () => randomUUID()（默认的整数 id 在多实例下会撞，官方 README 明确警告）
   - 用 AsyncLocalStorage + pino mixin 做零传参的 requestId 关联
   - **绝对不要 log 529KB payload**，只记 payloadBytes / version / durationMs

6. **monitorEventLoopDelay({ resolution: 20 }) 常驻 + 每 60 秒打一行 p50/p99/max 后 reset()。**
   这是你们唯一能在「用户抱怨之前」发现 payload 长大的指标。阈值先用 p99 > 50ms 告警、> 200ms 严重（业界经验值，非官方标准）。
   **注意 §6.1.1 的采样陷阱**：必须常驻 enable + 周期读取，不能「进重活前 enable、出来 disable」——232 上实测那样永远是 0 或 NaN。实测基线：500KB payload 的读路径同步开销 14ms（parse 7.16 + 深拷贝 2.07 + stringify 5.11），阻塞 500ms 时直方图 max 能记到 503.6ms，所以这套监控**确实抓得到问题**。

7. **server.requestTimeout = 55000。** 现在 Node 是 5 分钟、nginx 是 60 秒，nginx 先断而 Node 还在把 529KB 全量深拷贝算完（结果没人收）。**不是崩溃风险**（已实测不抛错），是纯粹浪费 event loop + 超时只留在 nginx 侧、Node 日志里看不见。

### P2 — 需要单独排期（是架构问题，不是可观测性问题）

8. **1MB 的请求体上限是悬崖。** server/http.mjs:61 的 readJsonBody 默认 maxBytes = 1MB，而 config.mjs:70 的 STATE_MAX_BYTES 是 5MB —— 两个数字不一致，且 529KB 已经吃掉一半。payload 再涨一倍就全线 PAYLOAD_TOO_LARGE。**至少先让两个上限一致，并加一个「payload 超过 800KB」的告警**。

9. **单行全量状态的真问题是四份写，不是序列化。** 232 实测 500KB payload：parse 7.16ms、深拷贝 2.07ms、stringify 5.11ms，合计 14.35ms —— 换 faster-json / CBOR 顶多省 2~3ms，**没有意义**。真正的大头是每次编辑重写 ~2MB（undo + redo + 溢出页 + binlog full），并且行锁让所有写串行。可考虑的最小改动：
   - binlog_row_image=minimal（如果开了 row-based binlog 且没有依赖 full 的消费方）
   - 把 15 秒轮询改成 SSE/长轮询，或让前端带 If-None-Match 走 304
   - 长期：按业务域拆表（Azure 的 "Separate data according to its use"），但这是大工程，**不要和可观测性改造混在一次上线里**

10. **OpenTelemetry：现在不上。** Traces/Metrics 已 Stable，但：ESM 需要 --experimental-loader（官方文档主体仍假设 CJS）、auto-instrumentations-node 带 49 个依赖并 monkey-patch 所有库、单机场景官方说 "you can get decent results without a collector"。对 1~2 人团队，**先把 P0/P1 做完**（它们能回答 80% 的问题），等真出现「跨服务调用链说不清」时再上。届时也不需要 collector，直接 OTLP 打后端。

---

## 8. 可以直接抄的最小骨架（已在 232 验证跑通）

下面这段是**去掉 pino 依赖**的最小可用版本（零新增依赖，只用 node 内置模块），232 上实测跑通。要上 pino 时把 `log()` 换成 `logger.info()` 即可，结构不变。

    import http from 'node:http';
    import { AsyncLocalStorage } from 'node:async_hooks';
    import { randomUUID } from 'node:crypto';
    import { monitorEventLoopDelay } from 'node:perf_hooks';

    const als = new AsyncLocalStorage();

    // 1) 极简结构化 logger（不想上 pino 时的最小实现）
    const log = (level, msg, extra = {}) => {
      process.stdout.write(JSON.stringify({
        t: new Date().toISOString(), level, msg,
        reqId: als.getStore(), pid: process.pid, ...extra,
      }) + '\n');
    };

    // 2) 进程级兜底：记录 + 让进程死（不要试图恢复）
    process.on('uncaughtExceptionMonitor', (err, origin) => {
      log('fatal', 'uncaughtException', { origin, stack: err?.stack || String(err) });
    });
    process.on('unhandledRejection', (reason) => {
      log('fatal', 'unhandledRejection', { stack: reason?.stack || String(reason) });
      process.exit(1);          // 不假装没事继续跑
    });

    // 3) event loop lag：常驻 enable，周期读取后 reset（见 §6.1.1）
    const lag = monitorEventLoopDelay({ resolution: 20 });
    lag.enable();
    setInterval(() => {
      log('info', 'eventLoopLag', {
        p50: +(lag.percentile(50) / 1e6).toFixed(1),
        p99: +(lag.percentile(99) / 1e6).toFixed(1),
        max: +(lag.max / 1e6).toFixed(1),
      });
      lag.reset();
    }, 60000).unref();

    // 4) 请求级：requestId + 耗时 + 慢请求
    const server = http.createServer((req, res) => {
      const id = randomUUID();
      als.run(id, () => {
        const t0 = process.hrtime.bigint();
        res.on('finish', () => {
          const ms = Number(process.hrtime.bigint() - t0) / 1e6;
          log(ms > 200 ? 'warn' : 'info', 'request', {
            method: req.method, path: req.url, status: res.statusCode, ms: +ms.toFixed(1),
          });
        });
        try {
          router(req, res);            // ← 对应 server/router.mjs 的调用
        } catch (e) {                  // 同步抛错 → 500，不再打穿进程
          log('error', 'handlerSyncThrow', { stack: e?.stack || String(e) });
          if (!res.headersSent) { res.writeHead(500); res.end('{"error":"internal"}'); }
        }
      });
    });

    // 5) server 层错误（现在完全没有，见 §1.3）
    server.on('clientError', (err, socket) => {
      log('warn', 'clientError', { code: err.code });
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    });
    server.on('error', (err) => { log('fatal', 'serverError', { code: err.code, stack: err.stack }); process.exit(1); });

    server.listen(8787);

### 232 上的实测验证输出

    --- 正常请求 ---
    {"t":"...","level":"info","msg":"request","reqId":"2e8f0355-...","method":"GET","path":"/ok","status":200,"ms":3.5}
    200 {"ok":true,"reqId":"2e8f0355-..."}

    --- 同步抛错 ---
    {"t":"...","level":"error","msg":"handlerSyncThrow","reqId":"2ccdfa99-...","stack":"Error: sync boom\n    at route ..."}
    {"t":"...","level":"info","msg":"request","reqId":"2ccdfa99-...","path":"/boom","status":500,"ms":1.3}
    500 {"error":"internal"}

    --- 进程仍活着 ---
    200 {"ok":true,"reqId":"a1ab9359-..."}

三个关键点都被验证到了：
1. **同步抛错不再打穿进程** —— 返回 500，进程继续服务（对比 §1.3 的 exit=1）
2. **reqId 贯穿日志与响应体** —— ALS 在 http 回调外层的 `als.run()` 里种下，handler 内部任何深度都能 `als.getStore()` 拿到，**不用改 router 签名**
3. **栈被完整记录下来** —— `handlerSyncThrow` 那行有完整调用栈，不再是 `error?.message` 一句话

### 迁移到本项目的具体落点

| 骨架里的位置 | 本项目对应文件 | 改动量 |
|---|---|---|
| `http.createServer(...)` 外层 | `server.mjs:719` | 改 1 行 → 包一层 |
| `router(req, res)` | `server/router.mjs:172` 的调用点 | **不用改**，try/catch 在外层 |
| `process.on(...)` 三条 | `server.mjs` 文件头 | 新增 ~10 行 |
| `server.on('error'/'clientError')` | `server.mjs:719` 之后 | 新增 ~6 行 |
| `log()` | 替换 5 处 `console.error` | 5 处替换 |
| `monitorEventLoopDelay` | `server.mjs` 文件头 | 新增 ~10 行 |

**总计约 40 行新增 + 5 处替换，不碰 router、不碰 handler、不碰状态存储。** 这是 P0/P1 的全部工作量。

### 一句话

**先让崩溃留下证据（P0），再让日志能查（P1-5），最后才谈架构（P2-9）。** 当前最大的风险不是性能，是「崩了之后什么都不知道」—— Restart=always 会默默把服务拉起来，而 StartLimitBurst=5/10s 会在连续崩溃时把它彻底停掉，两种情况你们现在都收不到任何信号。
