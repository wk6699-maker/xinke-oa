import { createServer } from 'node:http';
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readJsonBody } from '../../server/http.mjs';

/**
 * 票 57：readJsonBody 改为按块累积（chunks + 累加字节数），不再每块 `raw += chunk`
 * 并重算整串字节数。这里用真 HTTP 服务验证行为没变：正常解析、空体为 {}、
 * 非法 JSON 抛 INVALID_JSON、超过上限抛 PAYLOAD_TOO_LARGE（含 chunked 无 content-length）。
 */

let baseURL: string;
let server: import('node:http').Server;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const body = await readJsonBody(req, 1024);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, body }));
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: (error as Error).message }));
    }
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  baseURL = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
});

function post(path: string, body: string, chunked = false) {
  const { hostname, port } = new URL(baseURL);
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(
      {
        host: hostname,
        port,
        path,
        method: 'POST',
        headers: chunked ? { 'transfer-encoding': 'chunked' } : { 'content-length': Buffer.byteLength(body) },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on('error', reject);
    if (chunked) {
      for (let i = 0; i < body.length; i += 40) req.write(body.slice(i, i + 40));
      req.end();
    } else req.end(body);
  });
}

it('分块到达的正常 JSON 拼回完整对象', async () => {
  const payload = JSON.stringify({ hello: '世界', list: Array.from({ length: 20 }, (_, i) => i) });
  const res = await post('/x', payload, true);
  expect(res.status).toBe(200);
  expect(JSON.parse(res.body)).toEqual({ ok: true, body: JSON.parse(payload) });
});

it('空请求体解析为 {}', async () => {
  const res = await post('/x', '');
  expect(res.status).toBe(200);
  expect(JSON.parse(res.body)).toEqual({ ok: true, body: {} });
});

it('非法 JSON 抛 INVALID_JSON', async () => {
  const res = await post('/x', '{bad');
  expect(res.status).toBe(400);
  expect(JSON.parse(res.body)).toEqual({ ok: false, error: 'INVALID_JSON' });
});

it('chunked 且无 content-length 的超大请求也抛 PAYLOAD_TOO_LARGE', async () => {
  const big = JSON.stringify({ text: 'z'.repeat(4000) });
  const res = await post('/x', big, true);
  expect(res.status).toBe(400);
  expect(JSON.parse(res.body)).toEqual({ ok: false, error: 'PAYLOAD_TOO_LARGE' });
});
