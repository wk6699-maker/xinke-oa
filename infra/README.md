# 生产机运维配置

`infra/` 放的是 **`/home/xinke-oa` 那台生产机**上的运维配置：systemd 单元、
logrotate 规则、nginx 站点、备份脚本、数据库监控插件。它们不是应用代码，
不会被 `npm run gate` 覆盖，也**不会**被 `scripts/deploy-production.ps1` 部署 ——
`infra/` 里的文件需要有人 `install` 到 `/etc/` 下并 `systemctl daemon-reload`。

约定与 `scripts/deploy-production.ps1` 一致：系统级单元、`User=xinke-email`、
`WorkingDirectory=/home/xinke-oa/current`、持久数据在 `/home/xinke-oa/shared/`。

## 232 测试机不是这套

232（`10.1.5.232`）跑的是**用户级单元** `~/.config/systemd/user/xinke-oa-232-test.service`：
`WorkingDirectory=/home/wangke/xinke-oa`、`ExecStart=/home/wangke/.local/node22/bin/node server.mjs`、
`Restart=always`、`RestartSec=3`。路径、用户、单元作用域都不同，**本目录的单元直接拷到
232 上跑不起来**，需要按 232 的实际路径改写一份。同一个坑 `deploy/systemd/README.md` 也写了
一遍 —— 两处口径必须一致，改一处就改另一处。

排查 232 上的问题时用 `--user`：

```bash
journalctl --user -u xinke-oa-232-test -o cat --since today
```

## 文件

| 文件 | 安装位置 | 作用 |
| --- | --- | --- |
| `xinke-oa.service` | `/etc/systemd/system/` | 服务单元（基础版）。`deploy/systemd/xinke-oa.service` 是它的完整版，补了崩溃报告与重启上限，**优先用那一份**。 |
| `oa.xinke518.com.nginx` | `/etc/nginx/sites-enabled/20-xinke-oa.conf` | 站点配置。注意仓库这份模板写的是 `proxy_read_timeout 60s`，而 **232 上实测是 120s** —— 两者不一致，服务端 55 秒超时（`server.mjs` 的 `server.timeout`）按 120 秒那侧留的余量，不是按模板里的 60 秒。 |
| `xinke-oa-gzip.conf` | `/etc/nginx/conf.d/xinke-oa-gzip.conf` | 响应压缩参数（`gzip_types` 等）。**不含 `gzip on;`** —— 那行已在 `nginx.conf` 的 `http` 段，重复声明会让 `nginx -t` 报 duplicate。见下面「响应压缩」一节。 |
| `xinke-oa-database-backup.service` / `.timer` | `/etc/systemd/system/` | 每天 03:45 dump 全库与附件。 |
| `xinke-oa-telemetry-clean.service` / `.timer` | `/etc/systemd/system/` | 每天 04:15 跑一轮遥测 JSONL 的切分、压缩归档、按保留期删除。见下一节。 |
| `xinke-oa-telemetry-logrotate` | `/etc/logrotate.d/xinke-oa-telemetry` | 遥测的 logrotate 规则。**默认不装**，理由见下一节。 |
| `xinke-oa-slow-logrotate` | `/etc/logrotate.d/` | MariaDB 慢查询日志，保留 7 天。 |
| `70-xinke-oa-monitoring.cnf` | `/etc/mysql/mariadb.conf.d/` | MariaDB 慢查询与监控参数。 |
| `backup-oa-database.sh` | `/usr/local/sbin/xinke-oa-database-backup` | 备份脚本本体。 |
| `EMAIL_SMTP_SETUP.md` / `iredmail/` | — | 邮件服务器与 SMTP 配置说明。 |

## 响应压缩：`gzip on` 早就有，`gzip_types` 一直是注释

生产 `/etc/nginx/nginx.conf` 的 `http` 段第 47 行写着 `gzip on;`，紧接着第 49–54 行的
`gzip_vary` / `gzip_proxied` / `gzip_comp_level` / `gzip_buffers` / `gzip_http_version` /
`gzip_types` **全部被注释掉**。nginx 在没配 `gzip_types` 时只压 `text/html`，而本站
的 `index.html` 只有几 KB —— 真正吃流量的 JSON 接口、JS、CSS 全都原样传输。

`xinke-oa-gzip.conf` 补的就是这些参数。**它不含 `gzip on;`**：那行已经在
`nginx.conf` 的 `http` 段里，nginx 对 `gzip` 指令不允许同一上下文重复声明，多写一次
`nginx -t` 会直接报 `"gzip" directive is duplicate`。

### 实测影响（2026-12-12，生产机，`curl -w '%{size_download}'` 实测）

| 资源 | 现状传输 | gzip -6 后 | 比例 |
| --- | --- | --- | --- |
| `/api/state`（JSON，需登录） | 564,390 B | 93,410 B | **17%** |
| `assets/index-*.js` | 498,215 B | 139,890 B | 28% |
| `assets/index-*.css` | 178,272 B | 29,838 B | 17% |
| `assets/react-vendor-*.js` | 221,994 B | 69,021 B | 31% |
| `assets/InventoryPanel-*.js` | 162,397 B | 41,533 B | 26% |

单用户首屏：JS 498,215 + react 221,994 + CSS 178,272 = **898,481 B**，gzip 后
**238,749 B**（27%）。

