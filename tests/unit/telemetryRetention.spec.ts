import { spawn } from 'node:child_process';
import * as nodeFs from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../server/logging.mjs';
import {
  DEFAULT_KEEP_DAYS,
  DEFAULT_MAX_BYTES,
  LOCK_FILE_NAME,
  acquireLock,
  archiveSealedFiles,
  inspectLock,
  isProcessAlive,
  lockFilePath,
  pruneExpired,
  resolveRetentionConfig,
  rotateIfNeeded,
  runRetention,
  shouldRotate,
  telemetryDateKey,
} from '../../server/telemetryRetention.mjs';

/**
 * 票 10 的验收全部落在「外部可观察的行为」上：目录里还剩哪些文件、
 * 文件内容是否完整、日志里有没有删除记录、进程退出码。
 * 所以这里不 mock fs —— 用真实的临时目录，只把时钟与 logger 注入进去。
 *
 * 固定时钟 2026-12-08 10:00（本地时区），让「今天 / 过期」有确定答案。
 */
const NOW = () => new Date(2026, 11, 8, 10, 0, 0);
const TODAY = '2026-12-08';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CLEAN_SCRIPT = resolve(REPO_ROOT, 'scripts/telemetry-clean.mjs');

const temporaryDirectories: string[] = [];

function tempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-telemetry-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    rmSync(temporaryDirectories.pop() as string, { recursive: true, force: true });
  }
});

/** 收集 NDJSON 行，替代 stdout，让断言直接读结构化字段。 */
function captureLog() {
  const lines: Record<string, unknown>[] = [];
  return {
    log: createLogger({
      level: 'info',
      stream: {
        write(chunk: string) {
          for (const line of String(chunk).split('\n')) {
            if (line.trim() !== '') lines.push(JSON.parse(line) as Record<string, unknown>);
          }
          return true;
        },
      },
    }),
    lines,
  };
}

/** 距离固定时钟 n 天前的日期键。 */
function daysAgoKey(days: number): string {
  const date = new Date(2026, 11, 8, 10, 0, 0);
  date.setDate(date.getDate() - days);
  return telemetryDateKey(() => date);
}

/**
 * 距离真实此刻 n 天前的日期键。
 *
 * 「手动清理脚本」那组用例跑的是真实子进程，`scripts/telemetry-clean.mjs`
 * 用的是 `now: () => new Date()`，注入时钟对它无效 —— 那组的日期必须跟着
 * 真实时钟走，否则写死的日期一过午夜就会被脚本当成「昨天」归档（票 13）。
 */
function realDaysAgoKey(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return telemetryDateKey(() => date);
}

/**
 * 距下一个本地午夜不足 5 秒时，等到跨过午夜再返回。
 *
 * 用例要在同一天内完成「算键 → 写盘 → 起子进程 → 断言」，而脚本用的是
 * 真实时钟。只在这 5 秒的窗口内等一下，其他时候零开销 —— 这样既不会在
 * 午夜前后抖动，也不用为了躲抖动而放宽任何断言。5 秒余量覆盖 232 这类
 * 负载较高的机器上子进程启动 + 目录扫描的耗时。
 */
async function waitOutMidnightBoundary(): Promise<void> {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const remaining = midnight.getTime() - now.getTime();
  if (remaining > 5000) return;
  await new Promise((done) => setTimeout(done, remaining + 100));
}

function listFiles(directory: string): string[] {
  return readdirSync(directory).sort();
}

function writeLines(directory: string, name: string, lines: string[]): string {
  const path = join(directory, name);
  writeFileSync(path, lines.map((line) => `${line}\n`).join(''), 'utf8');
  return path;
}

// ---------------------------------------------------------------------------
// 配置：保留天数与大小阈值走环境变量，非法值必须明确报错
// ---------------------------------------------------------------------------

