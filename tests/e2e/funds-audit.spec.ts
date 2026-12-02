import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19401);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5241', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5241')).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try { await warmup.goto('http://127.0.0.1:5241'); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('audit view reconciles a period, flags anomalies and exports csv', async ({ page }) => {
  test.setTimeout(120000);
  await page.route('**/api/funds/accounts', route => route.fulfill({ json: { version: 1, accounts: [{ id: 'audit-account', version: 1, name: '审计账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 10000, effectiveRights: ['view', 'export'], grants: [] }], audit: [] } }));
  await page.route('**/api/funds/audit?*', route => route.fulfill({ json: {
    version: 1, account: { id: 'audit-account', name: '审计账户', openingDate: '2026-11-01' }, from: '2026-11-01', to: null,
    openingMinor: 10000, incomeMinor: 2500, expenseMinor: 5000, transferInMinor: 0, transferOutMinor: 0, reversalMinor: 0, netMinor: -2500, closingMinor: 7500, negativeBalance: false,
    entries: [{ id: 'a1', eventId: 'ev1', accountId: 'audit-account', accountName: '审计账户', occurredOn: '2026-11-02', amountMinor: 2500, kind: 'income', category: '客户回款', counterpartyName: '测试客户', note: '回款' }],
    categories: [{ category: '客户回款', incomeMinor: 2500, expenseMinor: 0, count: 1 }, { category: '成本付款', incomeMinor: 0, expenseMinor: 5000, count: 1 }],
    anomalies: [{ type: 'futureDate', label: '发生日期晚于今天', entryId: 'a2', detail: '2026-12-31 晚于当前日期' }],
    counts: { entries: 1, categories: 2, anomalies: 1 },
  } }));
  await page.goto('http://127.0.0.1:5241');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  const funds = page.getByRole('region', { name: '资金账户管理', exact: true });
  await funds.getByRole('tab', { name: '账目审计', exact: true }).click();
  const audit = page.getByLabel('账目审计', { exact: true });
  await expect(audit.getByLabel('账目审计汇总')).toBeVisible();
  await expect(audit.getByLabel('账目审计汇总').locator('dd').first()).toHaveText('¥100.00');
  await expect(audit.getByLabel('账目审计汇总').locator('dd').nth(7)).toHaveText('¥75.00');
  const categories = audit.getByRole('table', { name: '分类汇总' });
  await expect(categories.locator('tbody tr')).toHaveCount(2);
  await expect(categories.locator('tbody tr').first().locator('td').first()).toHaveText('客户回款');
  await expect(audit.getByRole('table', { name: '异常清单' }).locator('tbody tr')).toHaveCount(1);
  await audit.getByLabel('审计账户', { exact: true }).selectOption('audit-account');
  const downloadPromise = page.waitForEvent('download');
  await audit.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('账目审计-审计账户-2026-11-01-今天.csv');
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('"分类","笔数","收入","支出"');
  expect(csv).toContain('"客户回款","1","25.00","0.00"');
  expect(csv).toContain('"发生日期晚于今天"');
});
