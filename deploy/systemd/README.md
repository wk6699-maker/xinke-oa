# 部署单元（票 04）

`deploy/systemd/` 放运行期诊断需要的 systemd 侧配置，是 `infra/xinke-oa.service`
的完整版（补上崩溃报告与重启上限）。

**这套单元面向 `/home/xinke-oa` 那台生产机**，也就是 `infra/xinke-oa.service` 与
`scripts/deploy-production.ps1` 共同的约定：系统级单元、`User=xinke-email`、
`WorkingDirectory=/home/xinke-oa/current`。

**232 测试机不是这套。** 它当前跑的是用户级单元
`~/.config/systemd/user/xinke-oa-232-test.service`：`WorkingDirectory=/home/wangke/xinke-oa`、
`ExecStart=/home/wangke/.local/node22/bin/node server.mjs`、`Restart=always`、
`RestartSec=3`，重启上限仍是 systemd 默认的「10 秒 5 次」。路径、用户、单元作用域都不同，
所以**本目录的单元直接拷到 232 上跑不起来**，需要按 232 的实际路径改写一份；
在那之前，232 上的行为不会因为本目录的文件而改变。

| 文件 | 安装位置 | 作用 |
| --- | --- | --- |
| `xinke-oa.service` | `/etc/systemd/system/xinke-oa.service` | 服务单元：崩溃报告、重启上限、日志进 journald |
| `xinke-oa-reports.conf` | `/etc/tmpfiles.d/xinke-oa-reports.conf` | 崩溃报告目录的创建与 30 天保留 |

## 崩溃报告放在哪

`/home/xinke-oa/shared/var/reports`。三点原因：

1. **在仓库之外**：报告含完整内存快照与堆栈，是运行时产物，不能进版本库，也不能被下一次部署覆盖。本地开发时 `server.mjs` 的默认落点是 `data/reports`，该目录已被 `.gitignore` 忽略。
2. **不在 `current/` 里**：`current` 是部署切换的符号链接目标，放在它里面等于每次发版都丢一次崩溃现场。
3. **可写**：单元里 `ProtectSystem=full` 只把 `/usr`、`/boot`、`/efi`、`/etc` 设为只读，`/home` 本来可写，但 `ReadWritePaths` 仍显式列出该目录，避免将来把 `ProtectSystem` 提到 `strict` 时静默失败。

`--report-directory` 与 `NODE_REPORTS_DIR` 必须指向同一个目录。Node 不会自己创建缺失的报告目录（实测 `Failed to open Node.js report file ... (errno: 2)` 之后报告直接丢失），所以 `server.mjs` 启动时会先 `mkdirSync` 这个目录并把它记进 `runtime_started` 日志行；两者不一致时报告会写到一个没人清理、也没人知道的地方。

## 保留策略

崩溃报告只在进程真崩溃时产生，量级是「每次崩溃一个 JSON」。保留 30 天，由
`systemd-tmpfiles` 在进程之外按天删。不把清理逻辑放进应用：崩溃路径上不该再跑业务代码。

日志本身不落文件，走 stdout → journald，轮转与压缩由 systemd 负责（spec 第 31 条）。

## 查日志

每行是一条 JSON（NDJSON），字段摊平在顶层，直接进 `jq` 就能筛。

下面的命令按生产机的系统级单元写（`journalctl -u xinke-oa`）。在 232 上要换成用户级
unit，加 `--user` 并改单元名：`journalctl --user -u xinke-oa-232-test -o cat …`。

```bash
# 今天的异常（level 50=error、60=fatal），带时间戳换算成可读时间
journalctl -u xinke-oa -o cat --since today \
  | jq -R 'fromjson? | select(.level >= 50) | {time, event, reqId, msg}'

# 追一个请求：先按 reqId 取回它写过的每一行
journalctl -u xinke-oa -o cat --since today \
  | jq -R 'fromjson? | select(.reqId == "3f1c…")'

# 事件循环延迟的时间序列（-r 去掉 JSON 字符串的引号）
journalctl -u xinke-oa -o cat --since -1h \
  | jq -Rr 'fromjson? | select(.event == "event_loop_lag") | [.time, .p50, .p99, .max] | @tsv'
```

**必须用 `-R` + `fromjson?`，不能裸 `jq 'select(...)'`。** journald 里混着不是 JSON 的行：进程启动早期（dotenv 之前）的 `console.error`、Node 自己的警告、`--report-uncaught-exception` 的 stderr 输出。裸 `jq` 读到第一行非 JSON 就报
`jq: parse error: Invalid numeric literal at line 3, column 28` 并停止输出——它把已经匹配上的结果也一起吞掉，看着像「今天没有错误」。实测如此。

`time` 是 epoch 毫秒（`pino.stdTimeFunctions.epochTime`）。`jq` 的 `strftime` 按 **UTC** 解释，直接 `(.time / 1000 | strftime("%Y-%m-%dT%H:%M:%S"))` 会得到比北京时间早 8 小时的时刻（实测：本机 20:47 的时刻打印成 12:47）。要按本地时间看就显式补偿：

```bash
jq -Rr 'fromjson? | select(.level >= 50)
  | ((.time / 1000 + 28800) | strftime("%Y-%m-%dT%H:%M:%S")) + "+08:00"'
```

## 重启上限

`StartLimitIntervalSec=10min` + `StartLimitBurst=20`。systemd 默认「10 秒内启动 5 次即永久停住」，一次代码级崩溃循环会把问题从「崩溃」升级成「整站下线」。放宽到 10 分钟 20 次，仍然能在真死循环时停手，但偶发连续崩溃不需要人工 `systemctl reset-failed`。

数值与 `docs/observability-spec.md` 早前提的 `StartLimitIntervalSec=60` + `StartLimitBurst=10` 不同，是有意的偏离：spec 那一版按「60 秒 10 次」算，窗口太短，一次依赖抖动引起的连环重启就足以触顶并停手，反而让崩溃循环更难被观察到。改成 10 分钟 20 次后，触发阈值仍是约 30 秒一次崩溃，真死循环照样会停手，但给瞬时抖动留出了余量。spec 是方案阶段的文档，实施按此调整。
