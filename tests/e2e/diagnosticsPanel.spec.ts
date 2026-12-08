import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 08「诊断面板与用户上报」的视觉与端到端验收。
 *
 * 为什么这里用 Playwright 而不是 jsdom 单测：spec 的 Testing Decisions 明确
 * 「面板的视觉走 Playwright E2E」，Out of Scope 第 9 条也写明不引入
 * jsdom / @testing-library。纯逻辑（报告文本、确认文案、心跳判定）在
 * tests/unit/diagnosticsPanel.spec.ts 里测，这里只验「真实浏览器里点得到、
 * 看得见、点了才发」。
 *
 * 数据不塞假文件：事件一律通过真实的 `POST /api/telemetry` 上报，这样断言的是
 * 「上报 → 落盘 → 查询端点 → 面板渲染」整条链路，而不是一条绕过校验的捷径。
 */

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
const WEB = 'http://127.0.0.1:5241';

test.beforeAll(async () => {
  api = await inventoryFixture(5240);
  vite = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5241', '--strictPort'],
    { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } },
  );
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(WEB)).ok) return;
    } catch {
      /* 启动中 */
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

/** 用真实端点落一条事件，返回服务端记录的 message，供断言对上。 */
async function seedEvent(message: string, kind = 'error') {
  const response = await api.request('/api/telemetry', {
    events: [{ kind, at: new Date().toISOString(), route: '/clients', message, source: 'e2e' }],
  });
  expect(response.status).toBe(204);
  return message;
}

async function loginAs(page: import('@playwright/test').Page, account: string) {
  await page.goto(WEB);
  await page.getByLabel(/用户名|账号/).fill(account);
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
}

/** 走用户真会走的入口：账户菜单 → 诊断面板。 */
async function openPanelFromAccountMenu(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: '账户菜单' }).click();
  await page.getByRole('button', { name: '诊断面板' }).click();
  await expect(page.locator('.diag-modal')).toBeVisible();
}

test('管理员从账户菜单打开面板，看到刚上报的事件、构建标识与心跳状态', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const message = `面板验收-${Date.now()}`;
  await seedEvent(message);
  await loginAs(page, 'admin');
  await openPanelFromAccountMenu(page);

  // 事件列表读的是查询端点，端点读的是刚才落盘的那一行。
  const row = page.locator('.diag-event').filter({ hasText: message });
  await expect(row).toBeVisible();
  await expect(row.locator('.diag-event-kind')).toHaveText('error');

  // 票面验收：面板要展示 buildId、心跳状态、上报开关。
  const buildItem = page.locator('.diag-status-item').filter({ hasText: '构建标识' });
  await expect(buildItem.locator('strong')).not.toBeEmpty();
  await expect(page.locator('.diag-heartbeat')).toBeVisible();
  await expect(page.locator('.diag-status-item').filter({ hasText: '上报开关' })).toContainText('逐次确认');

  // 票面验收：不做图表/趋势/聚合（spec:228）。
  await expect(page.locator('.diag-modal canvas, .diag-modal svg.recharts-surface')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /趋势|统计|图表/ })).toHaveCount(0);

  await page.screenshot({ path: testInfo.outputPath('diagnostics-desktop.png'), fullPage: true });
});

test('快捷键也能打开与关闭面板', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, 'admin');
  await page.keyboard.press('Control+Shift+D');
  await expect(page.locator('.diag-modal')).toBeVisible();
  await page.keyboard.press('Control+Shift+D');
  await expect(page.locator('.diag-modal')).toHaveCount(0);
});

test('非管理员既看不到入口，也调不通查询端点', async ({ page }) => {
  test.setTimeout(120_000);
  await loginAs(page, 'operator');
  // 入口：账户菜单里根本没有这一项。
  await page.getByRole('button', { name: '账户菜单' }).click();
  await expect(page.locator('.account-menu-popover')).toBeVisible();
  await expect(page.getByRole('button', { name: '诊断面板' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // 快捷键也不该生效：非管理员连监听都不挂。
  await page.keyboard.press('Control+Shift+D');
  await expect(page.locator('.diag-modal')).toHaveCount(0);

  // 端点：403，不是 401 —— 他登录了，只是没这个权限（spec:10）。
  const response = await page.request.get(`${WEB}/api/telemetry/recent?limit=5`);
  expect(response.status()).toBe(403);
});

test('报告一个问题：确认前不发任何东西，确认后才落一条 user-report', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await loginAs(page, 'admin');
  await openPanelFromAccountMenu(page);

  const description = `我点了保存然后没反应-${Date.now()}`;
  await page.getByRole('button', { name: '报告一个问题' }).click();
  await page.getByLabel('问题描述').fill(description);

  // 确认文案必须写明会包含什么、不会包含什么（spec:18 禁止清单）。
  const consent = page.locator('.diag-consent');
  await expect(consent).toContainText('会把这些发出去');
  await expect(consent).toContainText('不会包含');
  for (const phrase of ['表单里填的值', '网址里的 ? 查询参数和 # 片段', 'localStorage 与 sessionStorage']) {
    await expect(consent).toContainText(phrase);
  }

  // 可复制文本：含 route、buildId、最近 20 条日志。
  const report = page.getByLabel('可复制的报告文字');
  await expect(report).toHaveValue(new RegExp(`现象描述：\\s*${description}`));
  await expect(report).toHaveValue(/页面路径：\//);
  await expect(report).toHaveValue(/构建标识：/);
  await expect(report).toHaveValue(/最近 20 条系统日志/);

  // 关键：此刻还没点「确认上报」，服务端不该有这一条 user-report。
  // 按唯一描述过滤而不是按 kind 过滤：落盘目录 var/telemetry 是持久的，
  // 上一次跑这个测试留下的 user-report 还在文件里，按 kind 断言会在重跑时假红。
  const before = await api.request('/api/telemetry/recent?limit=200');
  expect(before.status).toBe(200);
  const mine = (body: { events: { kind: string; message?: string; route?: string }[] }) =>
    body.events.filter(event => event.kind === 'user-report' && event.message === description);
  expect(mine(before.body)).toHaveLength(0);

  await page.screenshot({ path: testInfo.outputPath('diagnostics-report.png'), fullPage: true });

  await page.getByRole('button', { name: '确认上报' }).click();
  await expect(page.locator('.diag-note-ok')).toContainText('已上报');

  const after = await api.request('/api/telemetry/recent?limit=200');
  const reports = mine(after.body);
  expect(reports).toHaveLength(1);
  expect(reports[0].message).toBe(description);
  expect(reports[0].route).toBe('/');
});

test('移动端 390px 视口下面板可打开且不遮挡主操作', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, 'admin');
  await openPanelFromAccountMenu(page);

  // 面板不能横向溢出视口 —— 390px 是票 11 要在 232 上验的宽度。
  const box = await page.locator('.diag-modal').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);

  // 面板可滚动到底：报告按钮要够得到。
  await page.getByRole('button', { name: '报告一个问题' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: '报告一个问题' })).toBeInViewport();

  await page.screenshot({ path: testInfo.outputPath('diagnostics-mobile.png'), fullPage: true });

  // 关掉之后主操作（顶栏与菜单按钮）仍然在，没有被面板残留挡住。
  // exact 是必须的：移动端侧栏遮罩也叫「关闭菜单」，非精确匹配会命中两个。
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.diag-modal')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '打开菜单', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: '打开菜单', exact: true }).click();
  await expect(page.locator('.app-sidebar')).toBeVisible();
});
