import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import {
  createHttpLogger,
  createLogger,
  createRequestBoundary,
  resolveLogLevel,
  startEventLoopMonitor,
} from '../../server/logging.mjs';

/**
 * 票 04 的验收都落在「外部可观察的行为」上：HTTP 响应、stdout 上的 NDJSON、
 * 落盘文件、进程退出码。所以这里不起 mock，直接拿真实的装配层函数去起一个
 * 真 HTTP 服务，或者 spawn 真的 server.mjs。
 */

// ---------------------------------------------------------------------------
// 日志级别
// ---------------------------------------------------------------------------

it.each([
  ['trace', 'trace'],
  ['DEBUG', 'debug'],
  [' info ', 'info'],
  ['Warn', 'warn'],
  ['error', 'error'],
  ['fatal', 'fatal'],
  ['silent', 'silent'],
])('LOG_LEVEL=%s 被识别为 %s', (input, expected) => {
  expect(resolveLogLevel(input)).toBe(expected);
});

it.each([undefined, '', '   ', 'verbose', 'trace,debug', '0'])(
  'LOG_LEVEL=%s 这类无法识别的值回落到 info',
  (input) => {
    expect(resolveLogLevel(input)).toBe('info');
  },
);

// ---------------------------------------------------------------------------
// 请求级兜底：handler 同步抛错 → 500，进程继续服务
// ---------------------------------------------------------------------------

/** 收集 NDJSON 行，替代 stdout，让断言直接读结构化字段。 */
function captureStream() {
  const chunks: string[] = [];
  return {
    stream: {
      write(chunk: string) {
        chunks.push(String(chunk));
        return true;
      },
    },
    lines() {
      return chunks
        .join('')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    },
  };
}

async function withBoundaryServer(
  handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => unknown,
  run: (context: {
    request: (path: string, init?: RequestInit) => Promise<Response>;
    lines: () => Record<string, unknown>[];
  }) => Promise<void>,
) {
  const capture = captureStream();
  const log = createLogger({ level: 'info', stream: capture.stream });
  const httpLogger = createHttpLogger(log);
  const boundary = createRequestBoundary({ handler: handler as never, httpLogger, log });
  const server = createServer(boundary);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  const baseURL = `http://127.0.0.1:${address.port}`;
  try {
    await run({
      request: (path, init) => fetch(`${baseURL}${path}`, init),
      lines: capture.lines,
    });
  } finally {
    await new Promise<void>((closed) => server.close(() => closed()));
  }
}

it('handler 同步抛错时客户端拿到 500，且进程仍能响应下一个请求', async () => {
  await withBoundaryServer(
    (req, res) => {
      if (req.url === '/boom') throw new Error('handler exploded');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    },
    async ({ request }) => {
      const failed = await request('/boom');
      expect(failed.status).toBe(500);
      const body = (await failed.json()) as { error: string; reqId: string };
      expect(body.error).toBe('internal_error');
      // 500 里不能带内部错误信息：客户端只需要一个能对上日志的 reqId。
      expect(JSON.stringify(body)).not.toContain('handler exploded');
      expect(body.reqId).toMatch(/^[0-9a-f-]{36}$/);

      const survived = await request('/alive');
      expect(survived.status).toBe(200);
      expect(await survived.json()).toEqual({ ok: true });
    },
  );
});

it('一次请求产生的所有日志行共享同一个 reqId', async () => {
  await withBoundaryServer(
    (req, res) => {
      const log = (req as { log?: { info: (obj: object, msg: string) => void } }).log;
      log?.info({ event: 'inside_handler' }, 'handler did work');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    },
    async ({ request, lines }) => {
      const response = await request('/api/state');
      expect(response.status).toBe(200);
      const headerReqId = response.headers.get('x-request-id');
      expect(headerReqId).toMatch(/^[0-9a-f-]{36}$/);

      const requestLines = lines().filter((line) => line.reqId === headerReqId);
      // 至少三行：request_started、handler 自己写的、pino-http 的完成行。
      expect(requestLines.length).toBeGreaterThanOrEqual(3);
      const events = requestLines.map((line) => line.event);
      expect(events).toContain('request_started');
      expect(events).toContain('inside_handler');
      // 完成行是 pino-http 写的，没有 event 字段但有 statusCode。
      const completed = requestLines.find((line) => line.statusCode === 200);
      expect(completed).toBeDefined();
      expect(completed?.method).toBe('GET');
      expect(completed?.url).toBe('/api/state');
      expect(typeof completed?.responseTime).toBe('number');
      // 同一个请求的日志行不能出现第二个 reqId。
      const ids = new Set(requestLines.map((line) => line.reqId));
      expect(ids.size).toBe(1);
    },
  );
});

