import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  createHttpLogger,
  createLogger,
  createRequestBoundary,
} from '../../../server/logging.mjs';
import { createRouter } from '../../../server/router.mjs';
import { sessions } from '../../../server/session.mjs';
import {
  createFileTelemetrySink,
  dayStamp,
  readTailLines,
} from '../../../server/telemetry.mjs';

/**
 * 票 08 的查询端点 `GET /api/telemetry/recent`（spec §10）。
 *
 * 与 endpoint.spec.ts 同一套理由：不起 mock，直接拿真实装配层（请求边界 +
 * router）起 HTTP 服务，断言响应体与响应码。落盘目录注入临时目录。
 *
 * 权限判定走真实链路：deps.readState() 返回的 payload 交给 server/access.mjs
 * 的 permissionSet，所以「管理员放行、其他角色 403」测的是线上那一套判定，
 * 不是本模块自己写的一份平行实现。
 */

const ADMIN = { id: 'admin', name: '管理员', role: '管理员', status: '启用' };
const STAFF = { id: 'staff-1', name: '仓管', role: 'warehouse', status: '启用' };

function captureStream() {
  const chunks: string[] = [];
  return {
    stream: {
      write(chunk: string) {
        chunks.push(String(chunk));
        return true;
      },
    },
  };
}

type RecentContext = {
  directory: string;
  adminToken: string;
  staffToken: string;
  request: (path: string, cookie?: string) => Promise<Response>;
  json: (path: string, cookie?: string) => Promise<{ status: number; body: any }>;
  /** 以管理员身份 POST 一批事件（走真实的写入路径，用于端到端用例）。 */
  post: (path: string, payload: unknown) => Promise<Response>;
  /** 往当天的 JSONL 里写行，模拟票 05/06/07 已经落下的数据。 */
  seed: (records: Record<string, unknown>[], stamp?: string) => void;
  close: () => Promise<void>;
};

