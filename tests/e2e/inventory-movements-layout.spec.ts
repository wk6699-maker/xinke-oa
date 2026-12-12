import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test('profit loss filters, totals and mobile width', async ({ page }) => {
  await page.goto('http://127.0.0.1:5210');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '库存损益', exact: true }).click();
  const inventoryLabels = await page.locator('.app-sidebar button').allTextContents();
  expect(inventoryLabels.findIndex(label => label.trim() === '库存流水')).toBe(inventoryLabels.findIndex(label => label.trim() === '库存损益') + 1);
  await expect(page.locator('.supplier-accounting-header').getByRole('heading', { name: '库存损益', exact: true })).toBeVisible();
  await expect(page.getByRole('toolbar', { name: '库存损益筛选' })).toBeVisible();
  await expect(page.getByLabel('库存损益汇总')).toContainText('净损益');
  await expect(page.getByLabel('状态筛选')).toHaveCount(0);
  await page.getByLabel('库存损益业务筛选').selectOption('scrap');
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.getByLabel('库存损益业务筛选')).toHaveValue('');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(page.getByLabel('库存损益开始日期')).toBeVisible();
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await page.screenshot({ path: 'test-results/inventory-profit-loss-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.locator('.mobile-nav-open .mobile-menu');
  if (await menu.count()) await menu.click();
  await expect.poll(async () => {
    const box = await page.locator('.app-sidebar').boundingBox();
    return box ? box.x + box.width : 0;
  }).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/inventory-profit-loss-mobile.png', fullPage: true });
});
test.beforeAll(async () => {
  api = await inventoryFixture(18870);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5210', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5210')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('movement filters, export and mobile scrolling', async ({ page }) => {
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: '流水测试商品', specification: 'MODEL-X', unit: '台', serialized: true });
  const opening = await command('document.save', { kind: 'opening', date: '2026-11-15', lines: [{ productId: product.id, quantity: '2', unitPrice: '100', serials: [{ serial: 'SCAN-001', mac: '' }, { serial: 'SCAN-002', mac: '' }] }] });
  await command('document.confirm', { id: opening.id, version: opening.version });
  await page.goto('http://127.0.0.1:5210');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '库存流水', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: '库存流水筛选' })).toBeVisible();
  const header = page.locator('.supplier-accounting-header');
  const titleBox = await header.getByRole('heading', { name: '库存流水', exact: true }).boundingBox();
  const filterBox = await header.getByRole('button', { name: '筛选', exact: true }).boundingBox();
  expect(titleBox && filterBox && filterBox.x > titleBox.x + titleBox.width && Math.abs((filterBox.y + filterBox.height / 2) - (titleBox.y + titleBox.height / 2)) < 5).toBeTruthy();
  await expect(page.getByRole('columnheader', { name: '变动后库存' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '库存成本变动' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '+2', exact: true })).toBeVisible();
  await page.getByLabel('搜索进销存').fill('model-x');
  await expect(page.getByRole('cell', { name: '流水测试商品', exact: true })).toBeVisible();
  await page.getByLabel('搜索进销存').fill('scan-002');
  await expect(page.getByRole('cell', { name: '流水测试商品', exact: true })).toBeVisible();
  await page.getByLabel('库存流水业务类型筛选').selectOption('dispatch');
  await expect(page.getByText('暂无记录', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.getByLabel('搜索进销存')).toHaveValue('');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(page.getByLabel('库存流水开始日期')).toBeVisible();
  await page.getByRole('button', { name: '确定', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  expect((await download).suggestedFilename()).toContain('inventory-movements');
  await page.getByRole('button', { name: '来源单据', exact: true }).click();
  await expect(page.getByRole('heading', { name: '单据详情', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: '撤销单据', exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText('SCAN-001');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('.inventory-movements-table').evaluate(element => { element.scrollLeft = 0; });
  await page.screenshot({ path: 'test-results/inventory-movements-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.locator('.mobile-nav-open .mobile-menu');
  if (await menu.count()) await menu.click();
  const table = page.locator('.inventory-movements-table');
  expect(await table.evaluate(element => { element.scrollLeft = 200; return element.scrollLeft; })).toBeGreaterThan(0);
  await table.evaluate(element => { element.scrollLeft = 0; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/inventory-movements-mobile.png', fullPage: true });
});

test('management toolbar, summary and blank count inputs', async ({ page }) => {
  await page.goto('http://127.0.0.1:5210');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '期初与盘点', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: '期初与盘点筛选' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '摘要', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '明细项数', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '版本', exact: true })).toHaveCount(0);
  await page.getByLabel('期初与盘点业务筛选').selectOption('repair');
  await expect(page.getByRole('button', { name: '清除筛选', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.getByLabel('期初与盘点业务筛选')).toHaveValue('');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(page.getByLabel('期初盘点开始日期')).toBeVisible();
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await page.screenshot({ path: 'test-results/inventory-manage-desktop.png', fullPage: true });
  await page.getByRole('button', { name: '盘点', exact: true }).click();
  await expect(page.getByLabel('可售实数')).toHaveValue('');
  await expect(page.getByLabel('待处理实数')).toHaveValue('');
  await page.getByLabel('可售实数').fill('0');
  await expect(page.getByLabel('可售实数')).toHaveValue('0');
  await page.getByRole('button', { name: '增加明细', exact: true }).click();
  await expect(page.getByLabel('可售实数').nth(1)).toHaveValue('');
});
