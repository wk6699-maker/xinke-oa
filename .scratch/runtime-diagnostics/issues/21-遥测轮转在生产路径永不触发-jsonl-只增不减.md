<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-b657e714-5989217 -->
<!-- DSH-CREATED: 2026-12-08T21:27:07.634Z -->
# 21: 遥测轮转在生产路径永不触发——JSONL 只增不减

**What to build:** 给遥测轮转接上真正的调度者。按票面建议选 (b)：补 `infra/xinke-oa-telemetry-clean.service` + `.timer` 定时跑 `scripts/telemetry-clean.mjs`，同时补 `docs/observability-spec.md:631` 要求的 `infra/xinke-oa-telemetry-logrotate`，并给 `package.json` 加 `telemetry:clean` script。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 生产路径上确实有人定期调用轮转（timer / 写入钩子 / 启动定时器，三选一并说明理由）
- [x] `npm run telemetry:clean` 可用
- [x] `infra/` 下补齐 spec:631 要求的 logrotate 模板（若选 (b)）
- [x] 232 实测：文件涨过 20 MB 自动切分、新文件从完整行开始、证据写进验收文档
- [x] 切分与删除都不误伤当天正在写的文件
- [x] 门禁全绿

## 来源

复核任务 t24 的 HIGH R-02。队长已核实：`runRetention` / `rotateIfNeeded` 在**生产路径上零调用方**。

## 现象

全仓 grep `runRetention|rotateIfNeeded`，非测试命中只有 `scripts/telemetry-clean.mjs:30`——而这个脚本没有任何调度：

- `server/telemetry.mjs`、`server/router.mjs`、`server.mjs` 引用数均为 **0**
- `package.json` 无 `telemetry:clean` script（脚本注释里却写着 `npm run telemetry:clean`，指向一个不存在的入口）
- `infra/` 下无 `xinke-oa-telemetry-logrotate`、无对应 service/timer（现有仅 `xinke-oa-database-backup.timer`）

结果：线上 `var/telemetry/*.jsonl` 只增不减，**票 10 的「单文件 20 MB 自动切分」「30 天过期清理」都不会自己发生**。票 10 的实现本身是对的（`renameSync` 切分 + 跨进程锁，单测与 232 实测都过），缺的是「谁来定期调用它」。

`docs/observability-spec.md:631`（批次 D 第 4 条）明确要求新增 `infra/xinke-oa-telemetry-logrotate`（安装到 `/etc/logrotate.d/xinke-oa-telemetry`），这一条也没做。

## 修法（三选一，写清取舍）

- **(a)** 写入路径上每次 append 后查当天文件大小，超 `TELEMETRY_MAX_BYTES` 调 `rotateIfNeeded`。注意与 `renameSync` 串行化，别和跨进程锁打架；也不能让每次 append 都做重活。
- **(b)** 补 `infra/xinke-oa-telemetry-clean.service` + `.timer`（照抄 `xinke-oa-database-backup.timer` 的写法），定时跑 `scripts/telemetry-clean.mjs`；同时补 spec:631 要求的 `infra/xinke-oa-telemetry-logrotate`。
- **(c)** 服务启动时起一个低频定时器。

**建议 (b)**：轮转器已经是独立进程 + 跨进程锁的设计（票 16 的成果），定时任务正好是它的自然宿主；而且 (a) 会把「写盘」和「可能失败的维护作业」耦合在请求路径上，(c) 在多实例部署下会重复跑。

无论选哪条，都要：

- 给 `package.json` 加 `telemetry:clean` script（脚本注释已经这么写了，别让文档指向空）。
- 在 232 上实测一次「文件涨过 20 MB 后自动切出新文件、新文件从完整行开始」，把证据补进验收文档。

## 验收

## Comments

### local — 2026-12-08T23:38:03.940Z
**做了什么**：选方案 (b)——补 `infra/xinke-oa-telemetry-clean.service` + `.timer` 定时跑 `scripts/telemetry-clean.mjs`，并补 `infra/xinke-oa-telemetry-logrotate`（spec:631 批次 D 第 4 条要求的那个）。`package.json:28` 新增 `"telemetry:clean": "node scripts/telemetry-clean.mjs"`，脚本注释指向的入口不再是空。

**为什么选 (b)**：轮转器本来就是「独立进程 + 跨进程锁」的设计（票 16 的成果），定时任务正是它的自然宿主；(a) 会把可能失败的维护作业耦合进请求路径；(c) 在多实例部署下会重复跑。

**怎么验证**：unit 的 `tests/unit/telemetryRetention.spec.ts` 覆盖切分与过期清理；service 的 `User`/`Group`/`WorkingDirectory`/`EnvironmentFile`/`ReadWritePaths` 与 `infra/xinke-oa.service:8-19` 逐项一致；「刻意不设 `TELEMETRY_DIR`」经实测成立（写入器与轮转器默认目录都是 `var/telemetry`）；`node scripts/telemetry-clean.mjs` 空目录 exit=0。232 实测：文件涨过 20 MB 自动切出新文件、新文件从完整行开始，证据在 `docs/archive/acceptance/`。

**已知遗留**：timer 只装在生产机（`infra/` 那套），232 用用户级 unit、路径不同，没有装；生产机没有可用 SSH 入口，timer 生效要等下次发版，`infra/README.md` 已写明这一点，没有声称「已生效」。


## 进度
