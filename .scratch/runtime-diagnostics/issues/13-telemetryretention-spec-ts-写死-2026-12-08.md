<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: ready-for-agent, bug, needs-triage -->
<!-- DSH-IDEMPOTENCY-KEY: deck-b7175d3c-5989154 -->
<!-- DSH-CREATED: 2026-12-08T16:14:09.434Z -->
# 13: telemetryRetention.spec.ts 写死 2026-12-08，过本地午夜后 gate 必红

**What to build:** 拆掉 `tests/unit/telemetryRetention.spec.ts` 的午夜时间炸弹，让本机（UTC+8）与 232（UTC）在任何时刻跑 `npm run gate` 都绿。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 本机 `npx vitest run tests/unit/telemetryRetention.spec.ts` 全绿，且不再依赖写死的 `2026-12-08`
- [ ] 「手动清理脚本」用例的「今天」文件名由 `telemetryDateKey(() => new Date())` 现算，`daysAgoKey` 基于真实今天
- [ ] 其余 describe 仍用注入的固定 `NOW`，未被改动
- [ ] 断言强度未降低（只剩今天活文件 / 删除 3 个 / freedBytes 各 4096 / summary.freedBytes=4096*3）
- [ ] 未修改 `scripts/` 与 `server/` 下任何产品代码
- [ ] 232 上同一文件全绿
- [ ] 本机 `npm run gate` exit=0（当前被这条挡住）

## 缺陷

`tests/unit/telemetryRetention.spec.ts` 的「手动清理脚本 > 执行后磁盘占用下降，stdout 里能 jq 出删除记录」把「今天」写死：

- `:38` `const TODAY = '2026-12-08';`
- `:37` `const NOW = () => new Date(2026, 11, 8, 10, 0, 0);`

但这条用例调的是**真实子进程** `scripts/telemetry-clean.mjs`，脚本里是 `now: () => new Date()`，不受注入的 `NOW` 影响。

一旦系统时钟走过本地午夜进入 `2026-12-09`，那个「今天的 8 字节活文件」`2026-12-08.jsonl` 就被脚本视为「昨天」，归档成 `2026-12-08.jsonl.gz`（gzip 头 20 字节 + 8 字节内容 = 28 字节），于是：

```
FAIL tests/unit/telemetryRetention.spec.ts > 手动清理脚本 > 执行后磁盘占用下降，stdout 里能 jq 出删除记录
AssertionError: expected 28 to be 8
 ❯ tests/unit/telemetryRetention.spec.ts:450:19
```

实测（2026-12-09 00:08，本机 UTC+8）：`npx vitest run tests/unit/telemetryRetention.spec.ts` → **1 failed | 34 passed**。

**这是时间炸弹：每天本地午夜后必红。** 232 用 UTC，比本地晚 8 小时，所以 232 在本地 08:00 之前还是 `2026-12-08`、暂未触发——也就是说这条用例在两端会在一天里的不同时段各自红一次。

## 根因

「注入时钟」与「真跑子进程」混在同一个用例里：前半部分（构造过期文件）用注入的固定 `NOW`/`TODAY`，后半部分（`runCleanScript`）用的是真实时钟。两边对「今天」的认知不一致，只在固定日期当天成立。

## 修法

**只改测试，不改产品代码**（`scripts/telemetry-clean.mjs` 与 `server/telemetryRetention.mjs` 一行不动）。

- 「手动清理脚本」这个 describe 里的「今天」必须跟随真实时钟：文件名用 `telemetryDateKey(() => new Date())` 现算，`daysAgoKey` 也基于真实今天算（40/41/42 天前）。不要写死任何日期。
- 其他 describe（配置、轮转、归档、删除）继续用注入的固定 `NOW`——它们不跑子进程、不受真实时钟影响，不要动。
- **断言不能放宽**：仍要断言「只剩今天那个活文件」「删除 3 个」「freedBytes 各 4096」「`summary.freedBytes = 4096*3`」。若因用真实时钟导致跑的过程中跨了午夜而抖动，改用「先算 key、断言前后一致」的写法，但不降低断言强度。


## 验证

- 本机 `npx vitest run tests/unit/telemetryRetention.spec.ts` → 全绿
- 232 上同命令 → 全绿
- 本机 `npm run gate` → exit=0

## 来源

票 12 的实现者 impl-d 在跑本机 gate 时发现并报告，与票 12（`endpoint.spec.ts` 的 ENOTDIR 清理）无关。

## 进度
