<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-LABELS: bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-b657e714-5989217 -->
<!-- DSH-CREATED: 2026-12-08T21:27:07.634Z -->
# 21: 遥测轮转在生产路径永不触发——JSONL 只增不减

**What to build:** 

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 生产路径上确实有人定期调用轮转（timer / 写入钩子 / 启动定时器，三选一并说明理由）
- [ ] `npm run telemetry:clean` 可用
- [ ] `infra/` 下补齐 spec:631 要求的 logrotate 模板（若选 (b)）
- [ ] 232 实测：文件涨过 20 MB 自动切分、新文件从完整行开始、证据写进验收文档
- [ ] 切分与删除都不误伤当天正在写的文件
- [ ] 门禁全绿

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


## 进度
