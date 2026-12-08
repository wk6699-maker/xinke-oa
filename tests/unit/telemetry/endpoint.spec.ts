import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { distDir, projectRoot } from '../../../server/config.mjs';
import {
  createHttpLogger,
  createLogger,
  createRequestBoundary,
} from '../../../server/logging.mjs';
import { createRouter } from '../../../server/router.mjs';
import { sessions } from '../../../server/session.mjs';
import {
  createFileTelemetrySink,
  createTelemetryLimiter,
  TELEMETRY_MAX_BODY_BYTES,
  telemetryDirectory,
} from '../../../server/telemetry.mjs';

/**
 * 票 05 的服务端验收都落在外部可观察的行为上：HTTP 响应码、落盘的 JSONL、
 * 同一请求的日志行。所以这里不起 mock，直接拿真实装配层（logging.mjs 的
 * 请求边界 + router）起一个真 HTTP 服务，断言响应与磁盘。
 *
 * 落盘目录注入到临时目录：真实路径（var/telemetry）由 telemetryDirectory()
 * 的用例单独锁住，其余用例只关心「写进去的内容对不对」，不该往仓库里写文件。
 */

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

/** 本地日期戳，与服务端切分文件名的口径一致（不是 UTC 日期）。 */
function dayStamp(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

type TelemetryContext = {
  baseURL: string;
  directory: string;
  token: string;
  /** 未登录请求用的 fetch：不带 cookie。 */
  anonymous: (path: string, init?: RequestInit) => Promise<Response>;
  /** 已登录请求用的 fetch。 */
  request: (path: string, init?: RequestInit) => Promise<Response>;
  lines: () => Record<string, unknown>[];
  readJsonl: (stamp?: string) => Record<string, unknown>[];
  jsonlFiles: () => string[];
  close: () => Promise<void>;
};

async function withTelemetryServer(
  run: (context: TelemetryContext) => Promise<void>,
  options: { limiterLimit?: number; directory?: string } = {},
) {
  const directory = options.directory ?? mkdtempSync(join(tmpdir(), 'xinke-telemetry-'));
  const capture = captureStream();
  const log = createLogger({ level: 'info', stream: capture.stream });
  const httpLogger = createHttpLogger(log);
  const sink = createFileTelemetrySink({ directory });
  const limiter = createTelemetryLimiter({
    limit: options.limiterLimit ?? 60,
    windowMs: 60_000,
  });
  const router = createRouter({ telemetrySink: sink, telemetryLimiter: limiter } as never);
  const boundary = createRequestBoundary({ handler: router as never, httpLogger, log });
  const server = createServer(boundary);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  const baseURL = `http://127.0.0.1:${address.port}`;
  const token = `telemetry-test-${randomUUID()}`;
  sessions.set(token, { userId: 'admin', lastActivity: Date.now() });
  const cookie = `xinke_session=${token}`;

  // 目录不可读（写入失败用例里它被一个普通文件占住）时按「一个文件都没有」算，
  // 那正是该用例要断言的状态。
  const jsonlFiles = () => {
    try {
      return readdirSync(directory).filter((name) => name.endsWith('.jsonl'));
    } catch {
      return [];
    }
  };

  const context: TelemetryContext = {
    baseURL,
    directory,
    token,
    anonymous: (path, init) => fetch(`${baseURL}${path}`, init),
    request: (path, init = {}) =>
      fetch(`${baseURL}${path}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), cookie },
      }),
    lines: capture.lines,
    jsonlFiles,
    readJsonl(stamp = dayStamp(new Date())) {
      const file = join(directory, `${stamp}.jsonl`);
      return readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    },
    async close() {
      sessions.delete(token);
      await new Promise<void>((closed) => server.close(() => closed()));
      // 清理是 best-effort，不能因为它失败就把 spec 判红（票 12）。
      //
      // Linux 上 rmSync 删 `<普通文件>/telemetry` 会抛 ENOTDIR：recursive 实现先
      // lstat 路径，撞上普通文件就是 ENOTDIR，而 `force: true` 只吞 ENOENT。
      // macOS 容忍这种情形，所以本机一直绿。偏偏「写入失败」那条用例正是拿普通
      // 文件占住目录名来造 ENOTDIR 的 —— 目录本来就建不成，也就没有东西可清。
      // 断言在 close() 之前已经全部执行完，这里吞掉异常不影响任何一条。
      try {
        rmSync(directory, { recursive: true, force: true });
      } catch {
        // 清理失败不影响断言；临时目录留给系统回收。
      }
    },
  };

  try {
    await run(context);
  } finally {
    await context.close();
  }
}

const postEvents = (events: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ events }),
});

const sampleEvent = (overrides: Record<string, unknown> = {}) => ({
  kind: 'error',
  at: new Date().toISOString(),
  route: '/records',
  message: 'probe: deliberate browser error',
  stack: 'Error: probe: deliberate browser error\n    at src/App.tsx:12:3',
  source: 'window.error',
  ...overrides,
});

// ---------------------------------------------------------------------------
// 响应码：204 / 400 / 401 / 413 / 429
// ---------------------------------------------------------------------------

it('未登录时返回 401，且不落盘', async () => {
  await withTelemetryServer(async ({ anonymous, jsonlFiles }) => {
    const response = await anonymous('/api/telemetry', postEvents([sampleEvent()]));
    expect(response.status).toBe(401);
    expect(jsonlFiles()).toEqual([]);
  });
});

it('载荷不是合法 JSON 时返回 400', async () => {
  await withTelemetryServer(async ({ request, jsonlFiles }) => {
    const response = await request('/api/telemetry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ this is not json',
    });
    expect(response.status).toBe(400);
    expect(jsonlFiles()).toEqual([]);
  });
});

it('events 不是数组时返回 400', async () => {
  await withTelemetryServer(async ({ request, jsonlFiles }) => {
    for (const body of [{ events: 'nope' }, { events: [] }, {}]) {
      const response = await request('/api/telemetry', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(jsonlFiles()).toEqual([]);
  });
});

it('kind 不在枚举内时返回 400，整批都不落盘', async () => {
  await withTelemetryServer(async ({ request, jsonlFiles }) => {
    const response = await request(
      '/api/telemetry',
      postEvents([sampleEvent(), sampleEvent({ kind: 'not-a-kind' })]),
    );
    expect(response.status).toBe(400);
    expect(jsonlFiles()).toEqual([]);
  });
});

it('请求体超过 64 KB 时返回 413', async () => {
  await withTelemetryServer(async ({ request, jsonlFiles }) => {
    const padding = 'x'.repeat(TELEMETRY_MAX_BODY_BYTES);
    const response = await request(
      '/api/telemetry',
      postEvents([sampleEvent({ message: padding })]),
    );
    expect(response.status).toBe(413);
    expect(jsonlFiles()).toEqual([]);
  });
});

it('chunked 且没有 content-length 的超大请求也返回 413', async () => {
  // 上面那条用例只守住 content-length 那道闸：客户端老实报了长度，服务端在
  // 读第一个字节之前就能拒绝。但 `Transfer-Encoding: chunked` 的请求**没有**
  // content-length，长度只能在边读边判里发现。把 readJsonBody 的累积判定删掉
  // 只留 content-length 判断，这条会红、上面那条不会 —— 两道闸各有一条用例。
  await withTelemetryServer(async ({ baseURL, token, jsonlFiles }) => {
    const payload = JSON.stringify({
      events: [sampleEvent({ message: 'y'.repeat(50 * 1024) })],
    });
    // 50 KB < 64 KB 上限本身不超，所以这里必须真的超：用一个明显越过上限的体，
    // 同时确认「没有 content-length 时服务端仍能凭累积长度拒绝」。
    const oversized = JSON.stringify({
      events: [sampleEvent({ message: 'z'.repeat(TELEMETRY_MAX_BODY_BYTES) })],
    });
    expect(payload.length).toBeLessThan(TELEMETRY_MAX_BODY_BYTES);
    expect(oversized.length).toBeGreaterThan(TELEMETRY_MAX_BODY_BYTES);

    const response = await postChunked(baseURL, '/api/telemetry', oversized, token);
    expect(response.status).toBe(413);
    expect(jsonlFiles()).toEqual([]);
  });
});

/**
 * 用 `Transfer-Encoding: chunked` 发请求：不设 content-length，分多段写出。
 *
 * fetch 对字符串 body 会自动补 content-length，所以这里必须落到 node:http。
 */
function postChunked(
  baseURL: string,
  path: string,
  body: string,
  token: string,
): Promise<{ status: number }> {
  const { hostname, port } = new URL(baseURL);
  return new Promise((resolveResponse, rejectResponse) => {
    const req = httpRequest(
      {
        hostname,
        port: Number(port),
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `xinke_session=${token}`,
          // 显式声明 chunked：node 见到它就一定不会补 content-length。
          'transfer-encoding': 'chunked',
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolveResponse({ status: res.statusCode ?? 0 }));
      },
    );
    req.on('error', rejectResponse);
    // 分 4 段写，确保服务端走的是「边读边累积」而不是「一次读全」。
    const chunkSize = Math.ceil(body.length / 4);
    for (let offset = 0; offset < body.length; offset += chunkSize) {
      req.write(body.slice(offset, offset + chunkSize));
    }
    req.end();
  });
}

it('同一会话超过每分钟条数上限时返回 429，且超限那批不落盘', async () => {
  await withTelemetryServer(
    async ({ request, readJsonl }) => {
      const accepted = await request(
        '/api/telemetry',
        postEvents([sampleEvent(), sampleEvent({ message: 'second' })]),
      );
      expect(accepted.status).toBe(204);
      expect(readJsonl()).toHaveLength(2);

      const rejected = await request(
        '/api/telemetry',
        postEvents([sampleEvent({ message: 'over the limit' })]),
      );
      expect(rejected.status).toBe(429);
      // 被限流的那批一条都不能进文件：限流的意义是别把磁盘写满。
      expect(readJsonl()).toHaveLength(2);
      expect(JSON.stringify(readJsonl())).not.toContain('over the limit');
    },
    { limiterLimit: 2 },
  );
});

it('合法请求返回 204 且没有响应体', async () => {
  await withTelemetryServer(async ({ request }) => {
    const response = await request('/api/telemetry', postEvents([sampleEvent()]));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });
});

// ---------------------------------------------------------------------------
// 落盘内容：合法 JSON、recvAt、reqId、pathname、截断、白名单
// ---------------------------------------------------------------------------

it('事件落成一行合法 JSON，含客户端字段与服务端补充的 recvAt、reqId', async () => {
  await withTelemetryServer(async ({ request, readJsonl, lines }) => {
    const response = await request('/api/telemetry', postEvents([sampleEvent()]));
    expect(response.status).toBe(204);

    const written = readJsonl();
    expect(written).toHaveLength(1);
    const [line] = written;
    expect(line?.kind).toBe('error');
    expect(line?.message).toBe('probe: deliberate browser error');
    expect(line?.route).toBe('/records');
    expect(line?.source).toBe('window.error');
    expect(typeof line?.stack).toBe('string');
    expect(String(line?.stack)).toContain('src/App.tsx:12:3');

    // recvAt 是服务端时钟，不是客户端 at 的回声。
    expect(typeof line?.recvAt).toBe('string');
    const recvAt = Date.parse(String(line?.recvAt));
    expect(Number.isFinite(recvAt)).toBe(true);
    expect(Math.abs(Date.now() - recvAt)).toBeLessThan(60_000);

    // reqId 与同一次请求的日志行一致：这就是「连起来」的可验证形式。
    const requestId = response.headers.get('x-request-id');
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(line?.reqId).toBe(requestId);
    const requestLines = lines().filter((entry) => entry.reqId === requestId);
    expect(requestLines.length).toBeGreaterThanOrEqual(2);
    expect(requestLines.some((entry) => entry.event === 'request_started')).toBe(true);
    expect(requestLines.some((entry) => entry.statusCode === 204)).toBe(true);
  });
});

it('落盘文件名用服务端收到的本地日期，不用客户端的 at', async () => {
  await withTelemetryServer(async ({ request, readJsonl, jsonlFiles }) => {
    // 客户端谎报一个 1999 年的 at：文件名仍必须是今天，行里的 at 保留原值作参考。
    await request('/api/telemetry', postEvents([sampleEvent({ at: '1999-01-01T00:00:00.000Z' })]));
    const files = jsonlFiles();
    expect(files).toEqual([`${dayStamp(new Date())}.jsonl`]);
    const [line] = readJsonl();
    expect(line?.at).toBe('1999-01-01T00:00:00.000Z');
  });
});

it('route 只保留 pathname，query 与穿越片段都不进文件', async () => {
  await withTelemetryServer(async ({ request, readJsonl }) => {
    await request(
      '/api/telemetry',
      postEvents([
        sampleEvent({ route: '/records/../clients?clientId=C-1024#top' }),
        sampleEvent({ route: 'https://example.test/ledger?amount=99' }),
      ]),
    );
    const routes = readJsonl().map((line) => line.route);
    expect(routes).toEqual(['/clients', '/ledger']);
    const serialized = JSON.stringify(readJsonl());
    expect(serialized).not.toContain('clientId');
    expect(serialized).not.toContain('amount');
  });
});

it('超长的 message、stack、route 在写入前被截断', async () => {
  await withTelemetryServer(async ({ request, readJsonl }) => {
    await request(
      '/api/telemetry',
      postEvents([
        sampleEvent({
          message: 'm'.repeat(4000),
          stack: Array.from({ length: 60 }, (_, index) => `    at frame${index} (src/a.ts:${index}:1)`).join('\n'),
          route: `/${'r'.repeat(500)}`,
        }),
      ]),
    );
    const [line] = readJsonl();
    expect(String(line?.message).length).toBeLessThanOrEqual(500);
    expect(String(line?.stack).length).toBeLessThanOrEqual(8000);
    expect(String(line?.route).length).toBeLessThanOrEqual(200);
    // 堆栈只留前 20 帧：第 21 帧及以后不出现。
    const stack = String(line?.stack);
    expect(stack).toContain('frame0');
    expect(stack).toContain('frame19');
    expect(stack).not.toContain('frame20');
  });
});

it('buildId 作为一等字段落盘，不塞进受白名单限制的 meta', async () => {
  await withTelemetryServer(async ({ request, readJsonl }) => {
    await request('/api/telemetry', postEvents([sampleEvent({ buildId: 'a1b2c3d' })]));
    const [line] = readJsonl();
    // 票 09 靠这个字段把堆栈对回 var/sourcemaps/<buildId>/，所以它必须在顶层。
    expect(line?.buildId).toBe('a1b2c3d');
    expect(line?.meta).toBeUndefined();
    // 与 source 各管一件事：source 只回答来源类别，不掺构建标识。
    expect(line?.source).toBe('window.error');
  });
});

it('buildId 超长时截断到 100，与 source 同宽', async () => {
  await withTelemetryServer(async ({ request, readJsonl }) => {
    await request('/api/telemetry', postEvents([sampleEvent({ buildId: 'b'.repeat(500) })]));
    const [line] = readJsonl();
    expect(String(line?.buildId)).toHaveLength(100);
    expect(line?.buildId).toBe('b'.repeat(100));
  });
});

it('没有 buildId 时记录里没有这个键，而不是空串或 undefined', async () => {
  await withTelemetryServer(async ({ request, readJsonl }) => {
    await request('/api/telemetry', postEvents([sampleEvent({ buildId: '' }), sampleEvent()]));
    const written = readJsonl();
    expect(written).toHaveLength(2);
    for (const line of written) {
      // `'buildId' in line === false`：jq 里 `has("buildId")` 为 false，
      // 与「有这个键但值是空」区分开——后者会让票 09 去找一个空目录。
      expect(Object.prototype.hasOwnProperty.call(line, 'buildId')).toBe(false);
      expect(line?.buildId).toBeUndefined();
    }
  });
});

it('meta 只留白名单内的键，值只留 string/number/boolean', async () => {
  await withTelemetryServer(async ({ request, readJsonl }) => {
    await request(
      '/api/telemetry',
      postEvents([
        sampleEvent({
          meta: {
            component: 'RecordModal',
            boundary: 'lazy-page',
            attempt: 2,
            status: true,
            clientName: '深圳某某有限公司',
            amount: 88000,
            nested: { secret: 'x' },
            list: ['a'],
          },
        }),
      ]),
    );
    const [line] = readJsonl();
    expect(line?.meta).toEqual({
      component: 'RecordModal',
      boundary: 'lazy-page',
      attempt: 2,
      status: true,
    });
    const serialized = JSON.stringify(line);
    expect(serialized).not.toContain('深圳某某有限公司');
    expect(serialized).not.toContain('88000');
  });
});

it('落盘目录由仓库根推出，不写死绝对路径，也不在发布产物目录里', () => {
  const directory = telemetryDirectory();
  // 与 config.mjs 的 projectRoot 同源：换个工作目录启动服务，落点也不漂。
  expect(directory).toBe(resolve(projectRoot, 'var', 'telemetry'));
  expect(directory).toBe(resolve('var', 'telemetry'));
  // 发布脚本对 dist/ 做整目录覆盖，日志放那里等于把现场交给下一次发布。
  expect(directory.startsWith(distDir)).toBe(false);
});

it('写入失败只记一条错误日志，请求仍按成功处理', async () => {
  // 用普通文件占住目录名：mkdir 必然报 ENOTDIR，写入路径彻底不可用。
  const blocker = join(tmpdir(), `xinke-telemetry-blocked-${randomUUID()}`);
  writeFileSync(blocker, 'not a directory');
  try {
    await withTelemetryServer(
      async ({ request, lines, jsonlFiles }) => {
        const response = await request('/api/telemetry', postEvents([sampleEvent()]));
        // 遥测写入失败不能把主流程拖挂：前端拿到 204，服务端只留一条错误日志。
        expect(response.status).toBe(204);
        expect(jsonlFiles()).toEqual([]);
        const failures = lines().filter((line) => line.event === 'telemetry_write_failed');
        expect(failures).toHaveLength(1);
        expect(String(failures[0]?.message ?? '')).toContain('ENOTDIR');
      },
      { directory: join(blocker, 'telemetry') },
    );
  } finally {
    rmSync(blocker, { force: true });
  }
});
