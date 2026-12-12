import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { reloadAndWaitForApp } from './support/app-ready';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18839);
  const state = (await api.request('/api/state')).body;
  state.payload.permissionGroups[0].name = '财务';
  state.payload.permissionGroups[0].permissions = ['inventoryCost'];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5304', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5304')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('管理员无需分组授权即可查看所有进销存页面', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:5304');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  const response = await page.request.get('http://127.0.0.1:5304/api/inventory');
  expect(response.status()).toBe(200);
  const inventory = await response.json();
  expect(inventory.permissions).toContain('inventoryProductView');
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  for (const name of ['商品管理', '供应商', '采购入库', '商品出库', '退货管理', '库存管理', '库存损益', '库存流水', '期初与盘点']) {
    await sidebar.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.inventory-page')).toBeVisible();
    await expect(page.getByText('无权查看此进销存页面', { exact: true })).toHaveCount(0);
  }
});

test('销售与技术可查看客户成本但缺少工资权限时不显示完整利润', async ({ page }) => {
  const state = (await api.request('/api/state')).body;
  state.payload.permissionGroups[0].name = '销售与技术';
  state.payload.permissionGroups[0].permissions = ['dashboard', 'clients', 'clientProfitAnalysis'];
  state.payload.costs = [{ id: 'sales-cost', clientId: 'client', docId: 'fee', amount: 120, createdAt: '2026-10-16', note: '测试客户成本' }];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await page.goto('http://127.0.0.1:5304');
  await page.getByLabel(/用户名|账号/).fill('operator');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const costCard = page.locator('.kpi').filter({ has: page.getByText('客户成本统计', { exact: true }) });
  const profitCard = page.locator('.kpi').filter({ has: page.getByText('利润统计', { exact: true }) });
  await expect(costCard.locator('strong')).toContainText('120.00');
  await expect(profitCard.locator('strong')).toHaveText('统计不完整');
  expect((await page.request.get('http://127.0.0.1:5304/api/payroll')).status()).toBe(403);
  await expect(costCard).toBeVisible();
  await expect(profitCard).toBeVisible();
  await reloadAndWaitForApp(page);
  await expect(costCard.locator('strong')).toContainText('120.00');
  await expect(profitCard.locator('strong')).toHaveText('统计不完整');
  await expect(costCard).toBeVisible();
  await expect(profitCard).toBeVisible();
  await page.screenshot({ path: 'test-results/sales-profit-summary.png' });
  const saved = (await api.request('/api/state')).body;
  saved.payload.permissionGroups[0].permissions = ['inventoryCost'];
  expect((await api.request('/api/state', { payload: saved.payload }, 'PUT', { 'if-match': String(saved.version) })).status).toBe(200);
});
test('客户利润分析在手机端筛选控件不重叠', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:5304');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.getByRole('button', { name: '打开菜单', exact: true }).click();
  const sidebar = page.locator('.app-sidebar');
  const overview = sidebar.getByRole('button', { name: '总览', exact: true });
  if (await overview.getAttribute('aria-expanded') !== 'true') await overview.click();
  await sidebar.getByRole('button', { name: '客户利润分析', exact: true }).evaluate((el: HTMLElement) => el.click());
  const panel = page.locator('.clients-profit-analysis .profit-analysis-panel');
  const toggle = panel.locator('.panel-collapse-head');
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  for (const width of [360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const head = await panel.locator('.panel-head').boundingBox();
    const actions = await panel.locator('.profit-analysis-head-actions').boundingBox();
    const filters = await panel.locator('.profit-filter-bar').boundingBox();
    expect(actions!.y + actions!.height).toBeLessThanOrEqual(filters!.y + 1);
    expect(head!.y + head!.height).toBeLessThanOrEqual(filters!.y + 1);
    await expect(panel.getByLabel('开始日期', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390) await page.screenshot({ path: 'test-results/profit-mobile.png', fullPage: true });
  }
});

test('财务仅有已保存的成本子权限时显示菜单且可打开进销存', async ({ page }) => {
  await page.goto('http://127.0.0.1:5304');
  await page.getByLabel(/用户名|账号/).fill('operator');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const menu = page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true });
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(page.locator('.app-sidebar').getByRole('button', { name: '商品管理', exact: true })).toBeVisible();
  const response = await page.request.get('http://127.0.0.1:5304/api/inventory');
  expect(response.status()).toBe(200);
  const inventory = await response.json();
  expect(inventory.permissions).toContain('inventory');
  expect(inventory.permissions).not.toContain('inventoryReverse');
  expect(inventory.permissions).not.toContain('inventoryDocumentDelete');
  await reloadAndWaitForApp(page);
  await expect(menu).toBeVisible();
});

test('供应商管理支持搜索、分页、页容量和移动端显示', async ({ page }) => {
  test.setTimeout(90000);
  const state = (await api.request('/api/state')).body;
  state.payload.suppliers = Array.from({ length: 23 }, (_, i) => `供应商${String(i + 1).padStart(2, '0')}`);
  state.payload.supplierDetails = Object.fromEntries(state.payload.suppliers.map((name, i) => [name, { contact: `联系人${i + 1}`, phone: `1380000${String(i + 1).padStart(4, '0')}` }]));
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await page.goto('http://127.0.0.1:5304');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.app-sidebar')).toBeVisible();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  const recent = page.locator('.latest-clients-panel');
  const recentToggle = recent.locator('.panel-collapse-head');
  if (await recentToggle.getAttribute('aria-expanded') === 'false') await recentToggle.click();
  await recent.getByRole('button', { name: /测试公司/ }).click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.getByRole('button', { name: '供应商管理', exact: true }).click();
  const modal = page.locator('.supplier-manager-modal');
  const cards = modal.locator('.supplier-manager-row');
  await expect(cards).toHaveCount(10);
  await modal.getByRole('button', { name: '下一页', exact: true }).click();
  await modal.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(cards).toHaveCount(3);
  await modal.getByLabel('搜索供应商').fill('供应商23');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('供应商23');
  await modal.getByLabel('搜索供应商').fill('联系人22');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('供应商22');
  await modal.getByLabel('搜索供应商').fill('13800000021');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('供应商21');
  await modal.getByLabel('搜索供应商').fill('不存在');
  await expect(modal.getByText('没有匹配的供应商')).toBeVisible();
  await modal.getByLabel('搜索供应商').fill('');
  await modal.getByRole('combobox').selectOption('20');
  await expect(cards).toHaveCount(20);
  await modal.getByRole('combobox').selectOption('10');
  await page.screenshot({ path: 'test-results/supplier-manager-search-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(modal.getByLabel('搜索供应商')).toBeVisible();
  expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/supplier-manager-search-mobile.png' });
  await modal.getByRole('button', { name: '下一页', exact: true }).scrollIntoViewIfNeeded();
  await expect(modal.getByRole('button', { name: '下一页', exact: true })).toBeVisible();
});