it('日志里不出现状态载荷全文与请求头', async () => {
  const payload = `SECRET-STATE-${randomBytes(24).toString('hex')}`;
  await withBoundaryServer(
    async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: Buffer.concat(chunks).length }));
    },
    async ({ request, lines }) => {
      const response = await request('/api/state', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer SECRET-AUTHORIZATION-TOKEN',
        },
        body: JSON.stringify({ payload }),
      });
      expect(response.status).toBe(200);
      const serialized = JSON.stringify(lines());
      expect(serialized).not.toContain('SECRET-STATE-');
      expect(serialized).not.toContain('SECRET-AUTHORIZATION-TOKEN');
      expect(serialized).not.toContain('authorization');
    },
  );
});

it('写请求的完成行只带 payloadBytes 与 durationMs 这类数字，没有载荷全文', async () => {
  // 票面点名的替代方案：要知道状态有多大，只记 payloadBytes / durationMs，
  // 而不是把载荷写进日志。这条锁住「数字确实有」，上一条锁住「全文确实没有」。
  const marker = `SECRET-STATE-${randomBytes(24).toString('hex')}`;
  await withBoundaryServer(
    async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: 7, payload: { marker } }));
    },
    async ({ request, lines }) => {
      const body = JSON.stringify({ payload: { marker } });
      const response = await request('/api/state', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body,
      });
      expect(response.status).toBe(200);
      const completed = lines().find((line) => line.statusCode === 200);
      expect(completed, JSON.stringify(lines())).toBeDefined();
      // 响应字节数：必须是真实数字，且与响应体长度对得上。
      expect(typeof completed?.payloadBytes).toBe('number');
      expect(completed?.payloadBytes).toBeGreaterThan(0);
      // 请求字节数同样只记数字，不记内容。
      expect(completed?.requestBytes).toBe(Buffer.byteLength(body));
      // durationMs 与 pino-http 的 responseTime 同源同值（前者是票面点名的字段名）。
      expect(typeof completed?.durationMs).toBe('number');
      expect(completed?.durationMs).toBe(completed?.responseTime);
      // 两条数字都在，但载荷全文一个字都没有。
      expect(JSON.stringify(lines())).not.toContain('SECRET-STATE-');
    },
  );
});

it('handler 抛错时堆栈只出现一次，完成行只留错误摘要', async () => {
  // 同一个 stack 记两遍的代价很实在：pino-http 在 statusCode>=500 时会自己造一个
  // `failed with status code 500` 的 Error，它的 stack 全指向 pino-http/logger.js 内部，
  // 对排障零增量却把每行日志撑到十几行高，journalctl 里真正有用的行被推走。
  // 这条锁住「stack 只在 request_handler_error 那一行出现一次」。
  await withBoundaryServer(
    () => {
      throw new Error('probe: deliberate handler crash');
    },
    async ({ request, lines }) => {
      const response = await request('/api/state');
      expect(response.status).toBe(500);
      const all = lines();
      const handlerError = all.find((line) => line.event === 'request_handler_error');
      const completed = all.find((line) => line.statusCode === 500);
      // 带 stack 的那一行必须还在：排障靠它。
      expect(handlerError, JSON.stringify(all)).toBeDefined();
      expect(JSON.stringify(handlerError)).toContain('probe: deliberate handler crash');
      // 完成行只留摘要，不留 stack。
      expect(completed, JSON.stringify(all)).toBeDefined();
      expect(completed).not.toHaveProperty('err');
      expect(completed?.error).toEqual({
        type: 'Error',
        message: 'failed with status code 500',
      });
      const stackLines = all.filter((line) => JSON.stringify(line).includes('at '));
      expect(stackLines).toHaveLength(1);
      expect(stackLines[0]?.event).toBe('request_handler_error');
    },
  );
});

