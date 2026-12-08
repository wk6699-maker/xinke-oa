// #05：真实客户端 IP 提取与测试邮件限流。修复前 handleEmailTest 用
// req.socket.remoteAddress 当限流 key，反代之后取到的永远是回环地址，
// 全站共享同一个计数桶：A 打满 5 次，B 也被一并 429。
// 本用例在反代场景下（测试自己塞 X-Real-IP）断言 A 打满之后 B 仍可发送，
// 修复前这条断言会红。
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { clientAddress } from '../../server/http.mjs';
import {
  ATTEMPT_CACHE_LIMIT,
  ATTEMPT_LIMIT,
  ATTEMPT_WINDOW_MS,
  takeTestAttempt,
} from '../../server/handlers/email.mjs';
import { createRouter } from '../../server/router.mjs';
import { sessions } from '../../server/session.mjs';

const SESSION_TOKEN = 'unit-test-session';

// 只造 handleEmailTest 需要的四个依赖。sendReminderEmail 换成内存实现：
// 本用例验证的是限流计数，不是 SMTP 投递，不该为它准备真实邮件通道。
function createState() {
  const seed = () => ({
    users: [
      { id: 'admin', username: 'admin', role: '管理员', status: '正常', password: 'admin123' },
    ],
    permissionGroups: [],
    emailSchedule: { recipients: [] },
  });
  let version = 1;
  let payload = seed();
  return {
    readState: async () => ({ version, payload: structuredClone(payload) }),
    writeState: async (expected: number, next: typeof payload) => {
      if (expected !== version) return null;
      version += 1;
      payload = structuredClone(next);
      return { version, payload: structuredClone(payload) };
    },
  };
}

let server: Server;
let base: string;
let state: ReturnType<typeof createState>;
let emailTestAttempts: Map<string, number[]>;
let deliveries: string[][];

beforeAll(async () => {
  state = createState();
  emailTestAttempts = new Map();
  const route = createRouter({
    readState: state.readState,
    writeState: state.writeState,
    normalizeRecipients: (value: unknown) => {
      if (!Array.isArray(value) || value.length === 0) {
        throw new Error('INVALID_RECIPIENTS');
      }
      return value.map((item) => String(item));
    },
    sendReminderEmail: async (_payload: unknown, recipients: string[]) => {
      deliveries.push(recipients);
      return { delivered: recipients.length };
    },
    emailTestAttempts,
  });
  server = createServer((req, res) => route(req, res));
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
});

beforeEach(() => {
  sessions.clear();
  emailTestAttempts.clear();
  deliveries = [];
  // 直接写入会话表，不走登录接口：本用例与认证路径无关，票 06 之后登录
  // 会有自己的限流，这里不该被它牵连。
  sessions.set(SESSION_TOKEN, { userId: 'admin', lastActivity: Date.now() });
});

// realIp 有值就模拟反代写入 X-Real-IP；不传则保持「直连」，
// 让服务端只能看到套接字远端地址。
async function testSend(realIp?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: `xinke_session=${SESSION_TOKEN}`,
  };
  if (realIp) headers['x-real-ip'] = realIp;
  const response = await fetch(`${base}/api/email/test`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ recipients: ['ops@example.com'] }),
  });
  return { status: response.status, body: await response.json() };
}

it('counts the test-email limit per real client address behind the proxy', async () => {
  for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
    expect((await testSend('203.0.113.7')).status).toBe(200);
  }
  expect((await testSend('203.0.113.7')).status).toBe(429);

  // 反向验证锚点：另一个地址必须仍然放行。若服务端退回套接字地址，
  // 两个地址会落进同一个桶，这里就是 429。
  expect((await testSend('198.51.100.9')).status).toBe(200);
  expect(deliveries).toHaveLength(ATTEMPT_LIMIT + 1);
});

it('reads the client address from the single-value header first', () => {
  expect(
    clientAddress({
      headers: { 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1, 10.0.0.1' },
      socket: { remoteAddress: '127.0.0.1' },
    }),
  ).toBe('203.0.113.7');
});

it('falls back to the right-most forwarded chain entry, never the left-most', () => {
  // 最左项来自客户端，可任意伪造；只有最右项是最近一跳代理写入的。
  expect(
    clientAddress({
      headers: { 'x-forwarded-for': '1.1.1.1, 10.0.0.1, 10.0.0.2' },
      socket: { remoteAddress: '127.0.0.1' },
    }),
  ).toBe('10.0.0.2');
});

it('falls back to the socket address when no forwarding header is present', () => {
  expect(clientAddress({ headers: {}, socket: { remoteAddress: '127.0.0.1' } })).toBe(
    '127.0.0.1',
  );
  expect(clientAddress({ headers: {} })).toBe('unknown');
});

it('takes the last value when the same header arrives twice', () => {
  // Node 会把重复的同名请求头合并成逗号分隔的字符串，单值头也要按逗号取末项。
  expect(
    clientAddress({ headers: { 'x-real-ip': '6.6.6.6, 7.7.7.7' }, socket: {} }),
  ).toBe('7.7.7.7');
});

it('lets an address send again after the window expires', () => {
  const now = Date.now();
  const attempts = new Map<string, number[]>();
  for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
    expect(takeTestAttempt(attempts, 'a', now)).toBe(true);
  }
  expect(takeTestAttempt(attempts, 'a', now)).toBe(false);
  expect(takeTestAttempt(attempts, 'a', now + ATTEMPT_WINDOW_MS)).toBe(true);
});

it('keeps the cache bounded and evicts expired buckets before active ones', () => {
  const now = Date.now();
  const expired = now - ATTEMPT_WINDOW_MS - 1000;
  const attempts = new Map<string, number[]>();
  for (let index = 0; index < ATTEMPT_CACHE_LIMIT; index += 1) {
    attempts.set(`stale-${index}`, [expired]);
  }

  for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
    expect(takeTestAttempt(attempts, 'active', now)).toBe(true);
  }

  expect(attempts.size).toBeLessThanOrEqual(ATTEMPT_CACHE_LIMIT);
  // 活跃地址不能被过期清理顺手带走，否则限流会被绕过。
  expect(attempts.has('active')).toBe(true);
  expect(takeTestAttempt(attempts, 'active', now)).toBe(false);
});

it('does not reset a saturated address while other addresses keep sending', () => {
  const now = Date.now();
  const attempts = new Map<string, number[]>();
  for (let attempt = 0; attempt < ATTEMPT_LIMIT; attempt += 1) {
    takeTestAttempt(attempts, 'a', now);
  }
  for (let index = 0; index < 200; index += 1) {
    takeTestAttempt(attempts, `10.0.0.${index}`, now);
  }
  expect(takeTestAttempt(attempts, 'a', now)).toBe(false);
});
