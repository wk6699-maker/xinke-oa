/**
 * 遥测 JSONL 的保留期与轮转。
 *
 * 管的是票 05 落盘的诊断遥测：`var/telemetry/YYYY-MM-DD.jsonl`（spec:12 定死的约定）。
 * **不碰**服务端进程日志 —— 那一路是 pino → stdout → journald，由 systemd 的
 * logrotate 规则切割压缩（spec:31），两套东西互不相干。
 *
 * 数值按 spec:15：按天轮转、保留 30 天、单文件超 20 MB 提前轮转、压缩归档。
 * 轮转模板抄 `docs/production-database-maintenance.md:33` 的慢查询日志规则，
 * 但**不用** logrotate 的 copytruncate：那份模板的 copytruncate 在 copy 与
 * truncate 之间会丢日志。
 *
 * 切分怎么做（票 16 改）：早先是「同步读全量 → 写封存段 → truncateSync(0)」，
 * 并在注释里声称「三步之间没有异步间隙，单进程写入下不丢字节」。**那个前提是错的**：
 * 写入器是常驻进程（`server/telemetry.mjs` 的 `appendFile`），轮转器是另一个进程
 * （`scripts/telemetry-clean.mjs`）。读完还没截断时写进来的行，既不在快照里、
 * 又被 truncate 抹掉 —— 232 上实测并发写 9140 行丢连续 20 行（seq 1960–1979）。
 *
 * 现在改成两步，都不依赖「写入器配合」：
 *   1. `renameSync` 把活动文件整体搬到封存段。rename 是原子的：此后写入器的
 *      `appendFile` 在原路径上创建新文件，不会再落进封存段；rename 之前已打开的
 *      fd 若在之后才写，那一笔落进封存段尾部 —— 数据仍然在某个文件里，不会消失。
 *   2. 用 `wx`（O_CREAT|O_EXCL）补一个空的活动文件。若写入器已经先建好了，
 *      EEXIST 说明它在写，**不碰**。绝不无条件写空文件：那会把刚追加的行截掉。
 *
 * 另外还有一把跨进程锁（`.telemetry.lock`），让两个轮转器不会同时跑：
 * 归档与删除的「读清单 → 逐个处理」同样不能交错。锁拿不到时**降级** ——
 * 记一行 error 日志、这一轮不做，绝不死等（轮转器是后台作业，不能挂住）。
 *
 * 依赖全部注入：时钟是 `now: () => Date`，文件系统默认 `node:fs` 可替换，
 * logger 由调用方给。模块内部不直接读 `Date.now()`，单测才能钉死时间。
 */
