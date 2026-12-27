import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 49：账户流水顶部统计金额随「业务来源」筛选自动重算。
 * 用真实资金账户 + 两笔不同来源的入账（客户回款、日常费用付款）造数，
 * 验证统计接口、页面统计条、导出与清除筛选后的联动。
 */
const APP = 'http://127.0.0.1:5403';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19469, { strictPort: true });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5403', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try { await warmup.goto(APP); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function seed() {
  const funds = await api.request('/api/funds/accounts');
  const saved = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: 't49-account', version: funds.body.version,
    data: { name: '来源统计账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, enabled: true, grants: [] },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  return saved.body.result.account.id as string;
}

test('ledger summary follows the selected business source', async ({ page }) => {
  test.setTimeout(180000);
  const accountId = await seed();
  const proof = await api.request('/api/uploads', { name: '票49凭证.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
  expect([200, 201], JSON.stringify(proof.body)).toContain(proof.status);
  const attachment = proof.body.attachment;
  // 真实客户回款 200 元，来源为「客户回款」。
  const funds = await api.request('/api/funds/accounts');
  const receipt = await api.request('/api/customer-receipts', {
    operationId: 't49-receipt',
    payment: { id: 't49-receipt', clientId: 'client', docId: 'fee', amount: 200, paymentDate: '2026-11-05', method: '现金', note: '票49回款', attachments: [attachment] },
    funds: { version: funds.body.version, splits: [{ accountId, amountMinor: 20000 }] },
  });
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(200);
  // 真实日常费用保存时带首笔付款 50 元，来源为「日常费用付款」。
  const expense = await api.request('/api/inventory/commands', {
    type: 'dailyExpense.save', operationId: 't49-daily',
    data: { amount: '50', recordDate: '2026-11-06', expenseType: '办公费', reimburser: '票49报销人', note: '票49日常费用', attachments: [attachment], accountId, method: '现金', payment: { amount: '50', date: '2026-11-06', method: '现金', accountId, attachments: [attachment], note: '票49付款' } },
  });
  expect(expense.status, JSON.stringify(expense.body)).toBe(200);

  const all = await api.request(`/api/funds/ledger?accountId=${accountId}&from=2026-11-01&to=2026-11-30`);
  expect(all.status, JSON.stringify(all.body)).toBe(200);
  expect(all.body).toMatchObject({ openingMinor: 100000, incomeMinor: 20000, expenseMinor: 5000, netMinor: 15000, closingMinor: 115000 });
  expect(all.body.entries).toHaveLength(2);
  const receipts = await api.request(`/api/funds/ledger?accountId=${accountId}&from=2026-11-01&to=2026-11-30&sourceType=customerReceipt`);
  expect(receipts.status, JSON.stringify(receipts.body)).toBe(200);
  expect(receipts.body).toMatchObject({ openingMinor: 0, incomeMinor: 20000, expenseMinor: 0, netMinor: 20000, closingMinor: 20000 });
  expect(receipts.body.entries).toHaveLength(1);
  const daily = await api.request(`/api/funds/ledger?accountId=${accountId}&from=2026-11-01&to=2026-11-30&sourceType=dailyExpensePayment`);
  expect(daily.status, JSON.stringify(daily.body)).toBe(200);
  expect(daily.body).toMatchObject({ openingMinor: 0, incomeMinor: 0, expenseMinor: 5000, netMinor: -5000, closingMinor: -5000 });
  expect(daily.body.entries).toHaveLength(1);
  const none = await api.request(`/api/funds/ledger?accountId=${accountId}&from=2026-11-01&to=2026-11-30&sourceType=borrowing`);
  expect(none.body).toMatchObject({ openingMinor: 0, incomeMinor: 0, expenseMinor: 0, netMinor: 0, closingMinor: 0 });
  expect(none.body.entries).toHaveLength(0);

  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  const fundsPage = page.getByRole('region', { name: '资金账户管理', exact: true });
  await fundsPage.getByRole('tab', { name: '账户流水', exact: true }).click();
  await fundsPage.getByLabel('查看账户流水', { exact: true }).selectOption(accountId);
  const summary = fundsPage.locator('.funds-ledger-summary');
  await expect(summary.locator('dd')).toHaveText(['1000.00', '200.00', '50.00', '0.00', '0.00', '0.00', '150.00', '1150.00']);
  const sourcePicker = fundsPage.getByLabel('业务来源', { exact: true });
  await sourcePicker.selectOption('customerReceipt');
  await expect(summary.locator('dd')).toHaveText(['0.00', '200.00', '0.00', '0.00', '0.00', '0.00', '200.00', '200.00']);
  await expect(fundsPage.locator('.funds-ledger-table tbody tr')).toHaveCount(1);
  await expect(fundsPage.getByRole('note')).toContainText('统计口径：客户回款');
  await sourcePicker.selectOption('dailyExpensePayment');
  await expect(summary.locator('dd')).toHaveText(['0.00', '0.00', '50.00', '0.00', '0.00', '0.00', '-50.00', '-50.00']);
  await expect(fundsPage.getByRole('note')).toContainText('统计口径：日常费用付款');
  await sourcePicker.selectOption('borrowing');
  await expect(summary.locator('dd')).toHaveText(['0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00']);
  await sourcePicker.selectOption('');
  await expect(summary.locator('dd')).toHaveText(['1000.00', '200.00', '50.00', '0.00', '0.00', '0.00', '150.00', '1150.00']);
  await expect(fundsPage.getByRole('note')).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 800 });
  await sourcePicker.selectOption('customerReceipt');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
