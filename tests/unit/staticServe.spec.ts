import { request as httpRequest, createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { serveStatic } from '../../server/static.mjs';

/**
 * 票 09 服务端部分：静态文件的四类判定。
 *
 * 这些用例跑在真 HTTP 服务上，断言「客户端实际收到什么状态码与什么响应体」。
 * 用假 res 只能证明我们调了 writeHead(404)，证明不了浏览器拿到的是 404。
 *
 * 关键的一条：**SPA 前端路由的 fallback 不能砍**。`/dashboard` 这类没有对应文件的
 * 路径必须继续返回 200 + index.html，否则刷新页面就白屏。所以要挡的只是
 * `.map` 与 `assets/` 下的缺失文件，不是「所有找不到的文件」。
 *
 * distDir 用临时目录，并作为可选参数注入 serveStatic —— 生产调用点
 * （server/router.mjs:187）仍然只传 (req, res)，签名向后兼容。
 */

let distDir: string;
let baseURL: string;
let server: import('node:http').Server;

beforeAll(async () => {
  distDir = mkdtempSync(join(tmpdir(), 'xinke-static-'));
  writeFileSync(
    join(distDir, 'index.html'),
    '<!doctype html><title>app shell</title>',
  );
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'assets', 'index-abc.js'), 'console.log(1);');
  // 构建一旦产出 sourcemap，它就在 dist 里；这个文件必须在公网上拿不到。
  writeFileSync(join(distDir, 'assets', 'index-abc.js.map'), '{"version":3}');
  writeFileSync(join(distDir, 'favicon.ico'), 'ico');

  server = createServer((req, res) => serveStatic(req, res, { distDir }));
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing port');
  baseURL = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
  rmSync(distDir, { recursive: true, force: true });
});

/** 用原始 path 发请求：fetch 会把 `/../x` 规范化掉，测不出穿越防护。 */
function rawGet(path: string, method = 'GET') {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port: new URL(baseURL).port, path, method }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body, headers: res.headers }),
        );
      });
      req.on('error', reject);
      req.end();
    },
  );
}

const isHtmlShell = (body: string) => body.includes('<title>app shell</title>');

it('存在的 .map 文件不外发：404，且响应体不是 index.html', async () => {
  const res = await rawGet('/assets/index-abc.js.map');
  expect(res.status).toBe(404);
  expect(isHtmlShell(res.body)).toBe(false);
});

it('不存在的 .map 也返回 404，而不是 200 + index.html', async () => {
  const res = await rawGet('/assets/nope-xyz.js.map');
  expect(res.status).toBe(404);
  expect(isHtmlShell(res.body)).toBe(false);
});

it('.map 判定不分大小写：.MAP 同样 404', async () => {
  const res = await rawGet('/assets/index-abc.js.MAP');
  expect(res.status).toBe(404);
  expect(isHtmlShell(res.body)).toBe(false);
});

it('assets/ 下不存在的文件返回 404，不再 200 + index.html', async () => {
  const res = await rawGet('/assets/index-gone.js');
  expect(res.status).toBe(404);
  expect(isHtmlShell(res.body)).toBe(false);
});

it('普通前端路由仍然 fallback 到 index.html 返回 200（SPA 刷新靠它）', async () => {
  const res = await rawGet('/dashboard');
  expect(res.status).toBe(200);
  expect(isHtmlShell(res.body)).toBe(true);
});

it('根路径与已存在的静态文件照常返回 200', async () => {
  const root = await rawGet('/');
  expect(root.status).toBe(200);
  expect(isHtmlShell(root.body)).toBe(true);

  const asset = await rawGet('/assets/index-abc.js');
  expect(asset.status).toBe(200);
  expect(asset.body).toBe('console.log(1);');
  expect(asset.headers['content-type']).toBe('text/javascript; charset=utf-8');

  const icon = await rawGet('/favicon.ico');
  expect(icon.status).toBe(200);
});