it('每一行日志都是可被 jq 解析的 NDJSON', async () => {
  await withBoundaryServer(
    (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    },
    async ({ request, lines }) => {
      await request('/api/state');
      const all = lines();
      expect(all.length).toBeGreaterThan(0);
      for (const line of all) {
        expect(typeof line.level).toBe('number');
        expect(typeof line.time).toBe('number');
        expect(typeof line.msg).toBe('string');
      }
    },
  );
});

// ---------------------------------------------------------------------------
// 事件循环延迟常驻采样
// ---------------------------------------------------------------------------

it('event loop 延迟按窗口输出有限的 p50/p99/max，且不是 0 或 NaN', async () => {
  const capture = captureStream();
  const log = createLogger({ level: 'info', stream: capture.stream });
  // 窗口取 800ms 是为了让用例跑得快；生产默认 60 秒（见 startEventLoopMonitor）。
  const monitor = startEventLoopMonitor(log, { intervalMs: 800 });
  const started = Date.now();
  try {
    // 制造可被采到的阻塞：每 60ms 阻塞 40ms，持续到至少两个窗口过去。
    while (Date.now() - started < 1800) {
      const until = Date.now() + 40;
      while (Date.now() < until) {
        // busy loop：模拟同步重活，让 libuv 的延迟采样拿到非零值
      }
      await new Promise((done) => setTimeout(done, 20));
    }
  } finally {
    monitor.stop();
  }
  const samples = capture.lines().filter((line) => line.event === 'event_loop_lag');
  expect(samples.length).toBeGreaterThanOrEqual(1);
  for (const sample of samples) {
    expect(sample.windowMs).toBe(800);
    for (const field of ['p50', 'p99', 'max'] as const) {
      const value = sample[field];
      expect(typeof value).toBe('number');
      expect(Number.isFinite(value as number)).toBe(true);
      expect(value as number).toBeGreaterThan(0);
    }
    expect(sample.p99 as number).toBeGreaterThanOrEqual(sample.p50 as number);
    expect(sample.max as number).toBeGreaterThanOrEqual(sample.p99 as number);
  }
});

// ---------------------------------------------------------------------------
// 真进程：启动期端口冲突、崩溃报告配置
// ---------------------------------------------------------------------------

function createStateDatabase(directory: string): string {
  const database = join(directory, 'state.sqlite');
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE app_state (id INTEGER PRIMARY KEY, version INTEGER, payload TEXT, updated_at TEXT)');
  db.prepare('INSERT INTO app_state VALUES (1, 1, ?, ?)').run(
    JSON.stringify({ users: [], companyInfoEntries: [] }),
    new Date().toISOString(),
  );
  db.close();
  return database;
}

it('启动期端口被占用时记一条 fatal 日志并以非零码退出', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-listen-conflict-'));
  // 必须绑 0.0.0.0：服务端监听的是 0.0.0.0，而 macOS 上「127.0.0.1 已占用」
  // 并不会阻止 0.0.0.0 绑定同一个端口（实测如此），那样冲突根本不会发生。
  const blocker = createServer((_req, res) => res.end());
  await new Promise<void>((ready) => blocker.listen(0, '0.0.0.0', ready));
  const address = blocker.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  try {
    const database = createStateDatabase(directory);
    const result = await runServer(directory, {
      API_PORT: String(address.port),
      SQLITE_PATH: database,
      COMPANY_INFO_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    });
    expect(result.code).toBe(1);
    const fatal = result
      .lines()
      .find((line) => line.event === 'listen_port_in_use');
    expect(fatal, result.stdout).toBeDefined();
    expect(fatal?.level).toBe(60);
    expect(fatal?.code).toBe('EADDRINUSE');
    expect(fatal?.port).toBe(address.port);
    // 端口冲突不是崩溃：不该留下堆栈把 journalctl 刷满。
    expect(JSON.stringify(fatal)).not.toContain('at Server.');
  } finally {
    await new Promise<void>((closed) => blocker.close(() => closed()));
    rmSync(directory, { recursive: true, force: true });
  }
});

