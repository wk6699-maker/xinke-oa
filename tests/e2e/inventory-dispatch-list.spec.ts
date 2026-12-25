import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(18867);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5207', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5207')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('dispatch list filters, permissions, pagination and mobile scrolling', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/inventory', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.products = [{ id: 'p', name: 'Camera', specification: 'MODEL-X', enabled: true }];
    data.devices = [{ id: 'device', productId: 'p', serial: 'SN-UNIQUE', mac: '', state: 'delivered' }];
    data.documents = Array.from({ length: 23 }, (_, i) => ({
      id: `DISPATCH-${String(i).padStart(3, '0')}`, kind: 'dispatch', date: i === 0 ? '2026-11-01' : '2026-11-14',
      clientId: 'client', mode: i === 0 ? 'linked' : 'sale', status: i === 0 ? 'draft' : 'confirmed', version: 1,
      lines: [{ productId: 'p', quantity: 2, unitPrice: 80, deviceIds: i === 22 ? ['device'] : [], serials: [], cost: 2000 }],
    }));
    await route.fulfill({ response, json: data });
  });
  await page.goto('http://127.0.0.1:5207');
  await page.getByLabel(/用户名|账号/).fill('operator');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '商品出库', exact: true }).click();
  const table = page.locator('.inventory-dispatch-table');
  const tools = page.getByRole('toolbar', { name: '商品出库筛选' });
  await expect(table.locator('tbody tr')).toHaveCount(20);
  // 票 33：商品出库列顺序改为 客户、日期、单号、业务类型，其余列不变（operator 无成本权限，不显示成本列）。
  await expect(table.getByRole('columnheader')).toHaveText(['客户', '日期', '单号', '业务类型', '商品数量', '销售金额', '客户发票状态', '状态', '操作员', '操作']);
  // 列表按日期倒序：首行是 2026-11-14 的独立商品销售 DISPATCH-022。
  await expect(table.locator('tbody tr').first().locator('td').nth(0)).toHaveText('测试公司');
  await expect(table.locator('tbody tr').first().locator('td').nth(1)).toHaveText('2026-11-14');
  await expect(table.locator('tbody tr').first().locator('td').nth(2)).toHaveText('DISPATCH-022');
  await expect(table.locator('tbody tr').first().locator('td').nth(3)).toHaveText('独立商品销售');
  await expect(table.getByRole('columnheader', { name: '版本', exact: true })).toHaveCount(0);
  await expect(table.getByRole('columnheader', { name: '成本', exact: true })).toHaveCount(0);
  await expect(table.getByRole('cell', { name: '160.00', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await tools.getByLabel('搜索进销存').fill('SN-UNIQUE');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('DISPATCH-022');
  await tools.getByRole('button', { name: '清除筛选' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(20);
  await expect(tools.getByRole('button', { name: '清除筛选' })).toHaveCount(0);
  await tools.getByLabel('搜索进销存').fill('MODEL-X');
  await expect(table.locator('tbody tr')).toHaveCount(20);
  await tools.getByLabel('状态筛选').selectOption('draft');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('关联费用出库');
  await tools.getByRole('button', { name: '清除筛选' }).click();
  await tools.getByRole('button', { name: '筛选', exact: true }).click();
  await tools.getByLabel('出库结束日期').fill('2026-11-02');
  await tools.getByRole('button', { name: '确定', exact: true }).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await tools.getByRole('button', { name: '清除筛选' }).click();
  await page.screenshot({ path: 'test-results/dispatch-list-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tools).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // ScrollableRecords owns the horizontal scroll surface.
  const moved = await table.evaluate(element => {
    const surfaces = [element, ...element.querySelectorAll('*')];
    const surface = surfaces.find(item => item instanceof HTMLElement && item.scrollWidth > item.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(item).overflowX)) as HTMLElement | undefined;
    if (!surface) return false;
    surface.scrollLeft = 120;
    return surface.scrollLeft > 0;
  });
  expect(moved).toBe(true);
  await page.screenshot({ path: 'test-results/dispatch-list-mobile.png', fullPage: true });
  expect(errors).toEqual([]);
});