describe('保留期配置', () => {
  it('默认保留 30 天、单文件 20 MB，目录锚在仓库根而不是 cwd', () => {
    const config = resolveRetentionConfig({});
    expect(config.keepDays).toBe(30);
    expect(config.maxBytes).toBe(20 * 1024 * 1024);
    expect(config.maxBytes).toBe(DEFAULT_MAX_BYTES);
    expect(config.keepDays).toBe(DEFAULT_KEEP_DAYS);
    expect(config.directory.endsWith('/var/telemetry')).toBe(true);
    expect(config.directory.startsWith('/')).toBe(true);
    // spec:12 写的是 `<repo>/var/telemetry/`：systemd 起服务时 cwd 可能是 `/`，
    // 若按 cwd 解析，日志会悄悄落到 `/var/telemetry`。
    expect(config.directory).toBe(join(REPO_ROOT, 'var/telemetry'));
  });

  it('环境变量能同时覆盖保留天数与大小阈值', () => {
    const config = resolveRetentionConfig({
      TELEMETRY_KEEP_DAYS: '7',
      TELEMETRY_MAX_BYTES: '1048576',
      TELEMETRY_DIR: '/tmp/somewhere',
    });
    expect(config.keepDays).toBe(7);
    expect(config.maxBytes).toBe(1048576);
    expect(config.directory).toBe('/tmp/somewhere');
  });

  it.each([
    ['abc', 'TELEMETRY_KEEP_DAYS'],
    ['0', 'TELEMETRY_KEEP_DAYS'],
    ['-3', 'TELEMETRY_KEEP_DAYS'],
    ['1.5', 'TELEMETRY_KEEP_DAYS'],
    ['', 'TELEMETRY_KEEP_DAYS'],
  ])('TELEMETRY_KEEP_DAYS=%s 报错并点名变量', (value) => {
    expect(() => resolveRetentionConfig({ TELEMETRY_KEEP_DAYS: value })).toThrow(/TELEMETRY_KEEP_DAYS/);
  });

  it.each(['abc', '0', '-1', '20MB', '1.5'])('TELEMETRY_MAX_BYTES=%s 报错并点名变量', (value) => {
    expect(() => resolveRetentionConfig({ TELEMETRY_MAX_BYTES: value })).toThrow(/TELEMETRY_MAX_BYTES/);
  });

  it('报错信息带上非法值本身，运维不用猜', () => {
    expect(() => resolveRetentionConfig({ TELEMETRY_KEEP_DAYS: 'abc' })).toThrow(/abc/);
  });
});

// ---------------------------------------------------------------------------
// 按大小切分：新文件从完整行开始，旧内容一字不少
// ---------------------------------------------------------------------------

