# 遥测轮转接入生产路径（票 21 / `#21`）

日期：2026-12-09（Asia/Shanghai）。修 `.scratch/runtime-diagnostics/issues/21-*.md`。

## 问题

`server/telemetryRetention.mjs` 的 `runRetention` / `rotateIfNeeded` **在生产路径上零调用方**。
票 10 的实现本身是对的（`renameSync` 原子切分 + 跨进程锁，单测与 232 实测都过），
缺的是「谁来定期调用」。结果是 `var/telemetry/` 只增不减：按天切的文件名靠日期变，
但超过 20 MB 的活动文件不会切段，30 天前的段也不会被删。

## 选型：systemd timer，不是写入钩子，也不是启动时定时器

三条路都试过评估，选 (b)：

| 方案 | 为什么不用 |
| --- | --- |
| (a) 写入路径上顺手做 | 把「写盘」与「可能失败的维护作业」耦合进请求：一次 gzip 或一次 unlink 失败就拖慢甚至挂住正在服务的请求。而且 `runRetention` 的语义是「一轮扫全目录」，不是「写一行顺手看看」。 |
| (b) **systemd timer（选它）** | 轮转器本来就是「独立进程 + 跨进程锁」的设计（票 16）：切分是 `rename`，归档与删除是「列清单 → 逐个处理」，两段都需要「只有我在动这个目录」。定时任务正好是这个设计的自然宿主，锁在作业之间生效，不跟请求线程抢。 |
| (c) 服务启动时起 `setInterval` | 多实例部署下每份实例各跑一遍（虽然有锁，但白跑）；实例重启会重置计时，轮转节奏跟着部署节奏抖动；进程挂了维护作业也一起停 —— 而这恰恰是最需要它继续跑的时候。 |

## 改动

| 文件 | 内容 |
| --- | --- |
| `infra/xinke-oa-telemetry-clean.service` | `Type=oneshot`、`User/Group=xinke-email`、`WorkingDirectory=/home/xinke-oa/current`、`ExecStart=/usr/bin/node scripts/telemetry-clean.mjs`、`Restart=on-failure`、`StartLimitIntervalSec=10min`/`StartLimitBurst=3`，与 `xinke-oa-database-backup.service` 同一套写法。 |
| `infra/xinke-oa-telemetry-clean.timer` | `OnCalendar=*-*-* 04:15:00`、`RandomizedDelaySec=5m`、`Persistent=true`。04:15 刻意错开 03:45 的 `xinke-oa-database-backup.timer`（那天 dump 全库与附件，磁盘 IO 重）。 |
| `infra/xinke-oa-telemetry-logrotate` | spec:631 点名要的那份规则。保留期 30 天、`maxsize 20M`，路径 `/home/xinke-oa/shared/var/telemetry/*.*.jsonl`。**默认不装**，理由见下。 |
| `infra/README.md` | 生产机 vs 232 的区分、「遥测保留期」一节、尚未落实的部署步骤。 |
| `package.json` | 加 `"telemetry:clean": "node scripts/telemetry-clean.mjs"` —— `scripts/telemetry-clean.mjs` 的注释里早就写着 `npm run telemetry:clean`，但入口不存在。 |

### 单元里刻意不设 `TELEMETRY_DIR`

写入器 `server/telemetry.mjs` 的 `telemetryDirectory()` 是 `resolve(projectRoot, 'var', 'telemetry')`，
`projectRoot` 锚在模块位置（`server/config.mjs:22`），与 cwd 无关；轮转器
`resolveRetentionConfig()` 的默认值锚在同一处。不设变量，两边必然一致。

一旦在单元里写死 `/home/xinke-oa/shared/var/telemetry` 而写入器仍写 `current/var/telemetry`，
轮转器就会对着一个空目录跑，**静默失效** —— 退出码 0、日志正常、什么也没切。那正是票 21
要修的病换个形式。spec 6.1 的 `shared/var` 布局靠部署时 `current/var -> ../shared/var`
软链达成，**这一步至今没落实**（`scripts/deploy-production.ps1` 里既没有
`mkdir -p /home/xinke-oa/shared/var/telemetry`，也没有建软链），已在 `infra/README.md` 里
如实标注为缺口，没有假装已做。

### logrotate 模板为什么默认不装

spec 6.3 写它的时候假设 logrotate 是唯一的轮转者。票 16 之后不是了。两套轮转器盯同一个
目录会打架，而且是慢性的：我们的轮转器只认 `TELEMETRY_NAME`
（`/^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.jsonl(\.gz)?$/`），logrotate 轮转后会把
`2026-12-08.1.jsonl` 改名成 `2026-12-08.1.jsonl.1.gz`（或 `dateext` 的
`...jsonl-20261208.gz`）—— **两种都匹配不上**，于是这些文件既不会被 `archiveSealedFiles`
看见，也不会被 `pruneExpired` 删除，变成永久垃圾，磁盘只增不减。

文件头部注释里给了「确实要改用 logrotate」时的步骤：先
`systemctl disable --now xinke-oa-telemetry-clean.timer`，再 install，再 `logrotate --debug` dry-run。

模板相对 spec 6.3 有两处有意改动，理由都写在注释里：

