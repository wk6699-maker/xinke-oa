import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import {
  applyRequestTimeout,
  createHttpLogger,
  createLogger,
  createRequestBoundary,
} from '../../server/logging.mjs';

/**
 * 票 07：handler 卡死时由本进程给出 503。
 *
 * 这些用例都在真 HTTP 服务上跑（和 serverLogging.spec.ts 同一套路数），因为要验的
 * 正是「客户端实际收到什么」——mock 掉 res 就什么也证明不了。
 *
 * 关于 requestTimeout：它在 Node 里只约束「接收请求头与请求体」的时长，请求体读完
 * 之后就不再计时，**完全不管 handler 跑多久**。实测 `requestTimeout=1000` + handler
 * 慢 3000ms → 客户端 3011ms 后照常收到 200。所以本票改用 `server.timeout` +
 * `'timeout'` 事件，实测 `timeout=1000` + handler 慢 8000ms → 1010ms 后收到 503。
 */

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

async function withTimeoutServer(
  options: {
    handler: (
      req: import('node:http').IncomingMessage,
      res: import('node:http').ServerResponse,
    ) => unknown;
    timeoutMs: number;
  },
  run: (context: {
    request: (path: string, init?: RequestInit) => Promise<Response>;
    lines: () => Record<string, unknown>[];
    server: import('node:http').Server;
  }) => Promise<void>,
) {
  const capture = captureStream();
  const log = createLogger({ level: 'info', stream: capture.stream });
  const httpLogger = createHttpLogger(log);
  const boundary = createRequestBoundary({
    handler: options.handler as never,
    httpLogger,
    log,
  });
  const server = createServer(boundary);
  applyRequestTimeout(server, log, { timeoutMs: options.timeoutMs });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  const baseURL = `http://127.0.0.1:${address.port}`;
  try {
    await run({
      request: (path, init) => fetch(`${baseURL}${path}`, init),
      lines: capture.lines,
      server,
    });
  } finally {
    await new Promise<void>((closed) => server.close(() => closed()));
  }
}

it('handler 卡住超过超时值时，客户端收到 503 而不是一直挂着', async () => {
  await withTimeoutServer(
    {
      // 永不响应：既不自 end，也不抛错，模拟 handler 里卡住的异步等待。
      handler: () => undefined,
      timeoutMs: 300,
    },
    async ({ request }) => {
      const started = Date.now();
      const response = await request('/api/state');
      const elapsed = Date.now() - started;

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({
        error: 'request_timeout',
        reqId: expect.any(String),
      });
      // 超时是主动给的：必须在阈值附近就返回，而不是等到客户端自己断开。
      expect(elapsed).toBeGreaterThanOrEqual(250);
      expect(elapsed).toBeLessThan(2000);
    },
  );
});

it('超时之后进程仍能正常响应下一个请求', async () => {
  let slowHits = 0;
  await withTimeoutServer(
    {
      handler: (req, res) => {
        if (req.url === '/slow') {
          slowHits += 1;
          return undefined; // 卡住
        }
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true }));
        return undefined;
      },
      timeoutMs: 300,
    },
    async ({ request }) => {
      const timedOut = await request('/slow');
      expect(timedOut.status).toBe(503);
      await timedOut.text();

      const next = await request('/api/state');
      expect(next.status).toBe(200);
      await expect(next.json()).resolves.toEqual({ ok: true });
      expect(slowHits).toBe(1);
    },
  );
});

it('超时记录走已有 logger，带 reqId，且与同请求的其他日志行共享该 reqId', async () => {
  await withTimeoutServer(
    { handler: () => undefined, timeoutMs: 300 },
    async ({ request, lines }) => {
      const response = await request('/api/state');
      expect(response.status).toBe(503);
      const body = (await response.json()) as { reqId: string };

      // 等 pino 的异步写入落地（finish 回调与 stdout 写入都不在同一个 tick 里）。
      await new Promise((resolve) => setTimeout(resolve, 50));

      const all = lines();
      const timeoutLine = all.find((line) => line.event === 'request_timeout');
      expect(timeoutLine).toBeDefined();
      expect(timeoutLine?.level).toBe(40); // warn
      expect(timeoutLine?.reqId).toBe(body.reqId);
      expect(timeoutLine?.timeoutMs).toBe(300);
      expect(timeoutLine?.method).toBe('GET');
      expect(timeoutLine?.url).toBe('/api/state');

      // 同一个 reqId 也能在请求开始行里找到：这条超时记录不是孤立的一行。
      const startedLine = all.find((line) => line.event === 'request_started');
      expect(startedLine?.reqId).toBe(body.reqId);
    },
  );
});