`/api/state` 是最大收益项：前端每 15 秒轮询一次，单用户每小时 240 次，
未压缩时 **129 MB**，压缩后 **21 MB**。

### 安装

```bash
sudo cp infra/xinke-oa-gzip.conf /etc/nginx/conf.d/xinke-oa-gzip.conf
sudo nginx -t
sudo systemctl reload nginx
```

回滚就是删掉这个文件再 reload。放进 `conf.d/` 而不是改 `nginx.conf` 本体，是因为
`nginx.conf` 末尾有 `include /etc/nginx/conf.d/*.conf;`，效果相同但更易回滚，也不会
被 `nginx.conf` 的升级覆盖。

## 遥测保留期：timer 是主路径，logrotate 默认不装

遥测 JSONL（`<repo>/var/telemetry/YYYY-MM-DD.jsonl`）的轮转与保留**有两套实现**，
生产上只启用第一套：

1. **`xinke-oa-telemetry-clean.timer` → `scripts/telemetry-clean.mjs`（启用这一套）**
   跑的是 `server/telemetryRetention.mjs` 的 `runRetention`：活动文件超过 20 MB 就
   `rename` 原子切分到 `<日期>.<n>.jsonl`，接着 gzip 归档，最后删掉早于 30 天的段。
   之所以做成独立进程 + 跨进程锁（票 16），而不是在写入路径上顺手做：切分、归档、
   删除都可能失败，把它们塞进请求路径等于让「写一行日志」有机会拖慢一次 HTTP 请求。
   定时任务正好是这套设计的自然宿主。

2. **`xinke-oa-telemetry-logrotate`（仓库里有，默认不装）**
   spec 6.3 点名要这个文件，所以仓库里必须有据可查。但**两套轮转器盯同一个目录会打架**，
   而且症状是慢性的：我们的轮转器只认 `YYYY-MM-DD.jsonl` 与 `YYYY-MM-DD.<n>.jsonl[.gz]`
   （`server/telemetryRetention.mjs` 的 `TELEMETRY_NAME`），logrotate 轮转后会把文件改名成
   `...jsonl.1.gz` 或 `...jsonl-20261208.gz` —— 两种都匹配不上，于是这些文件既不会被归档
   流程看见，也不会被过期删除，变成永久垃圾，磁盘只增不减。这正是票 21 要修的病换个地方复发。

   只有在 systemd timer 用不了的机器上（容器、非 systemd 发行版）才改用它，步骤写在
   文件头部注释里：先 `systemctl disable --now xinke-oa-telemetry-clean.timer`，再 install，
   再 `logrotate --debug` dry-run 看它要动哪些文件。

### 安装

```bash
install -m 644 infra/xinke-oa-telemetry-clean.service /etc/systemd/system/
install -m 644 infra/xinke-oa-telemetry-clean.timer   /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now xinke-oa-telemetry-clean.timer
systemctl list-timers xinke-oa-telemetry-clean.timer   # 确认下次触发时间
journalctl -u xinke-oa-telemetry-clean -o cat --since today   # 看作业输出（NDJSON）
```

手动跑一轮（排查或临时清理）：`cd /home/xinke-oa/current && npm run telemetry:clean`。
输出是 NDJSON，直接进 `jq`：

```bash
npm run telemetry:clean | jq 'select(.event=="telemetry_retention_delete")'
```

### 单元里刻意**不设** `TELEMETRY_DIR`

写入器（`server/telemetry.mjs`）把日志落在 `<repo>/var/telemetry`，`projectRoot` 锚在
模块位置、与 cwd 无关；轮转器 `resolveRetentionConfig()` 的默认值锚在同一处。不设变量，
两边必然一致。一旦在单元里写死 `/home/xinke-oa/shared/var/telemetry` 而写入器仍写
`current/var/telemetry`，轮转器就会对着一个空目录跑，**静默失效**（退出码 0、日志正常、
什么也没切）。

`shared/var` 布局由部署脚本自己达成（`scripts/deploy-production.ps1` 远端脚本的
`$remoteScript`，紧接 `mkdir -p "$backup_dir/files" "$release_dir"` 之后、不在任何条件分支里）：

```bash
mkdir -p /home/xinke-oa/shared/var/telemetry
ln -sfn ../shared/var /home/xinke-oa/current/var
```

这一段**每次发版都跑**，因为 `current` 是 `cp -a` 覆盖重建的目标，`current/var` 软链是否
幸存不能靠猜。若遇到旧布局遗留的真实目录 `current/var`（此前写入器一直写那里），脚本会先把
内容 `cp -a` 进 `shared/var` 再 `rm -rf` 让位给软链，**首次发版不会丢现场**。

`infra/xinke-oa.service` 的 `ReadWritePaths` 已追加 `/home/xinke-oa/shared/var`，与
`deploy/systemd/xinke-oa.service` 那一份一致——否则 `ProtectSystem=full` 下写入器对软链
目标没有写权限。

注意生效时机：这两行要**下一次发版**才落到生产机上。部署脚本没跑之前，生产遥测仍落在
`/home/xinke-oa/current/var/telemetry`，`current` 重建就会丢现场。所以升级到本版本的第一次
发版，请确认远端 `/home/xinke-oa/current/var` 已经是软链（`ls -ld`）再看遥测目录。
