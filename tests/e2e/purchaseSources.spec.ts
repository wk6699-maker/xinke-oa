import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let productId: string;
let expensiveSource: string;
test.beforeAll(async () => {
  api = await inventoryFixture(18873);
  const create = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  productId = (await create('product.save', { name: '华为服务器来源测试', unit: '台' })).id;
  const supplier = await create('supplier.save', { name: '服务器供货商' });
  for (const price of [8000, 9000]) {
    const draft = await create('document.save', { kind: 'purchase', date: '2026-11-24', supplierId: supplier.id, lines: [{ productId, quantity: 2, unitPrice: price }] });
    await create('document.confirm', { id: draft.id, version: draft.version });
  }
  const data = (await api.request('/api/inventory')).body;
  expensiveSource = data.sourceLots.find((lot: any) => lot.value === 18000).id;
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5306', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5306')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Source preview did not start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('采购来源选择、草稿保存、实际成本、详情和手机布局', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('http://127.0.0.1:5306', { waitUntil: 'domcontentloaded' });
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '商品出库', exact: true }).click();
  await page.getByRole('toolbar', { name: '商品出库筛选' }).getByRole('button', { name: '商品出库', exact: true }).click();
  const draft = page.getByRole('dialog', { name: '商品出库', exact: true });
  await draft.getByRole('combobox', { name: '商品', exact: true }).fill('华为服务器来源测试');
  await draft.getByRole('option', { name: '华为服务器来源测试', exact: true }).click();
  await draft.getByRole('combobox', { name: '入库来源 1-1', exact: true }).selectOption(expensiveSource);
  await expect(draft.getByRole('combobox', { name: '入库来源 1-1', exact: true })).toHaveValue(expensiveSource);
  await page.screenshot({ path: testInfo.outputPath('sources-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(draft.locator('.purchase-sources')).toBeVisible();
  expect(await draft.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const row = draft.locator('.purchase-source-row');
  expect(await row.evaluate(element => element.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('sources-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await draft.getByRole('combobox', { name: '客户', exact: true }).fill('测试公司');
  await draft.getByRole('option', { name: '测试公司', exact: true }).click();
  await draft.getByLabel('费用单据', { exact: true }).selectOption('fee');
  const saveResponse = page.waitForResponse(response => response.url().endsWith('/api/inventory/commands') && response.request().method() === 'POST');
  await draft.getByRole('button', { name: '保存草稿', exact: true }).click();
  const saved = await (await saveResponse).json();
  expect(saved.result.lines[0].purchaseSources[0].sourceId).toBe(expensiveSource);
  const confirmed = await api.command({ type: 'document.confirm', data: { id: saved.result.id, version: saved.result.version } });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  expect(confirmed.body.result.lines[0].cost).toBe(900000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '详情', exact: true }).first().click();
  const detail = page.getByRole('dialog', { name: '单据详情', exact: true });
  await expect(detail.locator('.purchase-source-details')).toContainText('9000.00');
  expect(errors).toEqual([]);
});