it('响应头已经发出后再超时：只断开连接，不改写状态码', async () => {
  await withTimeoutServer(
    {
      handler: (req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.write('partial');
        return undefined; // 写到一半卡住
      },
      timeoutMs: 300,
    },
    async ({ request, lines }) => {
      // 客户端拿不到完整响应：连接被断开。fetch 可能抛错，也可能拿到截断的 body。
      let status: number | undefined;
      let body = '';
      try {
        const response = await request('/stream');
        status = response.status;
        body = await response.text();
      } catch {
        status = undefined;
      }
      expect(status === 200 || status === undefined).toBe(true);
      expect(body).not.toContain('complete');

      await new Promise((resolve) => setTimeout(resolve, 50));
      const timeoutLine = lines().find((line) => line.event === 'request_timeout');
      expect(timeoutLine).toBeDefined();
      // 头已发出，状态码改不了：日志里要能看出这一点。
      expect(timeoutLine?.headersSent).toBe(true);
    },
  );
});

it('超时之后服务端 socket 被释放，不挂着等客户端断开', async () => {
  // 写完 503 不 destroy 的话，服务端这条连接会一直留在打开状态：实测
  // 「无 close/无 destroy」时 400ms 后仍开着 1 个 socket、再等 500ms 还是 1 个；
  // 加了 res.end(cb) → socket.destroy() 之后立刻归零。所以这里直接盯 socket 本身。
  const sockets: import('node:net').Socket[] = [];
  await withTimeoutServer(
    { handler: () => undefined, timeoutMs: 300 },
    async ({ request, server }) => {
      server.on('connection', (socket) => {
        sockets.push(socket);
      });

      const response = await request('/api/state');
      expect(response.status).toBe(503);
      await response.text();
      // 让 end 的回调跑完。
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(sockets.length).toBeGreaterThan(0);
      expect(sockets.every((socket) => socket.destroyed)).toBe(true);
    },
  );
});

it('applyRequestTimeout 把超时值设到 server.timeout 上', async () => {
  await withTimeoutServer(
    { handler: () => undefined, timeoutMs: 1234 },
    async ({ server }) => {
      expect(server.timeout).toBe(1234);
    },
  );
});

it('超时之后 handler 才 reject：不与 500 路径打架，客户端只收到 503', async () => {
  // 超时是 300ms，rejection 在 900ms 才落地。若两条路径打架，客户端会看到
  // 状态码被改写、响应体被追加，或者进程直接崩掉。
  await withTimeoutServer(
    {
      handler: () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error('late rejection')), 900);
        }),
      timeoutMs: 300,
    },
    async ({ request, lines }) => {
      const started = Date.now();
      const response = await request('/api/state');
      const elapsed = Date.now() - started;
      expect(response.status).toBe(503);
      const body = await response.text();
      expect(JSON.parse(body)).toEqual({
        error: 'request_timeout',
        reqId: expect.any(String),
      });
      expect(elapsed).toBeLessThan(900);

      // 等迟到的那次 rejection 真正落地，确认进程还在、还能继续服务。
      await new Promise((resolve) => setTimeout(resolve, 800));
      const next = await request('/api/state');
      expect(next.status).toBe(503); // 这个 handler 永远卡住，所以仍是 503
      await next.text();

      const timeoutLines = lines().filter((line) => line.event === 'request_timeout');
      expect(timeoutLines).toHaveLength(2);
      // 迟到的 rejection 仍会被边界记录下来（走 failRequest），
      // 但那是日志，不是第二个响应。
      const handlerErrors = lines().filter((line) => line.event === 'request_handler_error');
      expect(handlerErrors).toHaveLength(1);
      expect(handlerErrors[0].reqId).toBe(timeoutLines[0].reqId);
    },
  );
});
