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
