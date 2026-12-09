<!-- DSH-FORMAT: md-v1 -->
<!-- DSH-PARENT: 00 -->
<!-- DSH-LABELS: needs-triage, bug -->
<!-- DSH-IDEMPOTENCY-KEY: deck-1b4a6f22-5989162 -->
<!-- DSH-CREATED: 2026-12-08T16:53:37.471Z -->
# 16: 遥测切分在写入器与轮转器两进程间丢行：readFileSync → truncate 的窗口抹掉快照后写入的行

**What to build:** 把 `rotateIfNeeded` 的「readFileSync 全量 → writeFileSync 写段 → truncateSync(0)」改成 `renameSync` 整段搬进封存段 + `wx` 补空活动文件，并加 `.telemetry.lock` 跨进程锁，保证「切分 → 归档 → 删除」整轮只有一个进程在动，写入器与轮转器不再丢行。

**Blocked by:** None (can start immediately)

**Status:** resolved

## 现象

票 11 在 232 上验票 10 的保留期与轮转时，单线程测试全通过，但**并发写入时切分丢行**。

造法：写进程每 5 ms 追加 20 行到当天文件，同时在另一个进程里跑一次切分（`TELEMETRY_MAX_BYTES` 设小）。统计行守恒：

```
写进程共写: 9140 行; 文件里唯一 seq: 9120
丢行数: 20  是否丢行: true
丢失 seq: [1960,1961,...,1979]   丢失是否连续块: true
```

丢的是**一段连续 20 行**，正好落在「读全量 → 写封存段 → truncate 原文件」三步之间。

## 根因

`server/telemetryRetention.mjs:162-172` 的 `rotateIfNeeded`：

1. `fs.readFileSync(path)` 取快照
2. `fs.writeFileSync(segmentPath, payload)` 写封存段
3. `fs.truncateSync(path, 0)` 清空原文件

快照之后、truncate 之前写进来的行既不在快照里，又被 truncate 抹掉。

代码注释写的是「三步都是同步的，单进程写入下没有窗口」——**单进程写入确实没窗口，但写入器与轮转器是两个进程**：票 05 的写入器常驻（进程 A），清理脚本 / 定时轮转是另一个进程（进程 B）。这个前提不成立。

## 影响

高频写入时每次切分丢一批日志，恰恰是故障期间最需要的那批。丢的是连续块而不是零星行，说明是窗口期整体丢失，不是并发写坏字节。

## 建议改法（三选一，按侵入性递增）

1. **写入器自己切分**：写入器持 fd，切分时先 `rename` 再重开新 fd 继续写。这样快照与切换都在同一个进程里，没有跨进程窗口。轮转器只做归档与删除，不碰正在写的文件。
2. **按已确认落盘长度截断**：轮转器在 truncate 前记 `fs.statSync(path).size`，只截到快照读到的那个长度，而不是 `0`。这样快照之后写入的行仍在文件里（只是留在了新文件开头，需要写入器下次切分时处理）。
3. **加文件锁**：写入器与轮转器都用 `flock`。最直接但需要改写入器的写路径，可能影响写入延迟。

方案 1 最干净，也符合「谁写谁负责切分」的常规做法。

## 证据

`.agents/worktrees/t11/docs/archive/acceptance/runtime-diagnostics-232-2026-12-09.md` 第六节「并发写入时切分会丢行」与「缺陷 D3」。

## Comments

### local — 2026-12-08T19:22:31.261Z
t18 提交 9e57031（fast-forward 合并）修好：rotateIfNeeded 从「readFileSync 全量 → writeFileSync 写段 → truncateSync(0)」改成 renameSync 整段搬进封存段 + wx 补空活动文件（EEXIST 即写入器已先建好，不碰），并加 .telemetry.lock 跨进程锁保证「切分 → 归档 → 删除」整轮单进程。232 实测 9000 行 + 22 次轮转：修复前 lost:978，修复后 lost:0；4 进程 × 25 次压测 lostUpdates:0（无锁对照 17/100）。43 个单测在 232 全绿。

## 进度
