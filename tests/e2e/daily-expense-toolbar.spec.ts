import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18959);
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'expense-toolbar-account', version: 1, data: { name: 'Test account', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const uploaded = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
  const accounts = await api.request('/api/funds/accounts');
  const accountId = accounts.body.accounts[0].id;
  for (const [index, date] of ['2026-11-26', '2026-11-25', '2026-10-01'].entries()) {
    const saved = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: `expense-toolbar-${index}`, data: { amount: '50', recordDate: date, expenseType: index === 1 ? 'Travel' : 'Office', reimburser: 'Alice', note: `Toolbar expense ${index}`, attachments: [uploaded.body.attachment], accountId, method: '现金' } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5249', '--strictPort'], { windowsHide: true, env: { ...process.env, VITE_API_TARGET: api.baseURL }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch('http://127.0.0.1:5249')).ok) return; } catch { /* Wait for Vite. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite did not start');
});
test.afterAll(async () => {
  if (vite && vite.exitCode === null) { vite.kill(); await new Promise(resolve => vite.once('exit', resolve)); }
  await api?.close();
});
test('filters by date and toolbar selectors and exports matching expenses', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:5249');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true }).click();
  // 票 06：「日常费用管理」并入台账组的「公司费用管理」，进来后切到日常费用页签。
  await page.locator('.app-sidebar').getByRole('button', { name: '公司费用管理', exact: true }).click();
  await page.getByRole('tab', { name: '日常费用', exact: true }).click();
  const panel = page.locator('.daily-expenses-page');
  // 筛选/搜索/下拉/导出在卡片头签行，紧挨「公司费用管理」标题。
  const toolbar = page.locator('.company-expense-payments-page .board-header-toolbar');
  const rows = panel.locator('.daily-expense-row:not(.daily-expense-row-head)');
  await expect(panel.locator('input[type="month"]')).toHaveCount(0);
  await expect(rows).toHaveCount(3);
  // 工具条紧跟在板块标题之后，不是被推到行尾。
  const titleBox = (await page.locator('.company-expense-payments-page > .supplier-accounting-header h3').boundingBox())!;
  const filterBox = (await toolbar.locator('.dashboard-filter-wrap').boundingBox())!;
  expect(filterBox.x - (titleBox.x + titleBox.width)).toBeLessThanOrEqual(24);
  expect(filterBox.y).toBeLessThan(titleBox.y + titleBox.height);
  await toolbar.getByRole('button', { name: '筛选', exact: true }).click();
  const filter = page.getByRole('dialog', { name: '日常费用筛选' });
  await expect(filter.getByRole('combobox')).toHaveCount(0);
  await filter.getByLabel('开始日期').fill('2026-11-01');
  await filter.getByLabel('结束日期').fill('2026-11-30');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await toolbar.getByLabel('筛选费用类型').selectOption('Office');
  await toolbar.getByLabel('筛选报销人').selectOption('Alice');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Toolbar expense 0');
  const downloadPromise = page.waitForEvent('download');
  await toolbar.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  const csv = await readFile((await download.path())!, 'utf8');
  expect(csv).toContain('Toolbar expense 0');
  expect(csv).not.toContain('Toolbar expense 1');
  await toolbar.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await expect(toolbar.getByLabel('筛选费用类型')).toHaveValue('');
  await expect(toolbar.getByLabel('筛选报销人')).toHaveValue('');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
  const search = toolbar.locator('.daily-expense-search');
  const exportButton = toolbar.getByRole('button', { name: '导出', exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const a = (await search.boundingBox())!;
    const b = (await exportButton.boundingBox())!;
    const selector = (await toolbar.getByLabel('筛选费用类型').boundingBox())!;
    expect(a.height).toBe(34);
    expect(b.height).toBe(a.height);
    expect(selector.height).toBe(a.height);
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath('mobile.png'), fullPage: true });
});