import {
  appendFileSync,
  closeSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { gzipSync } from 'node:zlib';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 单文件超过 20 MB 就提前轮转（spec:15）。 */
export const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;

/** 保留 30 天（spec:15）。 */
export const DEFAULT_KEEP_DAYS = 30;

/** 落盘目录（相对仓库根）。spec:12 定死，别改。 */
export const DEFAULT_DIRECTORY = 'var/telemetry';

/**
 * 仓库根：本文件在 `server/` 下，往上一级就是根。
 *
 * 默认目录**不能**用 `resolve('var/telemetry')` —— 那是相对 cwd 的，
 * systemd 起服务时 cwd 往往是 `/`，日志会悄悄落到 `/var/telemetry`。
 * spec:12 写的是 `<repo>/var/telemetry/`，所以锚在模块位置。
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 遥测文件名：`YYYY-MM-DD.jsonl`、`YYYY-MM-DD.<n>.jsonl`，
 * 归档后追加 `.gz`。段号从 1 递增，永不覆盖既有段。
 */
const TELEMETRY_NAME = /^(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.jsonl(\.gz)?$/;

/** 把 Date（或返回 Date 的时钟）转成本地时区的 `YYYY-MM-DD`。 */
export function telemetryDateKey(now) {
  const date = typeof now === 'function' ? now() : now;
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 解析并校验保留期配置。
 *
 * 环境变量：`TELEMETRY_DIR` / `TELEMETRY_KEEP_DAYS` / `TELEMETRY_MAX_BYTES`。
 * 非法值一律抛错并点名变量 —— 静默回落默认值会让「配了没生效」变成
 * 几个月后才发现磁盘写满的事故，这类错误必须在启动时就炸出来。
 */
export function resolveRetentionConfig(env = process.env) {
  const directory = env.TELEMETRY_DIR ? resolve(env.TELEMETRY_DIR) : join(REPO_ROOT, DEFAULT_DIRECTORY);
  const keepDays = parsePositiveInteger(env.TELEMETRY_KEEP_DAYS, 'TELEMETRY_KEEP_DAYS', DEFAULT_KEEP_DAYS);
  const maxBytes = parsePositiveInteger(env.TELEMETRY_MAX_BYTES, 'TELEMETRY_MAX_BYTES', DEFAULT_MAX_BYTES);
  return { directory, keepDays, maxBytes };
}

function parsePositiveInteger(raw, name, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (raw !== undefined && raw !== null) {
      throw new Error(`${name} 不能为空；要使用默认值请删掉这个变量`);
    }
    return fallback;
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`${name} 必须是正整数，收到的是「${raw}」`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} 必须是大于 0 的整数，收到的是「${raw}」`);
  }
  return value;
}

/**
 * 今天正在写的那个活动文件（无段号、未压缩）。
 *
 * 这是唯一「还可能被追加」的文件，删除与清空都必须绕开它 ——
 * 票面第 4 条验收就是这条。
 */
function activeFilePath(directory, now) {
  return join(directory, `${telemetryDateKey(now)}.jsonl`);
}

/** 目录里的遥测文件清单，按名字排序，非遥测文件一律忽略。 */
function listTelemetryFiles(directory, fs = defaultFs()) {
  let names;
  try {
    names = fs.readdirSync(directory);
  } catch (error) {
    if (isMissingDirectory(error)) return [];
    throw error;
  }
  return names
    .filter((name) => TELEMETRY_NAME.test(name))
    .map((name) => {
      const match = TELEMETRY_NAME.exec(name);
      return { name, dateKey: match[1], segment: match[2] ? Number(match[2]) : null, gzip: Boolean(match[3]) };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

function isMissingDirectory(error) {
  return error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

function defaultFs() {
  return {
    appendFileSync,
    closeSync,
    openSync,
    readFileSync,
    readSync,
    readdirSync,
    renameSync,
    statSync,
    unlinkSync,
    writeFileSync,
    writeSync,
  };
}

function fileSize(path, fs) {
  try {
    return fs.statSync(path).size;
  } catch (error) {
    if (isMissingDirectory(error)) return null;
    throw error;
  }
}

function directoryExists(directory, fs) {
  try {
    return fs.statSync(directory).isDirectory();
  } catch (error) {
    if (isMissingDirectory(error)) return false;
    throw error;
  }
}

/**
 * 写入器在追加前低成本问一句「该切了吗」。
 * 只看今天的活动文件大小，不做任何写入。
 */
export function shouldRotate({ directory, maxBytes, now, fs = defaultFs() }) {
  const size = fileSize(activeFilePath(directory, now), fs);
  return size !== null && size >= maxBytes;
}

/**
 * 活动文件超限时切分：整段搬进 `<date>.<n>.jsonl`，原路径重新从空文件开始。
 *
 * 为什么是 rename 而不是「读全量 → 写段 → truncate」：
 *   - 读 + 写 + 截断是三步，跨进程不原子。写入器（常驻进程）在这三步中间
 *     append 的行既不在快照里、又被 truncate 抹掉 —— 票 16 实测丢连续 20 行。
 *   - rename 只有一步，内核保证原子。之后写入器在原路径上 append 会创建新文件
 *     （`appendFile` 用 O_CREAT），不会再落进已封存的段。
 *   - 代价：若写入器在 rename 之前打开了 fd、在之后才写，那一笔落进封存段尾部。
 *     数据仍在（不丢），只是位置挪了一段 —— 比丢行好得多。
 * 为什么不用 logrotate 的 copytruncate：同样是 copy 与 truncate 之间的窗口。
 *
 * 为什么 rename 之后还要建一个空文件：
 *   写入器的 `appendFile` 自己会 O_CREAT，理论上不建也行。但 `shouldRotate`
 *   与下一次切分都按「活动文件存在且超限」判断，留一个明确的空文件让状态可见；
 *   而 `wx`（O_CREAT|O_EXCL）保证**绝不**覆盖写入器刚建好的那个 ——
 *   无条件 `writeFileSync(path, '')` 会把它刚追加的行截掉，等于把 bug 挪了个位置。
 *
 * 末尾若是半行（上次追加被截断），先补 `\n` 再切 —— 否则封存段以一个残行结尾，
 * 之后 `jq` 逐行读会报错，压缩归档也就永远修不回来了。补 `\n` 走的是
 * `appendFileSync` 追加，不改已有字节。
 */
export function rotateIfNeeded({ directory, maxBytes, now, fs = defaultFs() }) {
  const path = activeFilePath(directory, now);
  const size = fileSize(path, fs);
  if (size === null || size < maxBytes) {
    return { rotated: false };
  }

  const segmentPath = join(directory, nextSegmentName(directory, telemetryDateKey(now), fs));

  // 先补残行再 rename：补写必须落在活动文件上，rename 之后就晚了。
  let repairedTrailingNewline = false;
  const tail = readLastByte(path, fs);
  if (tail !== null && tail !== 0x0a) {
    fs.appendFileSync(path, '\n');
    repairedTrailingNewline = true;
  }

  // rename 是原子的一步。此后写入器写的是新文件。
  fs.renameSync(path, segmentPath);

  // 重建空活动文件；EEXIST = 写入器已经先建好并在写，不能碰。
  try {
    fs.writeFileSync(path, '', { flag: 'wx' });
  } catch (error) {
    if (!error || error.code !== 'EEXIST') throw error;
  }

  return { rotated: true, segmentPath, repairedTrailingNewline };
}

/** 读文件的最后一个字节；文件为空或不存在返回 null。只定位读 1 字节，不搬全量。 */
function readLastByte(path, fs) {
  let size;
  try {
    size = fs.statSync(path).size;
  } catch (error) {
    if (isMissingDirectory(error)) return null;
    throw error;
  }
  if (size === 0) return null;
  let fd = null;
  try {
    fd = fs.openSync(path, 'r');
    const buffer = Buffer.alloc(1);
    const read = fs.readSync(fd, buffer, 0, 1, size - 1);
    return read === 1 ? buffer[0] : null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // 关不上也不影响判定：异常路径上不能因为清理失败盖掉真正的错误。
      }
    }
  }
}

function nextSegmentName(directory, dateKey, fs) {
  const used = listTelemetryFiles(directory, fs)
    .filter((file) => file.dateKey === dateKey && file.segment !== null)
    .map((file) => file.segment);
  const next = used.length === 0 ? 1 : Math.max(...used) + 1;
  return `${dateKey}.${next}.jsonl`;
}

// ---------------------------------------------------------------------------
// 跨进程互斥：让「切分 → 归档 → 删除」整轮只有一个进程在跑
// ---------------------------------------------------------------------------

/**
 * 锁文件名。放在遥测目录里，与日志同生命周期，一起被 `.gitignore` 的 `var/` 盖住。
 *
 * 为什么需要它：切分本身已经是原子 rename（见 `rotateIfNeeded`），但一轮作业里
 * 还有「列清单 → 压缩 → 删原件」—— 两个清理进程同时跑会互相删到对方正在读的文件，
 * 而且段号 `nextSegmentName` 是「看现有段号取 max+1」，两个进程同时算会撞名。
 *
 * 用 `open(path, 'wx')`（O_CREAT|O_EXCL）实现：POSIX 上唯一可移植、零依赖的
 * 跨进程原子创建。锁文件内容是一行 JSON `{ pid, host, startedAt }`。
 */
export const LOCK_FILE_NAME = '.telemetry.lock';

/** 超过这个年龄的锁一律视为陈旧（进程崩在持锁期间、pid 被复用都靠它兜底）。 */
export const DEFAULT_STALE_MS = 30_000;

/** 最多等这么久拿锁，超时即降级 —— 轮转是后台作业，不能把请求路径挂住。 */
export const DEFAULT_TIMEOUT_MS = 2_000;

/** 重试间隔。25ms × 80 次 ≈ 2 秒，单轮开销可忽略。 */
export const DEFAULT_RETRY_MS = 25;

/** 锁文件路径。 */
export function lockFilePath(directory) {
  return join(directory, LOCK_FILE_NAME);
}

/**
 * 同步睡眠。用 `Atomics.wait` 而不是忙等：
 *   - 忙等会白烧 CPU，而轮转作业可能就在主进程里跑；
 *   - `Atomics.wait` 在 `SharedArrayBuffer` 上是真正挂起，零依赖。
 * 用 `SharedArrayBuffer` 而不是 `new Int32Array(new ArrayBuffer(4))`：
 * 后者在 Node 里也支持 Atomics.wait，但语义上只有 SAB 保证跨线程共享。
 */
function defaultSleepSync(ms) {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * pid 是否还活着。`process.kill(pid, 0)` 只探存在性、不发信号：
 * 抛 ESRCH 说明没了；EPERM 说明号被别的进程占着（仍算活着，不能回收）。
 */
export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error) && error.code === 'EPERM';
  }
}

/**
 * 读锁文件内容。读不到、解析不出、结构不对一律返回 null ——
 * 调用方据此按 mtime 兜底判陈旧，而不是把一把坏锁当成「有人在持锁」永远等下去。
 */
function readLockInfo(path, fs) {
  let raw;
  try {
    raw = fs.readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const pid = Number(parsed.pid);
  const startedAt = Number(parsed.startedAt);
  if (!Number.isFinite(pid) || !Number.isFinite(startedAt)) return null;
  return { pid, startedAt, host: typeof parsed.host === 'string' ? parsed.host : '' };
}

/**
 * 判一把锁是否陈旧。返回 `{ stale, reason? }`。
 *
 * 三条判据按代价从低到高排，任一命中即回收：
 *   1. `startedAt` 超龄（纯算术）；
 *   2. 同主机且 pid 已不存在（一次系统调用）—— 跨主机的 pid 无意义，只按时间判；
 *   3. 锁文件内容坏了且 mtime 超龄（写一半崩了、被手工改过）。
 */
export function inspectLock({
  path,
  now,
  staleMs = DEFAULT_STALE_MS,
  fs = defaultFs(),
  alive = isProcessAlive,
  host = hostname(),
}) {
  let mtimeMs;
  try {
    mtimeMs = fs.statSync(path).mtimeMs;
  } catch {
    // 锁已经不在了 —— 不是「陈旧」，是「没有锁」。
    return { stale: false };
  }

  const info = readLockInfo(path, fs);
  if (!info) {
    const age = now().getTime() - mtimeMs;
    return age >= staleMs ? { stale: true, reason: 'unreadable_lock_file' } : { stale: false };
  }

  if (now().getTime() - info.startedAt >= staleMs) return { stale: true, reason: 'expired' };
  if (info.host === host && !alive(info.pid)) return { stale: true, reason: 'dead_pid' };
  return { stale: false };
}

/**
 * 抢锁。成功返回 `{ acquired: true, release() }`；失败返回
 * `{ acquired: false, reason, waitedMs }`，**不抛错** ——
 * 抢不到是可预期的（另一个进程正在轮转），调用方要能从容降级。
 *
 * **同步实现，刻意不返回 Promise**：`runRetention` 是同步函数（`scripts/telemetry-clean.mjs`
 * 直接调它、stdout 当 NDJSON 用），改成异步会波及调用方。而「读末字节 → 补残行 → rename」
 * 这一整段本来就全是同步 fs 调用，同步等锁不会引入任何新的阻塞面。
 *
 * 等待用 `Atomics.wait` 在 `SharedArrayBuffer` 上做真正的同步睡眠 —— 不是忙等，
 * 也不像 `child_process.execSync('sleep')` 那样另起进程。
 *
 * 回收陈旧锁后立刻重试，且不计入等待预算：回收陈旧锁是收益，不是等待。
 */
export function acquireLock({
  directory,
  now = () => new Date(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retryMs = DEFAULT_RETRY_MS,
  staleMs = DEFAULT_STALE_MS,
  fs = defaultFs(),
  sleep = defaultSleepSync,
  alive = isProcessAlive,
  host = hostname(),
}) {
  const path = lockFilePath(directory);
  const startedAt = now().getTime();
  // 只在 EEXIST（别人持锁）之后才会读到它 —— 那条路径同时会赋值，所以无需初值。
  let lastReason;
  let staleRecovered = 0;

  for (;;) {
    let fd = null;
    try {
      fd = fs.openSync(path, 'wx');
      fs.writeSync(fd, `${JSON.stringify({ pid: process.pid, host, startedAt: now().getTime() })}\n`);
      const held = fd;
      fd = null;
      let released = false;
      return {
        acquired: true,
        path,
        staleRecovered,
        /** 幂等：重复调用不会再动锁文件（可能已经被别人回收并重新创建）。 */
        release() {
          if (released) return;
          released = true;
          try {
            fs.closeSync(held);
          } catch {
            // 已关；release 必须幂等。
          }
          try {
            fs.unlinkSync(path);
          } catch {
            // 已被回收；ENOENT 忽略。
          }
        },
      };
    } catch (error) {
      if (!error || error.code !== 'EEXIST') {
        // 权限、目录不存在之类：不重试，直接降级让调用方记日志。
        return {
          acquired: false,
          reason: error?.code ?? 'open_failed',
          waitedMs: now().getTime() - startedAt,
          staleRecovered,
        };
      }
      lastReason = 'held_by_other';
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // 见上。
        }
      }
    }

    const verdict = inspectLock({ path, now, staleMs, fs, alive, host });
    if (verdict.stale) {
      try {
        fs.unlinkSync(path);
        staleRecovered += 1;
        continue;
      } catch {
        // 别的进程先回收了；继续走等待。
      }
    }

    if (now().getTime() - startedAt >= timeoutMs) {
      return { acquired: false, reason: lastReason, waitedMs: now().getTime() - startedAt, staleRecovered };
    }
    sleep(retryMs);
  }
}

/**
 * 保留期窗口的左边界：含今天共 keepDays 个日期，所以是 `today - (keepDays - 1)`。
 * keepDays=30 时，29 天前的还算窗口内，30 天前的过期。
 */
function retentionCutoffKey(now, keepDays) {
  const cutoff = new Date(now());
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (keepDays - 1));
  return telemetryDateKey(cutoff);
}

/**
 * 把「已封存」的日志压缩成 `.gz`，原件删除。
 *
 * 已封存 = 不是今天的活动文件。包括：昨天及更早的 `<date>.jsonl`、
 * 任何 `<date>.<n>.jsonl` 段（切分出来的那一刻起就不会再被追加）。
 * 已经是 `.gz` 的跳过，不重复压。
 */
export function archiveSealedFiles({ directory, keepDays, now, log, fs = defaultFs() }) {
  const today = telemetryDateKey(now);
  const cutoffKey = retentionCutoffKey(now, keepDays);
  const archived = [];
  let freedBytes = 0;

  for (const file of listTelemetryFiles(directory, fs)) {
    if (file.gzip) continue;
    if (file.segment === null && file.dateKey === today) continue;
    // 已经过期的直接留给 pruneExpired 删掉：先压缩再删是白做功，
    // 大文件上这可能是几十 MB 的无谓 IO。
    if (file.dateKey < cutoffKey) continue;

    const path = join(directory, file.name);
    const archivedTo = `${file.name}.gz`;
    const bytes = fs.readFileSync(path);
    fs.writeFileSync(join(directory, archivedTo), gzipSync(bytes));
    fs.unlinkSync(path);

    archived.push(file.name);
    freedBytes += bytes.length;
    log?.info(
      { event: 'telemetry_retention_archive', file: file.name, archivedTo, freedBytes: bytes.length, keepDays },
      'telemetry log archived',
    );
  }

  return { archived, freedBytes };
}

/**
 * 删掉超出保留期的文件。
 *
 * 保留期窗口是「含今天共 keepDays 个日期」，所以左边界是 `today - (keepDays - 1)`：
 * keepDays=30 时，29 天前的还在，30 天前的删掉。
 *
 * 今天的活动文件永远不删，即使 keepDays=1 —— 它是写入目标，
 * 删了之后写入器要么丢日志要么重建空文件，两种都不是我们想要的。
 */
export function pruneExpired({ directory, keepDays, now, log, fs = defaultFs() }) {
  const today = telemetryDateKey(now);
  const cutoffKey = retentionCutoffKey(now, keepDays);

  const deleted = [];
  let freedBytes = 0;

  for (const file of listTelemetryFiles(directory, fs)) {
    if (file.segment === null && !file.gzip && file.dateKey === today) continue;
    // 字符串比较即可：两边都是零填充的 YYYY-MM-DD。
    if (file.dateKey >= cutoffKey) continue;

    const path = join(directory, file.name);
    const size = fileSize(path, fs) ?? 0;
    fs.unlinkSync(path);

    deleted.push(file.name);
    freedBytes += size;
    log?.info(
      { event: 'telemetry_retention_delete', file: file.name, freedBytes: size, keepDays },
      'telemetry log expired',
    );
  }

  return { deleted, freedBytes };
}

/**
 * 一轮完整的保留期作业：抢锁 → 切分 → 归档 → 删除 → 放锁。
 *
 * 顺序有讲究：先切分，把今天超限的活动文件变成封存段；
 * 再归档，把封存段与往日文件压成 `.gz`；
 * 最后删除，按保留期清掉过期的（含刚压出来的 `.gz`）。
 * 反过来先删再切，今天的段要等下一轮才归档，磁盘会多占一天。
 *
 * 整轮包在跨进程锁里：切分本身是原子 rename，但「列清单 → 压缩 → 删原件」
 * 与段号计算都需要「只有我在动这个目录」。抢不到锁时**不静默** ——
 * 记一行 `event=telemetry_retention_skipped` 的 error 日志并返回 `skipped`，
 * 由下一轮补。最多等 `DEFAULT_TIMEOUT_MS`（2 秒）就降级，不把调用方挂住。
 */
export function runRetention({
  directory,
  maxBytes,
  keepDays,
  now,
  log,
  fs = defaultFs(),
  lock = {},
}) {
  // 目录还不存在（遥测从未落盘）：没有文件可轮转，也就没有竞态，直接短路。
  // 不把这个当成「抢锁失败」去记 error —— 那不是需要运维介入的信号。
  if (!directoryExists(directory, fs)) {
    return { skipped: false, rotated: [], archived: [], deleted: [], freedBytes: 0 };
  }

  const lockResult = acquireLock({
    directory,
    now,
    fs,
    // 让测试能关掉真实等待：传 `lock: { timeoutMs: 0 }` 时立即降级。
    ...lock,
  });

  if (!lockResult.acquired) {
    // 降级口径：明确记一行，不静默丢数据。调用方拿到 skipped 就知道这轮没跑。
    log?.error(
      {
        event: 'telemetry_retention_skipped',
        reason: 'lock_unavailable',
        lockReason: lockResult.reason,
        waitedMs: lockResult.waitedMs ?? 0,
        directory,
      },
      'telemetry retention skipped: lock unavailable',
    );
    return {
      skipped: true,
      lockReason: lockResult.reason,
      waitedMs: lockResult.waitedMs ?? 0,
      rotated: [],
      archived: [],
      deleted: [],
      freedBytes: 0,
    };
  }

  try {
    const rotation = rotateIfNeeded({ directory, maxBytes, now, fs });
    const archive = archiveSealedFiles({ directory, keepDays, now, log, fs });
    const prune = pruneExpired({ directory, keepDays, now, log, fs });

    return {
      skipped: false,
      staleRecovered: lockResult.staleRecovered ?? 0,
      rotated: rotation.rotated ? [rotation.segmentPath] : [],
      archived: archive.archived,
      deleted: prune.deleted,
      freedBytes: prune.freedBytes,
    };
  } finally {
    lockResult.release();
  }
}