it('URL 编码的路径穿越落到 dist 外：404，且不泄漏 dist 之外的文件', async () => {
  // 为什么必须是「编码的斜杠」而不是 `/%2e%2e/x`：URL 解析会把 `%2e%2e` 当成 `..`
  // 规范化掉（实测 `/%2e%2e/package.json` → pathname `/package.json`，落在 dist 内），
  // 只有 `%2f` 这种「编码的斜杠」能活过 URL 解析、又在 decodeURIComponent 里变回
  // 真正的分隔符，从而让 `..` 成为一个真实的路径段。这才是 isInsideDist 必须挡的路径。
  for (const path of [
    '/%2e%2e%2fpackage.json',
    '/..%2fpackage.json',
    '/assets/%2e%2e%2f%2e%2e%2fpackage.json',
  ]) {
    const res = await rawGet(path);
    expect(res.status, `path=${path}`).toBe(404);
    expect(res.body, `path=${path}`).not.toContain('"dependencies"');
    expect(isHtmlShell(res.body), `path=${path}`).toBe(false);
  }
});

it('明文 .. 被 URL 规范化到 dist 内：走 fallback，绝不吐 dist 外的文件', async () => {
  // `/../package.json` 在 requestPath() 里就被 URL 解析成 `/package.json`，落在 dist 内。
  // 它不是穿越，而是「dist 内不存在的非 assets 路径」→ 走 fallback。关键是内容：
  // 必须拿到 index.html，不能是 package.json。
  for (const path of ['/../package.json', '/%2e%2e/package.json']) {
    const res = await rawGet(path);
    expect(res.body, `path=${path}`).not.toContain('"dependencies"');
    expect(res.status, `path=${path}`).toBe(200);
    expect(isHtmlShell(res.body), `path=${path}`).toBe(true);
  }
});

it('非 GET/HEAD 返回 405，非法 URL 编码返回 400', async () => {
  const post = await rawGet('/dashboard', 'POST');
  expect(post.status).toBe(405);

  const bad = await rawGet('/%E0%A4%A');
  expect(bad.status).toBe(400);
});

it('文件内容被改写后下一次请求拿到新内容（缓存按 mtime/size 失效）', async () => {
  const file = join(distDir, 'assets', 'index-abc.js');
  const first = await rawGet('/assets/index-abc.js');
  expect(first.body).toBe('console.log(1);');
  writeFileSync(file, 'console.log(2, "changed");');
  const second = await rawGet('/assets/index-abc.js');
  expect(second.status).toBe(200);
  expect(second.body).toBe('console.log(2, "changed");');
  writeFileSync(file, 'console.log(1);');
});

it('重复请求同一静态文件得到相同字节与缓存头', async () => {
  const a = await rawGet('/assets/index-abc.js');
  const b = await rawGet('/assets/index-abc.js');
  expect(a.body).toBe(b.body);
  expect(a.headers['cache-control']).toBe(b.headers['cache-control']);
  expect(String(a.headers['cache-control'])).toContain('immutable');
  const html = await rawGet('/dashboard');
  expect(html.headers['cache-control']).toBe('no-cache');
});

// 票 61 跟进（2026-12-29）：未匹配的 /api 路径曾经落进 SPA fallback 返回 200 + index.html，
// 让「接口已下线」表现为前后端都拿不到 404。第 5 条判定把 /api 前缀排除在 fallback 之外。
it('未知 /api 路径返回 404 JSON，不再伪装成 index.html；已下线接口同样 404', async () => {
  for (const path of ['/api/funds/history', '/api/nope/xyz', '/api', '/api/']) {
    const res = await rawGet(path);
    expect(res.status, `path=${path}`).toBe(404);
    expect(isHtmlShell(res.body), `path=${path}`).toBe(false);
    expect(res.headers['content-type'] ?? '').toContain('application/json');
  }
});

it('/api 前缀的 404 规则不误伤 SPA 路由与静态资源', async () => {
  const shell = await rawGet('/dashboard');
  expect(shell.status).toBe(200);
  expect(isHtmlShell(shell.body)).toBe(true);
  const asset = await rawGet('/assets/index-abc.js');
  expect(asset.status).toBe(200);
});
