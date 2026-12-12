import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18868);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5208', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5208')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});
test('return filters, refund amounts, offsets and mobile scrolling', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/inventory', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.products = [{ id: 'p', name: 'Camera', specification: 'MODEL-RETURN', enabled: true }];
    data.suppliers = [{ id: 's', name: 'Supplier A' }];
    const common = { date: '2026-11-14', version: 1, clientId: 'client', supplierId: 's', supplierName: 'Supplier A', lines: [{ productId: 'p', quantity: 1, unitPrice: 100, cost: 2000, deviceIds: [], serials: [{ serial: 'SN-RETURN', mac: '' }] }] };
    data.documents = [
      { ...common, id: 'CUSTOMER-RETURN', kind: 'customerReturn', status: 'confirmed', sourceId: 'ORIGINAL-SALE', refundAmount: 100, refunded: 40, refundable: 60, refundStatus: 'partial' },
      { ...common, id: 'CUSTOMER-DRAFT', kind: 'customerReturn', status: 'draft', refunded: 999 },
      { ...common, id: 'SUPPLIER-RETURN', kind: 'supplierReturn', status: 'confirmed', receivable: 100, received: 20, supplierOffsets: [{ id: 'offset', amount: 30 }] },
    ];
    await route.fulfill({ response, json: data });
  });
  await page.goto('http://127.0.0.1:5208');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '退货管理', exact: true }).click();
  const table = page.locator('.inventory-return-table');
  const tools = page.getByRole('toolbar', { name: '退货管理筛选' });
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.getByRole('columnheader', { name: '版本', exact: true })).toHaveCount(0);
  await expect(table).not.toContainText('999.00');
  await tools.getByLabel('搜索进销存').fill('ORIGINAL-SALE');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('60.00');
  await tools.getByLabel('退款状态筛选').selectOption('未生效');
  await expect(table).toContainText('暂无记录');
  await tools.getByRole('button', { name: '清除筛选' }).click();
  await expect(tools.getByRole('button', { name: '清除筛选' })).toHaveCount(0);
  await tools.getByRole('button', { name: '筛选', exact: true }).click();
  await tools.getByLabel('退货结束日期').fill('2026-11-01');
  await tools.getByRole('button', { name: '确定', exact: true }).click();
  await expect(table).toContainText('暂无记录');
  await tools.getByRole('button', { name: '清除筛选' }).click();
  await page.getByRole('tab', { name: '供应商退货', exact: true }).click();
  await expect(table.getByRole('columnheader', { name: '已冲抵', exact: true })).toBeVisible();
  await expect(table).toContainText('30.00');
  await expect(table).toContainText('20.00');
  await expect(table).toContainText('50.00');
  await tools.getByLabel('退款状态筛选').selectOption('部分结清');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/returns-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await table.evaluate(element => { element.scrollLeft = 150; return element.scrollLeft > 0; })).toBe(true);
  await page.screenshot({ path: 'test-results/returns-mobile.png', fullPage: true });
  expect(errors).toEqual([]);
});