1. 通配符用 `*.*.jsonl` 而不是 `*.jsonl` —— 前者只命中封存段（`YYYY-MM-DD.<n>.jsonl`），
   **不命中当天活动文件 `YYYY-MM-DD.jsonl`**。后者还在被 `appendFile` 写，任何轮转动作
   （rename / copytruncate）都会切进写入窗口。
2. 保留 `copytruncate` 是安全的：封存段在 `rename` 那一刻起就没有写入者了，不存在 spec 6.3
   里「copy 与 truncate 之间丢行」的窗口。

## 232 实测

环境：`10.1.5.232`，node v22.23.5，代码用 `rsync -az --delete`（排除 `node_modules`、`.git`、
`var`、`dist`、`data` 等）从本票 worktree 同步到 `~/xinke-oa`。所有命令经 `ssh xinke-232` 下发。

### 1. 文件涨过 20 MB 自动切出新文件

```bash
# 造一个 20972620 字节的活动文件（> DEFAULT_MAX_BYTES = 20971520），末尾故意留半行
$ ssh xinke-232 'cd ~/xinke-oa && node /tmp/t26-probe3.mjs'
[A] BEFORE 2026-12-08.jsonl size=20972620 > 20MB(20971520) shouldRotate=true
[A] RESULT rotated=["2026-12-08.1.jsonl"] archived=["2026-12-08.1.jsonl"]
[A] FILES 2026-12-08.1.jsonl.gz 2026-12-08.jsonl
[A] SEGMENT 2026-12-08.1.jsonl.gz parsedLines=110967 malformedLines=0 firstLineIsCompleteJSON=true firstLineStartsWith={"seq":0}=true
[A] ACTIVE 2026-12-08.jsonl after size=0
```

三件事同时成立：超限后切出 `2026-12-08.1.jsonl` 并压缩归档；封存段 110967 行**全部是合法 JSON**
（末尾那半行被 `appendFileSync(path, '\n')` 补全了，`malformedLines=0`）；活动文件重建为 0 字节。

### 2. 新文件从完整行开始

```bash
$ ssh xinke-232 'cd ~/xinke-oa && node /tmp/t26-probe4.mjs'
[D] 切分后 append 一行: 2026-12-08.jsonl size=190
[D] 新文件内容 = "{\"seq\":900001,\"event\":\"telemetry_probe\",...}\n"
[D] 新文件首行是完整 JSON = true；行数 = 1
```

切分之后写入器的第一笔 `appendFile` 落进空活动文件，从第 0 字节开始、整行结束 —— 不是接着
封存段的残行续写。

### 3. 不误伤当天正在写的文件

```bash
[B] 未超限: rotated=0 archived=0 deleted=0 FILES=2026-12-08.jsonl activeUnchanged=true
[C] 40天前 2026-10-29: deleted=["2026-10-29.1.jsonl.gz","2026-10-29.jsonl"]
[C] FILES 2026-12-08.1.jsonl.gz 2026-12-08.jsonl
[C] 当天活动文件仍在且为空: exists=true size=0
[C] 当天新段仍在: exists=true
```

- 未超限时一轮 `runRetention` 什么都不做，活动文件逐字节不变（`activeUnchanged=true`）。
- 40 天前的 `2026-10-29.jsonl` 与 `2026-10-29.1.jsonl.gz` 被删；**当天的活动文件与当天刚切出
  的新段都还在**。实现上由两处保证：`archiveSealedFiles` 跳过
  `segment === null && dateKey === today`，`pruneExpired` 的截止日按 `today - (keepDays-1)` 算左边界。

### 4. `npm run telemetry:clean` 能跑

```bash
$ ssh xinke-232 'cd ~/xinke-oa && npm run telemetry:clean'
> xinke-email@0.1.0 telemetry:clean
> node scripts/telemetry-clean.mjs

{"level":30,"time":1796766285722,"event":"telemetry_retention_summary","directory":"/home/wangke/xinke-oa/var/telemetry","keepDays":30,"maxBytes":20971520,"rotated":0,"archived":0,"deleted":0,"freedBytes":0,"durationMs":30,"msg":"telemetry retention finished"}
--- exit: 0
```

`directory` 解析到 `<repo>/var/telemetry`（不是 cwd 相对的），与写入器同源。

### 5. 门禁

```bash
$ npm run gate   # exit 0
 Test Files  189 passed (189)
      Tests  1296 passed | 1 skipped (1297)
check-size: OK（扫描 344 个文件，豁免 0 个，单文件上限 1200 行）
check-boundaries: OK（扫描 321 个文件，层级 shared<types<services<hooks<components<App；src 根仅 App/main）
check-ui: 通过（令牌、公共组件、列表类、按钮白名单）
```

## 没做的事

- **没在 232 上装 timer。** 232 跑的是用户级 unit（`~/.config/systemd/user/`），路径、用户、
  作用域都与生产机不同，直接拷过去跑不起来。本票交付的是生产机配置 + 手动入口，232 上验证的是
  「作业本体能跑、切分行为正确」，不是「timer 会按点触发」。
- **没改 `scripts/deploy-production.ps1`**（不在本票 inScope）。spec:630 要求的
  `mkdir -p /home/xinke-oa/shared/var/telemetry` 与 `current/var` 软链至今未落实，
  已在 `infra/README.md` 标为已知缺口。
- **没改 `.scratch/` 下的票文件。**
