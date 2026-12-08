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
 * truncate 之间会丢日志。这里改成「同步读全量 → 写封存段 → 截断原文件」，
 * 三步之间没有异步间隙，单进程写入下不丢字节，且原文件的 inode 不变，
 * 写入器持有的 fd 继续有效（不会写进已封存的段）。
 *
 * 依赖全部注入：时钟是 `now: () => Date`，文件系统默认 `node:fs` 可替换，
 * logger 由调用方给。模块内部不直接读 `Date.now()`，单测才能钉死时间。
 */
import { readFileSync, readdirSync, statSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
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
  return { readFileSync, readdirSync, statSync, truncateSync, unlinkSync, writeFileSync };
}

function fileSize(path, fs) {
  try {
    return fs.statSync(path).size;
  } catch (error) {
    if (isMissingDirectory(error)) return null;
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
 * 活动文件超限时切分：整段搬进 `<date>.<n>.jsonl`，原文件截断为空。
 *
 * 为什么是「读全量 → 写段 → truncate」而不是 rename：
 *   - rename 会把 inode 搬走，写入器手里若还握着 fd，后续追加会写进已封存的段，
 *     那段就不再是「某天的完整日志」，归档语义被破坏；
 *   - truncate 只改长度，inode 不变，写入器继续写同一个文件，天然从行首开始。
 * 为什么不用 logrotate 的 copytruncate：那份模板在 copy 与 truncate 之间是异步的，
 * 中间进来的日志会被截掉。这里三步都是同步的，单进程写入下没有窗口。
 *
 * 末尾若是半行（上次追加被截断），先补 `\n` 再切 —— 否则封存段以一个残行结尾，
 * 之后 `jq` 逐行读会报错，压缩归档也就永远修不回来了。
 */
export function rotateIfNeeded({ directory, maxBytes, now, fs = defaultFs() }) {
  const path = activeFilePath(directory, now);
  const size = fileSize(path, fs);
  if (size === null || size < maxBytes) {
    return { rotated: false };
  }

  const raw = fs.readFileSync(path);
  let payload = raw;
  let repairedTrailingNewline = false;
  if (raw.length > 0 && raw[raw.length - 1] !== 0x0a) {
    payload = Buffer.concat([raw, Buffer.from('\n')]);
    repairedTrailingNewline = true;
  }

  const segmentPath = join(directory, nextSegmentName(directory, telemetryDateKey(now), fs));
  fs.writeFileSync(segmentPath, payload);
  fs.truncateSync(path, 0);

  return { rotated: true, segmentPath, repairedTrailingNewline };
}

function nextSegmentName(directory, dateKey, fs) {
  const used = listTelemetryFiles(directory, fs)
    .filter((file) => file.dateKey === dateKey && file.segment !== null)
    .map((file) => file.segment);
  const next = used.length === 0 ? 1 : Math.max(...used) + 1;
  return `${dateKey}.${next}.jsonl`;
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
 * 一轮完整的保留期作业：切分 → 归档 → 删除。
 *
 * 顺序有讲究：先切分，把今天超限的活动文件变成封存段；
 * 再归档，把封存段与往日文件压成 `.gz`；
 * 最后删除，按保留期清掉过期的（含刚压出来的 `.gz`）。
 * 反过来先删再切，今天的段要等下一轮才归档，磁盘会多占一天。
 */
export function runRetention({ directory, maxBytes, keepDays, now, log, fs = defaultFs() }) {
  const rotation = rotateIfNeeded({ directory, maxBytes, now, fs });
  const archive = archiveSealedFiles({ directory, keepDays, now, log, fs });
  const prune = pruneExpired({ directory, keepDays, now, log, fs });

  return {
    rotated: rotation.rotated ? [rotation.segmentPath] : [],
    archived: archive.archived,
    deleted: prune.deleted,
    freedBytes: prune.freedBytes,
  };
}