async function withRecentServer(
  run: (context: RecentContext) => Promise<void>,
  options: {
    users?: unknown[];
    readStateError?: Error;
    permissionGroups?: unknown[];
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'xinke-recent-'));
  const capture = captureStream();
  const log = createLogger({ level: 'info', stream: capture.stream });
  const httpLogger = createHttpLogger(log);
  const router = createRouter({
    telemetrySink: createFileTelemetrySink({ directory }),
    telemetryDirectory: directory,
    readState: async () => {
      if (options.readStateError) throw options.readStateError;
      return {
        version: 1,
        payload: {
          users: options.users ?? [ADMIN, STAFF],
          permissionGroups: options.permissionGroups ?? [],
        },
      };
    },
  } as never);
  const boundary = createRequestBoundary({ handler: router as never, httpLogger, log });
  const server = createServer(boundary);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  const baseURL = `http://127.0.0.1:${address.port}`;

  const adminToken = `recent-admin-${randomUUID()}`;
  const staffToken = `recent-staff-${randomUUID()}`;
  sessions.set(adminToken, { userId: ADMIN.id, lastActivity: Date.now() });
  sessions.set(staffToken, { userId: STAFF.id, lastActivity: Date.now() });

  const request = (path: string, cookie?: string) =>
    fetch(`${baseURL}${path}`, cookie ? { headers: { cookie: `xinke_session=${cookie}` } } : {});

  const context: RecentContext = {
    directory,
    adminToken,
    staffToken,
    request,
    async json(path, cookie = adminToken) {
      const response = await request(path, cookie);
      const text = await response.text();
      return { status: response.status, body: text === '' ? null : JSON.parse(text) };
    },
    post(path, payload) {
      return fetch(`${baseURL}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: `xinke_session=${adminToken}` },
        body: JSON.stringify(payload),
      });
    },
    seed(records, stamp = dayStamp(new Date())) {
      writeFileSync(
        join(directory, `${stamp}.jsonl`),
        records.map((record) => `${JSON.stringify(record)}\n`).join(''),
        'utf8',
      );
    },
    async close() {
      sessions.delete(adminToken);
      sessions.delete(staffToken);
      await new Promise<void>((closed) => server.close(() => closed()));
      rmSync(directory, { recursive: true, force: true });
    },
  };

  try {
    await run(context);
  } finally {
    await context.close();
  }
}

const record = (overrides: Record<string, unknown> = {}) => ({
  kind: 'error',
  at: '2026-12-08T10:00:00.000Z',
  route: '/records',
  message: 'probe: deliberate browser error',
  recvAt: '2026-12-08T10:00:00.100Z',
  reqId: 'req-1',
  ...overrides,
});

// ---------------------------------------------------------------------------
// 鉴权：401 / 403 / 200
// ---------------------------------------------------------------------------

it('未登录时返回 401，且不吐任何事件', async () => {
  await withRecentServer(async ({ request, seed }) => {
    seed([record()]);
    const response = await request('/api/telemetry/recent');
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain('deliberate');
  });
});

it('非管理员返回 403（复用 access.mjs 的 * 判定，不是新造一套）', async () => {
  await withRecentServer(async ({ json, seed, staffToken }) => {
    seed([record()]);
    const { status, body } = await json('/api/telemetry/recent', staffToken);
    expect(status).toBe(403);
    expect(body.events).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('deliberate');
  });
});

it('权限组里即使显式给了别的权限，没有 * 仍然是 403', async () => {
  await withRecentServer(
    async ({ json, seed, staffToken }) => {
      seed([record()]);
      const { status } = await json('/api/telemetry/recent', staffToken);
      expect(status).toBe(403);
    },
    {
      users: [ADMIN, { ...STAFF, permissionGroupId: 'g1' }],
      permissionGroups: [{ id: 'g1', name: '仓库', permissions: ['records', 'inventory'] }],
    },
  );
});

it('停用用户返回 401 并清掉会话，与 /api/state 同口径', async () => {
  await withRecentServer(
    async ({ json, seed, staffToken }) => {
      seed([record()]);
      const { status } = await json('/api/telemetry/recent', staffToken);
      // 停用用户不是「权限不够」，是「这个人不该再进来」：按 state.mjs 的既有
      // 约定删会话回 401，别让一个已停用的账号继续拿到 403 这种「你还在」的信号。
      expect(status).toBe(401);
    },
    { users: [ADMIN, { ...STAFF, status: '停用' }] },
  );
});

it('读不到状态时返回 503，而不是把空列表当成「没有事件」', async () => {
  await withRecentServer(
    async ({ json }) => {
      const { status } = await json('/api/telemetry/recent');
      expect(status).toBe(503);
    },
    { readStateError: new Error('MySQL read failed') },
  );
});

// ---------------------------------------------------------------------------
// 响应形状：{ events, serverTime, truncated }，倒序
// ---------------------------------------------------------------------------

it('返回 { events, serverTime, truncated }，事件按时间倒序', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed([record({ message: 'first' }), record({ message: 'second' }), record({ message: 'third' })]);
    const { status, body } = await json('/api/telemetry/recent');
    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(['events', 'serverTime', 'truncated']);
    expect(body.events.map((event: { message: string }) => event.message)).toEqual([
      'third',
      'second',
      'first',
    ]);
    expect(body.truncated).toBe(false);
    const serverTime = Date.parse(body.serverTime);
    expect(Number.isFinite(serverTime)).toBe(true);
    expect(Math.abs(Date.now() - serverTime)).toBeLessThan(60_000);
  });
});

it('默认返回最近 50 条', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed(Array.from({ length: 60 }, (_, index) => record({ message: `m${index}` })));
    const { body } = await json('/api/telemetry/recent');
    expect(body.events).toHaveLength(50);
    // 取的是尾部：最后一条是 m59，不是 m0。
    expect(body.events[0].message).toBe('m59');
    expect(body.events.at(-1).message).toBe('m10');
    expect(body.truncated).toBe(true);
  });
});

it('limit 上限 200：要 500 条也只给 200 条', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed(Array.from({ length: 250 }, (_, index) => record({ message: `m${index}` })));
    const { body } = await json('/api/telemetry/recent?limit=500');
    expect(body.events).toHaveLength(200);
    expect(body.events[0].message).toBe('m249');
  });
});

it('limit 生效：要 3 条就只给 3 条，且 truncated 为 true', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed(Array.from({ length: 10 }, (_, index) => record({ message: `m${index}` })));
    const { body } = await json('/api/telemetry/recent?limit=3');
    expect(body.events.map((event: { message: string }) => event.message)).toEqual([
      'm9',
      'm8',
      'm7',
    ]);
    expect(body.truncated).toBe(true);
  });
});

it('limit 是垃圾值时退回默认 50，不返回 400', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed(Array.from({ length: 60 }, (_, index) => record({ message: `m${index}` })));
    for (const value of ['abc', '0', '-5', '', ' ']) {
      const { status, body } = await json(`/api/telemetry/recent?limit=${encodeURIComponent(value)}`);
      expect(status, value).toBe(200);
      expect(body.events, value).toHaveLength(50);
    }
  });
});

it('当天没有落盘文件时返回空列表，不是 500', async () => {
  await withRecentServer(async ({ json }) => {
    const { status, body } = await json('/api/telemetry/recent');
    expect(status).toBe(200);
    expect(body.events).toEqual([]);
    expect(body.truncated).toBe(false);
  });
});

it('只读当天的文件，不把昨天的记录混进来', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed([record({ message: 'yesterday' })], '1999-01-01');
    seed([record({ message: 'today' })]);
    const { body } = await json('/api/telemetry/recent');
    expect(body.events.map((event: { message: string }) => event.message)).toEqual(['today']);
  });
});

it('尾部有坏行时跳过它，其余照常返回', async () => {
  await withRecentServer(async ({ json, directory }) => {
    const file = join(directory, `${dayStamp(new Date())}.jsonl`);
    writeFileSync(
      file,
      [JSON.stringify(record({ message: 'good-1' })), '{ not json', '', JSON.stringify(record({ message: 'good-2' })), ''].join('\n'),
      'utf8',
    );
    const { status, body } = await json('/api/telemetry/recent');
    expect(status).toBe(200);
    expect(body.events.map((event: { message: string }) => event.message)).toEqual([
      'good-2',
      'good-1',
    ]);
  });
});

it('只透传白名单字段：磁盘上多出来的键不会跟着响应出去', async () => {
  await withRecentServer(async ({ json, seed }) => {
    seed([
      record({
        message: 'ok',
        customerName: '张三',
        idCard: '110101199001011234',
        formValue: 'amount=99',
        cookie: 'xinke_session=secret',
      }),
    ]);
    const { body } = await json('/api/telemetry/recent');
    expect(body.events).toHaveLength(1);
    expect(body.events[0].message).toBe('ok');
    const serialized = JSON.stringify(body);
    for (const leak of ['张三', '110101199001011234', 'amount=99', 'xinke_session=secret']) {
      expect(serialized, leak).not.toContain(leak);
    }
  });
});

it('buildId 是白名单字段：写入侧落了盘，读回来也要在', async () => {
  // 写入侧 `normalizeEvent` 明确把 buildId 落盘（票 06 的一等字段），票 09 靠它
  // 定位对应的 sourcemap 目录。但 `recentEvent` 按白名单重建对象——白名单漏了
  // 它，`/api/telemetry/recent` 就永远不返回 buildId，诊断面板上的 `build=…`
  // 恒为 undefined，sourcemap 定位在这条路上断掉。
  await withRecentServer(async ({ json, seed }) => {
    seed([record({ message: 'with build', buildId: 'b-20261209-abc123' })]);
    const { status, body } = await json('/api/telemetry/recent');
    expect(status).toBe(200);
    expect(body.events).toHaveLength(1);
    expect(body.events[0].buildId).toBe('b-20261209-abc123');
  });
});

it('buildId 走完一整条路：POST 落盘后 GET recent 能读回来', async () => {
  // 上一条用 seed 伪造磁盘行，只守住了读取侧的白名单。这一条真发一次 POST，
  // 让 normalizeEvent 自己写盘，再读回来 —— 写入侧与读取侧必须对同一个字段名
  // 达成一致，任何一侧改名都会让这条红。
  await withRecentServer(async ({ post, json }) => {
    const posted = await post('/api/telemetry', {
      events: [
        {
          kind: 'error',
          at: '2026-12-09T01:00:00.000Z',
          route: '/records',
          message: 'e2e buildId',
          buildId: 'b-e2e-20261209',
        },
      ],
    });
    expect(posted.status).toBe(204);

    const { body } = await json('/api/telemetry/recent');
    const event = body.events.find(
      (item: { message?: string }) => item.message === 'e2e buildId',
    );
    expect(event).toBeTruthy();
    expect(event.buildId).toBe('b-e2e-20261209');
  });
});

// ---------------------------------------------------------------------------
// 只读尾部：不把 20 MB 的文件整个读进内存
// ---------------------------------------------------------------------------

it('readTailLines 只从文件尾部读，bytesRead 远小于文件大小', async () => {
  await withRecentServer(async ({ directory }) => {
    const file = join(directory, 'big.jsonl');
    const padding = 'x'.repeat(50_000);
    const lines = Array.from({ length: 200 }, (_, index) =>
      JSON.stringify(record({ message: `m${index}`, stack: padding })),
    );
    writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
    const fileSize = statSync(file).size;
    expect(fileSize).toBeGreaterThan(9 * 1024 * 1024);

    const tail = await readTailLines(file, { maxLines: 5, maxBytes: 256 * 1024 });
    expect(tail.bytesRead).toBeLessThanOrEqual(256 * 1024);
    expect(tail.bytesRead).toBeLessThan(fileSize / 10);
    expect(tail.lines.length).toBeLessThanOrEqual(5);
    expect(tail.truncated).toBe(true);
    // 读到的都是完整行，没有半截 JSON。
    for (const line of tail.lines) expect(() => JSON.parse(line)).not.toThrow();
  });
});

it('readTailLines 在小文件上返回全部行且 truncated 为 false', async () => {
  await withRecentServer(async ({ directory }) => {
    const file = join(directory, 'small.jsonl');
    writeFileSync(file, `${['a', 'b', 'c'].map((m) => JSON.stringify(record({ message: m }))).join('\n')}\n`, 'utf8');
    const tail = await readTailLines(file, { maxLines: 5 });
    expect(tail.lines.map((line) => JSON.parse(line).message)).toEqual(['a', 'b', 'c']);
    expect(tail.truncated).toBe(false);
  });
});

it('readTailLines 对不存在的文件返回空而不是抛错', async () => {
  await withRecentServer(async ({ directory }) => {
    const tail = await readTailLines(join(directory, 'missing.jsonl'), { maxLines: 5 });
    expect(tail.lines).toEqual([]);
    expect(tail.bytesRead).toBe(0);
    expect(tail.truncated).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 票 08 面板纯逻辑：报告文本、确认文案、心跳判定
//
// 面板是视觉件，DOM 与交互由 tests/e2e/diagnosticsPanel.spec.ts 验（spec:204，
// Out of Scope 第 9 条不引入 jsdom / @testing-library）。这里只测不依赖 DOM 的判定，
// 与端点用例同处一文件：它们同属票 08 的验证面，且票面 inScope 只为本票声明了
// 这一个 unit 文件。
// ---------------------------------------------------------------------------

import {
  DIAGNOSTICS_HEARTBEAT_STALE_MS,
  DIAGNOSTICS_REPORT_EVENT_LIMIT,
  REPORT_COPIED_ONLY,
  REPORT_EXCLUDED,
  REPORT_INCLUDED,
  buildReportText,
  eventHeadline,
  heartbeatStatus,
  recentEventsForReport,
  reportingStatusLine,
  type DiagnosticsEvent,
} from '../../../src/components/diagnostics';

function event(overrides: Partial<DiagnosticsEvent> = {}): DiagnosticsEvent {
  return {
    kind: 'error',
    at: '2026-12-08T10:00:00.000Z',
    recvAt: '2026-12-08T10:00:01.000Z',
    route: '/financial',
    message: 'Cannot read properties of undefined',
    ...overrides,
  };
}

it('报告文本包含 route、buildId 与最近 20 条日志', () => {
  // 服务端读侧已按时间倒序返回，所以数组第 0 项就是最新一条。
  const events = Array.from({ length: 35 }, (_, index) =>
    event({ message: `boom-${String(index).padStart(2, '0')}`, at: `2026-12-08T10:00:${String(index).padStart(2, '0')}.000Z` }),
  );
  const text = buildReportText({
    description: '我点了保存然后没反应',
    route: '/inventory/products',
    buildId: 'abc1234',
    events,
    reportedAt: '2026-12-08T10:05:00.000Z',
  });

  expect(text).toContain('我点了保存然后没反应');
  expect(text).toContain('/inventory/products');
  expect(text).toContain('abc1234');
  // 只带最近 20 条：数组是倒序，所以是 boom-00…boom-19，boom-20 起不该出现。
  expect(text).toContain('boom-00');
  expect(text).toContain('boom-19');
  expect(text).not.toContain('boom-20');
  expect(text.split('\n').filter((line) => line.includes('boom-'))).toHaveLength(
    DIAGNOSTICS_REPORT_EVENT_LIMIT,
  );
});

it('每条日志行都带自己的 build=，而不只是报告头部那一个', () => {
  // 报告头部的 buildId 是「本次构建」，来自 __BUILD_ID__；日志行里的 build=
  // 来自事件本身的 buildId，是「那条错误发生时的构建」。两者不能混：服务端
  // 白名单漏了 buildId，事件行就永远拼不出 build=…（票 22 / R-03 的可见后果）。
  const text = buildReportText({
    description: '构建号对不上',
    route: '/records',
    buildId: 'current-build',
    reportedAt: '2026-12-09T01:00:00.000Z',
    events: [
      event({ message: 'from old build', buildId: 'b-20261208-old' }),
      event({ message: 'from current build', buildId: 'current-build' }),
    ],
  });

  const logLines = text.split('\n').filter((line) => line.startsWith('- '));
  expect(logLines).toHaveLength(2);
  expect(logLines[0]).toContain('build=b-20261208-old');
  expect(logLines[1]).toContain('build=current-build');
});

it('事件没有 buildId 时日志行不拼 build=（不是 build=undefined）', () => {
  const text = buildReportText({
    description: '旧构建',
    route: '/records',
    buildId: 'current-build',
    reportedAt: '2026-12-09T01:00:00.000Z',
    events: [event({ message: 'no build id' })],
  });

  const logLine = text.split('\n').find((line) => line.startsWith('- ')) ?? '';
  expect(logLine).toContain('no build id');
  expect(logLine).not.toContain('build=');
  expect(text).not.toContain('undefined');
});

it('报告文本只取事件白名单字段，不夹带载荷', () => {
  const text = buildReportText({
    description: '页面白了',
    route: '/clients',
    buildId: 'abc1234',
    reportedAt: '2026-12-08T10:05:00.000Z',
    events: [
      event({
        // 服务端读侧已白名单过一遍，这里再塞几个「万一漏出来」的键：
        // 组装函数必须只挑自己认识的字段，不能把对象整体 JSON 化。
        ...({ cookie: 'session=secret', authorization: 'Bearer t', payload: '{"fee":12345}' } as object),
      }),
    ],
  });

  expect(text).not.toContain('session=secret');
  expect(text).not.toContain('Bearer t');
  expect(text).not.toContain('12345');
});

it('确认文案逐条覆盖 spec:18 的禁止清单', () => {
  const included = REPORT_INCLUDED.join('\n');
  const excluded = REPORT_EXCLUDED.join('\n');
  const copiedOnly = REPORT_COPIED_ONLY.join('\n');

  // 会发给服务器：路径、buildId、用户描述。
  expect(included).toContain('路径');
  expect(included).toContain('构建');
  expect(included).toContain('现象描述');
  // 最近 20 条日志只进复制文本，不随上报重发 —— 说清楚，别让用户以为又多传了一份。
  expect(copiedOnly).toContain('最近 20 条');
  expect(copiedOnly).toContain('不会');
  expect(included).not.toContain('最近 20 条');

  // 不会包含：spec:18 的禁止项一个都不能少。
  for (const phrase of [
    '表单里填的值',
    '页面上的文字内容',
    '网址里的 ? 查询参数和 # 片段',
    '金额、客户名、身份证号、卡号、手机号',
    'Cookie 与 Authorization',
    '用户 ID 与用户名',
    'localStorage 与 sessionStorage',
  ]) {
    expect(excluded).toContain(phrase);
  }
});

it('心跳状态按最近一条心跳的接收时间判定', () => {
  const now = Date.parse('2026-12-08T10:10:00.000Z');
  const alive = heartbeatStatus(
    [
      event({ kind: 'heartbeat', recvAt: '2026-12-08T10:09:40.000Z' }),
      event({ kind: 'error', recvAt: '2026-12-08T10:09:50.000Z' }),
    ],
    now,
  );
  expect(alive).toEqual({ state: 'alive', lastAt: '2026-12-08T10:09:40.000Z' });

  const stale = heartbeatStatus(
    [event({ kind: 'heartbeat', recvAt: '2026-12-08T10:00:00.000Z' })],
    now,
  );
  expect(stale.state).toBe('stale');
  expect(DIAGNOSTICS_HEARTBEAT_STALE_MS).toBe(90_000);

  expect(heartbeatStatus([], now)).toEqual({ state: 'unknown', lastAt: null });
});

it('上报开关状态只有两种真实取值，不编造第三态', () => {
  // 自动采集由装配层常开，面板不能关；用户上报永远需要逐次确认。
  expect(reportingStatusLine({ autoCollect: true })).toContain('开启');
  expect(reportingStatusLine({ autoCollect: true })).toContain('逐次确认');
});

it('事件单行摘要只拼白名单字段', () => {
  expect(
    eventHeadline(event({ kind: 'slow-request', durationMs: 4200, message: 'GET /api/state' })),
  ).toBe('slow-request · GET /api/state · 4200ms');
  expect(eventHeadline(event({ kind: 'error', message: 'boom' }))).toBe('error · boom');
});

it('recentEventsForReport 保留服务端给的倒序，只截前 N 条', () => {
  const events = [event({ message: 'a' }), event({ message: 'b' }), event({ message: 'c' })];
  expect(recentEventsForReport(events).map((item) => item.message)).toEqual(['a', 'b', 'c']);
  expect(recentEventsForReport(events, 2).map((item) => item.message)).toEqual(['a', 'b']);
});
