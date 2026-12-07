import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
const baseURL = 'http://127.0.0.1:5229';

test.beforeAll(async () => {
  api = await inventoryFixture(18892);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5229', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(baseURL)).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('all independent sales use the document sheet on desktop and mobile', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/inventory', async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.products = [{ id: 'p', name: '摄像头', specification: 'ds2251', unit: '台', enabled: true }];
    data.documents = ['confirmed', 'draft', 'reversed', 'cancelled'].map((status, i) => ({
      id: `202611251000${i + 1}`, kind: 'dispatch', mode: 'sale', status, date: '2026-11-25', clientId: 'client', employee: '测试经理', version: 1, attachments: [],
      lines: Array.from({ length: i === 0 ? 2 : 1 }, (_, index) => ({ id: `line-${i}-${index}`, productId: 'p', productName: '摄像头', quantity: 1, unitPrice: 150, cost: 9700, paymentStatus: 'paid', paymentAccountName: '测试收款账户', invoiceStatus: 'vat1General', deviceIds: [], serials: [] })),
    }));
    await route.fulfill({ response, json: data });
  });
  await page.goto(baseURL);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '商品出库', exact: true }).click();
  for (let i = 0; i < 4; i++) {
    await page.locator('.inventory-dispatch-table tbody tr').filter({ hasText: `202611251000${i + 1}` }).getByRole('button', { name: '详情', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '单据详情', exact: true });
    await expect(dialog.locator('.dispatch-sheet')).toBeVisible();
    await expect(dialog.getByRole('heading', { name: '商品出库单', exact: true })).toBeVisible();
    await expect(dialog.locator('tbody tr')).toHaveCount(i === 0 ? 2 : 1);
    await expect(dialog.getByRole('columnheader', { name: '收款信息', exact: true })).toBeVisible();
    await expect(dialog).toContainText('测试收款账户');
    await expect(dialog.getByRole('columnheader', { name: '序列号 / MAC', exact: true })).toHaveCount(0);
    if (i === 0) {
      await page.screenshot({ path: 'test-results/dispatch-sheet-desktop.png', fullPage: true });
      const box = await dialog.boundingBox();
      expect(box!.width).toBeLessThanOrEqual(880);
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await dialog.locator('.dispatch-sheet-table').evaluate(element => {
        const surface = [element, ...element.querySelectorAll('*')].find(item => item instanceof HTMLElement && item.scrollWidth > item.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(item).overflowX));
        if (!surface) return false;
        surface.scrollLeft = 150;
        return surface.scrollLeft > 0;
      })).toBe(true);
      await page.screenshot({ path: 'test-results/dispatch-sheet-mobile.png', fullPage: true });
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