describe('单文件超限切分', () => {
  it('没到阈值不切，正在写的文件原样保留', () => {
    const directory = tempDirectory();
    const path = writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);
    const before = readFileSync(path, 'utf8');

    const result = rotateIfNeeded({ directory, maxBytes: 1024, now: NOW });

    expect(result.rotated).toBe(false);
    expect(listFiles(directory)).toEqual([`${TODAY}.jsonl`]);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('到达阈值就切：旧内容整段进归档段，新文件从空开始', () => {
    const directory = tempDirectory();
    const original = ['{"n":1}', '{"n":2}', '{"n":3}'];
    const path = writeLines(directory, `${TODAY}.jsonl`, original);
    const originalBytes = statSync(path).size;

    const result = rotateIfNeeded({ directory, maxBytes: 8, now: NOW });

    expect(result.rotated).toBe(true);
    expect(result.segmentPath).toBe(join(directory, `${TODAY}.1.jsonl`));
    // 归档段一字不少，且每行都是完整行
    const archived = readFileSync(result.segmentPath as string, 'utf8');
    expect(archived).toBe(`${original.join('\n')}\n`);
    expect(archived.endsWith('\n')).toBe(true);
    expect(statSync(result.segmentPath as string).size).toBe(originalBytes);
    // 新文件存在且为空 —— 下一行写进去必然从行首开始
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe('');
  });

  it('连续切分产生递增段号，不覆盖既有段', () => {
    const directory = tempDirectory();
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);

    rotateIfNeeded({ directory, maxBytes: 1, now: NOW });
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":3}']);
    rotateIfNeeded({ directory, maxBytes: 1, now: NOW });

    expect(listFiles(directory)).toEqual([`${TODAY}.1.jsonl`, `${TODAY}.2.jsonl`, `${TODAY}.jsonl`]);
  });

  it('末尾是半行时先把行补完整再切，归档段不以残行结尾', () => {
    const directory = tempDirectory();
    const path = join(directory, `${TODAY}.jsonl`);
    // 模拟一次被截断的追加：最后一条记录没有换行符
    writeFileSync(path, '{"n":1}\n{"n":2}\n{"n":3', 'utf8');

    const result = rotateIfNeeded({ directory, maxBytes: 8, now: NOW });

    expect(result.rotated).toBe(true);
    expect(result.repairedTrailingNewline).toBe(true);
    const archived = readFileSync(result.segmentPath as string, 'utf8');
    expect(archived).toBe('{"n":1}\n{"n":2}\n{"n":3\n');
    // 归档段逐行可解析，没有半行残留
    expect(archived.split('\n').filter((line) => line !== '')).toHaveLength(3);
    expect(readFileSync(path, 'utf8')).toBe('');
  });

  it('文件不存在时不切分也不报错', () => {
    const directory = tempDirectory();
    const result = rotateIfNeeded({ directory, maxBytes: 8, now: NOW });
    expect(result.rotated).toBe(false);
    expect(listFiles(directory)).toEqual([]);
  });

  it('shouldRotate 只看当前文件的大小，供写入器在追加前低成本询问', () => {
    const directory = tempDirectory();
    expect(shouldRotate({ directory, maxBytes: 16, now: NOW })).toBe(false);
    // '{"n":1}\n' 是 8 字节
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}']);
    expect(shouldRotate({ directory, maxBytes: 16, now: NOW })).toBe(false);
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);
    expect(shouldRotate({ directory, maxBytes: 16, now: NOW })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 压缩归档：已封存的日志压缩成 .gz，原始文件删除并留一行日志
// ---------------------------------------------------------------------------

describe('压缩归档', () => {
  it('昨天的日志压缩成 .gz 后删除原件，并留一行含文件名与释放字节数的日志', () => {
    const directory = tempDirectory();
    const name = `${daysAgoKey(1)}.jsonl`;
    const path = writeLines(directory, name, ['{"n":1}', '{"n":2}']);
    const bytes = statSync(path).size;
    const { log, lines } = captureLog();

    const result = archiveSealedFiles({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([`${name}.gz`]);
    expect(gunzipSync(readFileSync(join(directory, `${name}.gz`))).toString('utf8')).toBe(
      '{"n":1}\n{"n":2}\n',
    );
    expect(result.archived).toHaveLength(1);
    expect(result.freedBytes).toBe(bytes);

    const archiveLine = lines.find((line) => line.event === 'telemetry_retention_archive');
    expect(archiveLine).toBeDefined();
    expect(archiveLine?.file).toBe(name);
    expect(archiveLine?.freedBytes).toBe(bytes);
    expect(archiveLine?.archivedTo).toBe(`${name}.gz`);
  });

  it('今天的文件还在写，不归档', () => {
    const directory = tempDirectory();
    const path = writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}']);
    const { log, lines } = captureLog();

    archiveSealedFiles({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([`${TODAY}.jsonl`]);
    expect(readFileSync(path, 'utf8')).toBe('{"n":1}\n');
    expect(lines.filter((line) => line.event === 'telemetry_retention_archive')).toHaveLength(0);
  });

  it('切分出来的段即使还是今天也已封存，会被归档', () => {
    const directory = tempDirectory();
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);
    rotateIfNeeded({ directory, maxBytes: 1, now: NOW });
    const { log } = captureLog();

    archiveSealedFiles({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([`${TODAY}.1.jsonl.gz`, `${TODAY}.jsonl`]);
  });

  it('已经是 .gz 的不再重复压缩', () => {
    const directory = tempDirectory();
    const name = `${daysAgoKey(1)}.jsonl.gz`;
    writeFileSync(join(directory, name), gzipSync(Buffer.from('{"n":1}\n')));
    const { log, lines } = captureLog();

    archiveSealedFiles({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([name]);
    expect(lines.filter((line) => line.event === 'telemetry_retention_archive')).toHaveLength(0);
  });

  it('不碰目录里的非遥测文件', () => {
    const directory = tempDirectory();
    writeFileSync(join(directory, 'notes.txt'), 'keep me', 'utf8');
    writeLines(directory, `${daysAgoKey(1)}.jsonl`, ['{"n":1}']);
    const { log } = captureLog();

    archiveSealedFiles({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual(['notes.txt', `${daysAgoKey(1)}.jsonl.gz`].sort());
    expect(readFileSync(join(directory, 'notes.txt'), 'utf8')).toBe('keep me');
  });
});

// ---------------------------------------------------------------------------
// 过期删除：超出保留期的文件删掉，留一行含文件名与释放字节数的日志
// ---------------------------------------------------------------------------

describe('过期删除', () => {
  it('超出 30 天的日志被删除，日志行含文件名与释放字节数', () => {
    const directory = tempDirectory();
    const expired = `${daysAgoKey(31)}.jsonl`;
    const path = writeLines(directory, expired, ['{"n":1}', '{"n":2}']);
    const bytes = statSync(path).size;
    const { log, lines } = captureLog();

    const result = pruneExpired({ directory, keepDays: 30, now: NOW, log });

    expect(existsSync(path)).toBe(false);
    expect(result.deleted).toHaveLength(1);
    expect(result.freedBytes).toBe(bytes);

    const deleteLine = lines.find((line) => line.event === 'telemetry_retention_delete');
    expect(deleteLine).toBeDefined();
    expect(deleteLine?.file).toBe(expired);
    expect(deleteLine?.freedBytes).toBe(bytes);
    expect(deleteLine?.keepDays).toBe(30);
  });

  it('刚好卡在保留期边界上的文件保留：30 天窗口含今天共 30 个日期', () => {
    const directory = tempDirectory();
    writeLines(directory, `${daysAgoKey(29)}.jsonl`, ['{"n":1}']);
    const { log } = captureLog();

    pruneExpired({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([`${daysAgoKey(29)}.jsonl`]);
  });

  it('第 30 天前的那个文件被删除（窗口左边界是今天减 29）', () => {
    const directory = tempDirectory();
    writeLines(directory, `${daysAgoKey(30)}.jsonl`, ['{"n":1}']);
    const { log } = captureLog();

    pruneExpired({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([]);
  });

  it('正在写的今天文件即使 keepDays=1 也不会被删', () => {
    const directory = tempDirectory();
    const path = writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);
    const before = readFileSync(path, 'utf8');
    const { log } = captureLog();

    pruneExpired({ directory, keepDays: 1, now: NOW, log });

    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('归档过的 .gz 同样按保留期删除', () => {
    const directory = tempDirectory();
    const expired = `${daysAgoKey(31)}.jsonl.gz`;
    writeFileSync(join(directory, expired), 'gz-bytes', 'utf8');
    const { log, lines } = captureLog();

    pruneExpired({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual([]);
    expect(lines.some((line) => line.event === 'telemetry_retention_delete' && line.file === expired)).toBe(true);
  });

  it('不碰目录里的非遥测文件', () => {
    const directory = tempDirectory();
    writeFileSync(join(directory, 'notes.txt'), 'keep me', 'utf8');
    writeFileSync(join(directory, '2026-01-01.backup'), 'keep me too', 'utf8');
    const { log } = captureLog();

    pruneExpired({ directory, keepDays: 30, now: NOW, log });

    expect(listFiles(directory)).toEqual(['2026-01-01.backup', 'notes.txt']);
  });
});

// ---------------------------------------------------------------------------
// 整轮：切分 → 归档 → 删除，一条链路跑完
// ---------------------------------------------------------------------------

describe('一轮完整保留期作业', () => {
  it('同时处理超限切分、封存归档与过期删除，正在写的文件内容不变', () => {
    const directory = tempDirectory();
    const today = writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}', '{"n":3}']);
    const todayBytes = statSync(today).size;
    writeLines(directory, `${daysAgoKey(1)}.jsonl`, ['{"n":9}']);
    const expiredPath = writeLines(directory, `${daysAgoKey(40)}.jsonl`, ['{"old":true}']);
    const expiredBytes = statSync(expiredPath).size;
    const { log, lines } = captureLog();

    const result = runRetention({ directory, maxBytes: 8, keepDays: 30, now: NOW, log });

    expect(result.rotated).toHaveLength(1);
    // 今天的段 + 昨天那份，两个都封存了；40 天前的已经过期，
    // 直接跳过压缩留给删除，不做白功。
    expect(result.archived).toHaveLength(2);
    expect(result.deleted).toHaveLength(1);
    expect(result.freedBytes).toBe(expiredBytes);

    expect(listFiles(directory)).toEqual(
      [`${TODAY}.1.jsonl.gz`, `${TODAY}.jsonl`, `${daysAgoKey(1)}.jsonl.gz`].sort(),
    );
    // 今天的日志总量没变，只是从活动文件搬进了归档段
    const archivedBytes = statSync(join(directory, `${TODAY}.1.jsonl.gz`)).size;
    expect(gunzipSync(readFileSync(join(directory, `${TODAY}.1.jsonl.gz`))).length).toBe(todayBytes);
    expect(archivedBytes).toBeGreaterThan(0);
    // 新活动文件从完整行开始，此刻是空的
    expect(readFileSync(today, 'utf8')).toBe('');

    expect(lines.filter((line) => line.event === 'telemetry_retention_delete')).toHaveLength(1);
    expect(lines.filter((line) => line.event === 'telemetry_retention_archive')).toHaveLength(2);
  });

  it('目录不存在时整轮作业不报错', () => {
    const directory = join(tempDirectory(), 'missing');
    const { log } = captureLog();
    const result = runRetention({ directory, maxBytes: 8, keepDays: 30, now: NOW, log });
    expect(result.rotated).toHaveLength(0);
    expect(result.archived).toHaveLength(0);
    expect(result.deleted).toHaveLength(0);
    expect(existsSync(directory)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 跨进程竞态：写入器一直追加，轮转器反复切分，任何一行都不能丢（票 16）
//
// 修复前的老实现在这里会丢行：`readFileSync` 全量 → `writeFileSync` 写段 →
// `truncateSync(0)`，写入器在这三步之间追加的行被 truncate 掉，且不在段里。
// 232 实测丢过连续 20 行（seq 1960–1979）。
// ---------------------------------------------------------------------------

describe('写入器与轮转器并发（跨进程）', () => {
  it('持续追加 + 反复切分之后，所有 seq 连续无缺口', async () => {
    const directory = tempDirectory();
    const activeName = `${TODAY}.jsonl`;
    const total = 3000;
    const script = join(directory, 'writer.mjs');
    writeFileSync(
      script,
      [
        'import { appendFileSync } from "node:fs";',
        'import { join } from "node:path";',
        'const [directory, name, count] = process.argv.slice(2);',
        'const target = join(directory, name);',
        'for (let seq = 1; seq <= Number(count); seq += 1) {',
        '  appendFileSync(target, `${JSON.stringify({ seq })}\\n`, "utf8");',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    // 写入器每行一次 open/append/close，与轮转器的 rename 真正并行。
    const writer = spawn(process.execPath, [script, directory, activeName, String(total)], {
      stdio: 'ignore',
    });
    const written = new Promise<number>((done) => writer.on('close', (code) => done(code ?? 1)));

    // 轮转器：一直切，直到写入器退出。maxBytes 取小值，保证切分足够频繁。
    //
    // 每轮 `await setTimeout(0)` 让出事件循环 —— 不能同步 while：
    // 子进程的 'close' 要靠事件循环派发，同步自旋会让它永远等不到。
    let rotations = 0;
    while (writer.exitCode === null) {
      rotations += rotateIfNeeded({ directory, maxBytes: 512, now: NOW }).rotated ? 1 : 0;
      await new Promise((resume) => setTimeout(resume, 0));
    }
    expect(await written).toBe(0);
    expect(rotations).toBeGreaterThan(0);

    const seqs = new Set<number>();
    for (const name of listFiles(directory)) {
      if (!name.endsWith('.jsonl')) continue;
      for (const line of readFileSync(join(directory, name), 'utf8').split('\n')) {
        if (line === '') continue;
        seqs.add((JSON.parse(line) as { seq: number }).seq);
      }
    }

    expect(seqs.size).toBe(total);
    for (let seq = 1; seq <= total; seq += 1) expect(seqs.has(seq)).toBe(true);
    // 每一行都恰好出现一次：既没丢，也没有被两个文件重复记。
    let physical = 0;
    for (const name of listFiles(directory)) {
      if (!name.endsWith('.jsonl')) continue;
      const lines = readFileSync(join(directory, name), 'utf8').split('\n').filter((line) => line !== '');
      physical += lines.length;
    }
    expect(physical).toBe(total);
    // 锁文件不该残留在目录里（切分路径不持锁，这里同时验证没有误留）。
    expect(listFiles(directory).filter((name) => name === '.telemetry.lock')).toEqual([]);
  }, 30_000);

  it('写入器抢先创建了新活动文件时，轮转器不覆盖它的内容', () => {
    const directory = tempDirectory();
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);

    // 模拟「rename 之后、重建活动文件之前，写入器先一步创建了文件并写进去一行」。
    // 真的并发要跑成千上万次才可能撞上，这里用包装过的 fs 精确制造那个时刻。
    const { renameSync: realRename } = nodeFs;
    const racingFs = {
      ...nodeFs,
      renameSync(from: string, to: string) {
        realRename(from, to);
        nodeFs.writeFileSync(from, '{"seq":9001}\n', 'utf8');
      },
    };

    const result = rotateIfNeeded({ directory, maxBytes: 8, now: NOW, fs: racingFs });

    // 切分本身是成功的：段文件已经拿到了全部旧内容。
    expect(result.rotated).toBe(true);
    expect(readFileSync(join(directory, `${TODAY}.1.jsonl`), 'utf8')).toBe('{"n":1}\n{"n":2}\n');
    // 活动文件里那一行是写入器的，不许被空文件盖掉 —— 这是「不丢行」的最后一道。
    expect(readFileSync(join(directory, `${TODAY}.jsonl`), 'utf8')).toBe('{"seq":9001}\n');
  });
});

// ---------------------------------------------------------------------------
// 跨进程锁：清理进程之间的互斥、陈旧锁回收、拿不到时的降级（票 16）
// ---------------------------------------------------------------------------

describe('跨进程锁', () => {
  it('一把锁只能被一个进程持有，release 之后才能再抢', () => {
    const directory = tempDirectory();
    const first = acquireLock({ directory, now: NOW });
    expect(first.acquired).toBe(true);
    expect(listFiles(directory)).toContain(LOCK_FILE_NAME);

    // 第二次抢：同一个进程也不能重入（锁的语义是「目录归我」，不是可重入锁）。
    const second = acquireLock({ directory, now: NOW, timeoutMs: 0 });
    expect(second.acquired).toBe(false);
    expect((second as { reason: string }).reason).toBe('held_by_other');

    first.release();
    first.release(); // 幂等
    expect(listFiles(directory)).not.toContain(LOCK_FILE_NAME);
    expect(acquireLock({ directory, now: NOW }).acquired).toBe(true);
  });

  it('持有进程已经不在了，锁被识别为陈旧并回收，不会让后来者永久阻塞', () => {
    const directory = tempDirectory();
    const deadPid = 99_999_999;
    expect(isProcessAlive(deadPid)).toBe(false);
    writeFileSync(
      lockFilePath(directory),
      `${JSON.stringify({ pid: deadPid, host: hostname(), startedAt: NOW().getTime() })}\n`,
      'utf8',
    );

    const held = acquireLock({ directory, now: NOW, timeoutMs: 0 });

    expect(held.acquired).toBe(true);
    expect((held as { staleRecovered: number }).staleRecovered).toBeGreaterThanOrEqual(1);
    held.release();
  });

  it('锁持有太久（进程崩在持锁期间、pid 又被复用）按时间回收', () => {
    const directory = tempDirectory();
    writeFileSync(
      lockFilePath(directory),
      `${JSON.stringify({ pid: process.pid, host: hostname(), startedAt: NOW().getTime() - 60_000 })}\n`,
      'utf8',
    );

    const held = acquireLock({ directory, now: NOW, timeoutMs: 0 });

    expect(held.acquired).toBe(true);
    held.release();
  });

  it('锁文件内容坏掉且放久了，按 mtime 判定为陈旧，不当成「有人在持锁」永远等', () => {
    const directory = tempDirectory();
    const path = lockFilePath(directory);
    writeFileSync(path, 'not json', 'utf8');

    const fresh = inspectLock({ path, now: NOW });
    expect(fresh.stale).toBe(false);

    const old = new Date(NOW().getTime() - 60_000);
    utimesSync(path, old, old);
    expect(inspectLock({ path, now: NOW }).stale).toBe(true);
    expect(inspectLock({ path, now: NOW }).reason).toBe('unreadable_lock_file');
  });

  it('拿不到锁时整轮作业跳过，并留一行 error 日志 —— 不静默丢数据', () => {
    const directory = tempDirectory();
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}']);
    // 当前进程活着且时间戳新鲜：这是一把「真锁」，不该被回收。
    writeFileSync(
      lockFilePath(directory),
      `${JSON.stringify({ pid: process.pid, host: hostname(), startedAt: NOW().getTime() })}\n`,
      'utf8',
    );
    const { log, lines } = captureLog();

    const result = runRetention({
      directory,
      maxBytes: 1,
      keepDays: 30,
      now: NOW,
      log,
      lock: { timeoutMs: 0 },
    });

    expect(result.skipped).toBe(true);
    expect(result.rotated).toHaveLength(0);
    expect(result.archived).toHaveLength(0);
    // 活动文件没被动过：跳过的是整轮，不是半轮。
    expect(readFileSync(join(directory, `${TODAY}.jsonl`), 'utf8')).toBe('{"n":1}\n');
    const skipped = lines.filter((line) => line.event === 'telemetry_retention_skipped');
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.level).toBe(50); // pino error
    expect(skipped[0]?.lockReason).toBe('held_by_other');
    expect(skipped[0]?.directory).toBe(directory);
  });

  it('回收陈旧锁之后整轮作业照常完成，并在返回里报告回收了几把', () => {
    const directory = tempDirectory();
    writeLines(directory, `${TODAY}.jsonl`, ['{"n":1}', '{"n":2}']);
    writeFileSync(
      lockFilePath(directory),
      `${JSON.stringify({ pid: 99_999_999, host: hostname(), startedAt: NOW().getTime() })}\n`,
      'utf8',
    );

    const result = runRetention({ directory, maxBytes: 8, keepDays: 30, now: NOW, lock: { timeoutMs: 0 } });

    expect(result.skipped).toBe(false);
    expect(result.rotated).toHaveLength(1);
    expect(result.staleRecovered).toBeGreaterThanOrEqual(1);
    expect(listFiles(directory)).not.toContain(LOCK_FILE_NAME);
    expect(readFileSync(join(directory, `${TODAY}.jsonl`), 'utf8')).toBe('');
  });
});

// ---------------------------------------------------------------------------
// 手动清理入口：真跑脚本，磁盘占用确实下降，且留删除日志
// ---------------------------------------------------------------------------

describe('手动清理脚本', () => {
  it('执行后磁盘占用下降，stdout 里能 jq 出删除记录', async () => {
    const directory = tempDirectory();
    mkdirSync(directory, { recursive: true });
    // 这组用例起的是真实子进程，脚本内部用 `now: () => new Date()`，
    // 注入的固定 NOW 对它无效 —— 日期必须跟着真实时钟现算（票 13）。
    //
    // 写盘到子进程读时钟之间若恰好跨过午夜，「今天」在脚本眼里就成了「昨天」
    // 而被归档 —— 那是真实时钟跨日，不是被测逻辑的问题。先等过临近的午夜，
    // 让「算键 → 写盘 → 起进程 → 断言」整轮落在同一天内。
    await waitOutMidnightBoundary();

    const todayKey = telemetryDateKey(() => new Date());
    // 三个过期文件各 4 KB（相对上面这个 todayKey 的 40/41/42 天前），
    // 一个今天的活文件。
    for (const days of [40, 41, 42]) {
      writeFileSync(join(directory, `${realDaysAgoKey(days)}.jsonl`), 'x'.repeat(4096), 'utf8');
    }
    writeFileSync(join(directory, `${todayKey}.jsonl`), '{"n":1}\n', 'utf8');

    const before = directoryBytes(directory);
    const run = await runCleanScript(directory, { TELEMETRY_KEEP_DAYS: '30' });
    const after = directoryBytes(directory);

    // 运行期间不允许跨日：跨了说明等待余量不足，应当显式失败而不是放过。
    expect(telemetryDateKey(() => new Date())).toBe(todayKey);

    expect(run.code).toBe(0);
    expect(after).toBeLessThan(before);
    // 只剩今天那个 8 字节的活文件
    expect(after).toBe(8);

    const records = run.stdout
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const deleted = records.filter((record) => record.event === 'telemetry_retention_delete');
    expect(deleted).toHaveLength(3);
    for (const record of deleted) {
      expect(typeof record.file).toBe('string');
      expect(record.freedBytes).toBe(4096);
    }
    const summary = records.find((record) => record.event === 'telemetry_retention_summary');
    expect(summary?.freedBytes).toBe(4096 * 3);
    expect(listFiles(directory)).toEqual([`${todayKey}.jsonl`]);
  });

  it('配置非法时脚本以非零码退出并打印明确原因', async () => {
    const directory = tempDirectory();
    const run = await runCleanScript(directory, { TELEMETRY_KEEP_DAYS: 'abc' });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toMatch(/TELEMETRY_KEEP_DAYS/);
  });

  it('空目录下正常退出，不误报', async () => {
    const directory = tempDirectory();
    const run = await runCleanScript(directory, {});
    expect(run.code).toBe(0);
    expect(listFiles(directory)).toEqual([]);
  });
});

function directoryBytes(directory: string): number {
  return readdirSync(directory).reduce((total, name) => total + statSync(join(directory, name)).size, 0);
}

function runCleanScript(
  directory: string,
  extraEnv: Record<string, string>,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLEAN_SCRIPT], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        TELEMETRY_DIR: directory,
        LOG_LEVEL: 'info',
        ...extraEnv,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('close', (code) => done({ code, stdout, stderr }));
  });
}
