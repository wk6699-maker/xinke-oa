/**
 * UI 基线截图编排（ego-browser 版）。
 *
 * 原来的 Playwright 版本自己起 fixture、自己起 Vite、自己截图，三件事耦合在一个进程里。
 * 这里拆开：本文件只负责「起服务 + 清理」，浏览器操作交给 scripts/ego/ui-screenshots.ego.mjs。
 *
 * 运行：npm run ui:screenshots
 */
import { spawn } from 'node:child_process';
import { inventoryFixture } from '../tests/inventory-fixture.mjs';

const API_PORT = 8788;
const VITE_PORT = 5173;
const baseURL = `http://127.0.0.1:${VITE_PORT}`;

const fixture = await inventoryFixture(API_PORT);
let vite;
let viteStopped;

/** 等待 URL 可访问。 */
async function waitReady(url, attempts = 120) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      if ((await fetch(url)).ok) return true;
    } catch { /* 启动中 */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

try {
  vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--port', String(VITE_PORT), '--strictPort'],
    { stdio: 'inherit', env: { ...process.env, VITE_API_TARGET: fixture.baseURL } },
  );
  viteStopped = new Promise((resolve) => {
    vite.once('error', resolve);
    vite.once('exit', resolve);
  });

  if (!(await waitReady(baseURL))) throw new Error(`前端未能在超时内启动：${baseURL}`);

  const runner = spawn(
    process.execPath,
    ['scripts/ego/run.mjs', 'scripts/ego/ui-screenshots.ego.mjs'],
    {
      stdio: 'inherit',
      env: { ...process.env, BASE_URL: baseURL, TEST_COOKIE: fixture.cookie ?? '' },
    },
  );

  process.exitCode = await new Promise((resolve, reject) => {
    runner.once('error', reject);
    runner.once('exit', (code) => resolve(code ?? 1));
  });
} finally {
  try {
    if (vite) {
      vite.kill();
      await viteStopped;
    }
  } finally {
    await fixture.close();
  }
}