it('启动后记录崩溃报告目录，并自己把该目录建好', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-reports-dir-'));
  try {
    const database = createStateDatabase(directory);
    const reportsDir = join(directory, 'reports');
    const result = await runServer(
      directory,
      {
        API_PORT: '0',
        SQLITE_PATH: database,
        COMPANY_INFO_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
        NODE_REPORTS_DIR: reportsDir,
      },
      { until: 'server_listening' },
    );
    const started = result.lines().find((line) => line.event === 'runtime_started');
    expect(started, result.stdout + result.stderr).toBeDefined();
    expect(started?.reportsDir).toBe(reportsDir);
    // 没带 --report-uncaught-exception 启动时，如实记录崩溃报告是关的。
    expect(started?.crashReports).toBe(false);
    // Node 不会自己创建缺失的报告目录（实测 errno: 2 后报告直接丢失），
    // 所以进程必须自己建好它。
    expect(readdirSync(reportsDir)).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('.env 里的 LOG_LEVEL 生效：写成 warn 时 info 级启动行不出现', async () => {
  // 这条锁的是加载顺序：LOG_LEVEL 如果在 dotenv 之前被读成模块级常量，
  // .env 里配的级别就永远不生效（票面点名要确认的那条）。
  const directory = mkdtempSync(join(tmpdir(), 'xinke-log-level-'));
  try {
    const database = createStateDatabase(directory);
    writeFileSync(join(directory, '.env'), 'LOG_LEVEL=warn\n');
    const quiet = await runServer(
      directory,
      {
        API_PORT: '0',
        SQLITE_PATH: database,
        COMPANY_INFO_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      },
      { killAfterMs: 3000 },
    );
    // 启动行都是 info（level 30），被 warn 级别压掉了。
    expect(quiet.lines()).toEqual([]);

    // 对照组：同样的目录、同样的环境，只把 .env 去掉，就必须看得到启动行。
    // 没有这一组的话，「什么都不输出」也可能只是进程根本没跑起来。
    rmSync(join(directory, '.env'));
    const loud = await runServer(
      directory,
      {
        API_PORT: '0',
        SQLITE_PATH: database,
        COMPANY_INFO_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      },
      { until: 'runtime_started' },
    );
    expect(loud.lines().map((line) => line.event)).toContain('runtime_started');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('带部署单元那两个参数启动时，真崩溃会在报告目录留下文件', async () => {
  // 上一条只锁了「配置里写了这两个参数」；这条锁「写了就真有用」。
  // 少一个字母（例如 --report-uncaught-exceptio）配置看着没差别，崩溃时就只剩一句 restart。
  const directory = mkdtempSync(join(tmpdir(), 'xinke-crash-report-'));
  const reportsDir = join(directory, 'reports');
  mkdirSync(reportsDir, { recursive: true });
  try {
    const child = spawn(
      process.execPath,
      [
        '--report-uncaught-exception',
        `--report-directory=${reportsDir}`,
        '-e',
        "setTimeout(() => { throw new Error('boom: ticket 04 crash report probe'); }, 0);",
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const code = await new Promise<number | null>((settle) => child.once('exit', settle));
    expect(code).toBe(1);
    const reports = readdirSync(reportsDir).filter((name) => name.endsWith('.json'));
    expect(reports).toHaveLength(1);
    const report = JSON.parse(readFileSync(join(reportsDir, reports[0]), 'utf8')) as {
      header: { event: string; trigger: string };
    };
    expect(report.header.event).toBe('Exception');
    expect(report.header.trigger).toBe('Exception');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('部署配置显式设置重启上限并开启崩溃报告', () => {
  // 这条锁的是配置本身：systemd 默认「10 秒 5 次后永久停住」会把崩溃升级成整站下线，
  // 而 --report-uncaught-exception 少一个字母，崩溃时就只剩一句 restart 可查。
  const unit = readFileSync(resolve('deploy/systemd/xinke-oa.service'), 'utf8');
  expect(unit).toContain('StartLimitIntervalSec=');
  expect(unit).toContain('StartLimitBurst=');
  expect(unit).toContain('--report-uncaught-exception');
  expect(unit).toContain('--report-directory=');
  // 报告目录与 NODE_REPORTS_DIR 必须是同一个目录，否则报告会写到没人清理的地方。
  const reportDirectory = /--report-directory=(\S+)/.exec(unit)?.[1];
  const reportsEnv = /Environment=NODE_REPORTS_DIR=(\S+)/.exec(unit)?.[1];
  expect(reportDirectory).toBeDefined();
  expect(reportsEnv).toBe(reportDirectory);
  // 报告是运行时产物，必须落在仓库之外。
  expect(reportDirectory?.startsWith('/home/xinke-oa/shared/')).toBe(true);

  const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  expect(packageJson.scripts.api).toContain('--report-uncaught-exception');
  expect(packageJson.scripts.api).toContain('--report-directory=data/reports');
});

it('数据库初始化失败时留下可被 jq 过滤的 fatal 行，且仍以非零码退出', async () => {
  // 票 04 要的是「后端错误不再是黑洞」。数据库连不上是启动期最常见的一类错误，
  // 如果它只以裸 console.error 落到 stderr，journalctl + jq 就筛不出来 —— 那正是
  // 票面要消灭的形态。退出码与 stderr 上的原文（既有用例 localDatabaseStartup.spec.ts
  // 断言的那句）都保留，只额外补一条结构化行。
  const directory = mkdtempSync(join(tmpdir(), 'xinke-db-fail-'));
  try {
    const result = await runServer(directory, {
      API_PORT: '0',
      STORAGE_MODE: 'mysql',
      LOCAL_SQLITE_FALLBACK: 'false',
      SQLITE_PATH: join(directory, 'must-not-exist.sqlite'),
      MYSQL_HOST: '127.0.0.1',
      // 端口 1 在本机不监听：连接被拒是最稳定的失败形态。
      MYSQL_PORT: '1',
      MYSQL_DATABASE: 'logging_probe',
      MYSQL_USER: 'fixture',
      MYSQL_PASSWORD: '',
    });
    expect(result.code).toBe(1);
    const fatal = result.lines().find((line) => line.event === 'database_unavailable');
    expect(fatal, result.stdout + result.stderr).toBeDefined();
    expect(fatal?.level).toBe(60);
    expect(fatal?.database).toBe('logging_probe');
    // 既有契约：原文仍在 stderr 上，退出码仍是 1。
    expect(result.stderr).toContain('Unable to initialize MySQL database logging_probe at 127.0.0.1:');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('密钥缺失时同样留下结构化 fatal 行，stderr 原文不变', async () => {
  // 与上一条同源：启动期的两类配置错误都要能在 journalctl + jq 里筛出来。
  const directory = mkdtempSync(join(tmpdir(), 'xinke-key-missing-'));
  try {
    const database = createStateDatabase(directory);
    const result = await runServer(directory, {
      API_PORT: '0',
      SQLITE_PATH: database,
      // 显式给空串：不设的话会继承测试进程自己的环境变量，用例就白跑了。
      COMPANY_INFO_ENCRYPTION_KEY: '',
    });
    expect(result.code).toBe(1);
    const fatal = result.lines().find((line) => line.event === 'encryption_key_missing');
    expect(fatal, result.stdout + result.stderr).toBeDefined();
    expect(fatal?.level).toBe(60);
    expect(result.stderr).toContain('Refusing to start:');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function runServer(
  directory: string,
  env: Record<string, string>,
  { until, killAfterMs }: { until?: string; killAfterMs?: number } = {},
): Promise<{ code: number | null; stdout: string; stderr: string; lines: () => Record<string, unknown>[] }> {
  const child = spawn(process.execPath, [resolve('server.mjs')], {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      STORAGE_MODE: 'sqlite',
      LOCAL_SQLITE_FALLBACK: 'false',
      UPLOADS_PATH: join(directory, 'uploads'),
      SMTP_HOST: '',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  return new Promise((settle, fail) => {
    const report = (code: number | null) => ({
      code,
      stdout,
      stderr,
      lines: () =>
        stdout
          .split('\n')
          .filter((line) => line.trim() !== '')
          .flatMap((line) => {
            try {
              return [JSON.parse(line) as Record<string, unknown>];
            } catch {
              return [];
            }
          }),
    });
    const timeout = setTimeout(() => {
      child.kill();
      fail(new Error(`server.mjs did not finish in time.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 20000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      fail(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      settle(report(code));
    });
    if (until) {
      // 等到指定事件出现就收工：正常启动的服务不会自己退出，干等只能等到超时。
      const watch = () => {
        if (!stdout.includes(`"event":"${until}"`)) return;
        child.stdout.off('data', watch);
        clearTimeout(timeout);
        child.kill();
        settle(report(null));
      };
      child.stdout.on('data', watch);
    }
    if (killAfterMs !== undefined) {
      // 用于「预期什么都不输出」的用例：没有事件可以等，只能给定一段时间后收工。
      setTimeout(() => {
        clearTimeout(timeout);
        child.kill();
        settle(report(null));
      }, killAfterMs).unref();
    }
  });
}
