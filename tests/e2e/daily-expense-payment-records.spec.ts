import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 24：公司费用付款管理「日常费用登记付款」页签——已完成付款（已付清）的行在操作列有「查看」按钮，
 * 点击打开只读的「付款记录」弹窗（交互与客户费用行「已开票记录」的「查看」一致：独立弹窗、只读、底部关闭）。
 * 未付清的行仍然只有「登记付款」，没有「查看」。
 */

const APP = 'http://127.0.0.1:5397';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let paidDocId = '';
let paidExpenseId = '';
let unpaidDocId = '';

test.beforeAll(async () => {
  test.setTimeout(150000);
  api = await inventoryFixture(19462);
  const funds = await api.request('/api/funds/accounts');
  const account = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: 'daily-view-account', version: funds.body.version,
    data: { name: '日常费用查看账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] },
  });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const accountId = (await api.request('/api/funds/accounts')).body.accounts.find((item: { name: string }) => item.name === '日常费用查看账户').id;
  const proof = await api.request('/api/uploads', { name: '付款凭证.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
  expect([200, 201], JSON.stringify(proof.body)).toContain(proof.status);
  // 已付清：保存时带首笔付款（全额、已入账）。
  const paid = await api.request('/api/inventory/commands', {
    type: 'dailyExpense.save', operationId: 'daily-view-paid',
    data: {
      amount: '100', recordDate: '2026-12-14', expenseType: '办公用品', reimburser: '刘洋', note: '已付清查看用例', attachments: [proof.body.attachment],
      accountId, method: '现金',
      payment: { amount: '100', date: '2026-12-14', method: '现金', accountId, attachments: [proof.body.attachment], note: '首笔付款' },
    },
  });
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  // 未付清：payment: null 不登记付款。
  const unpaid = await api.request('/api/inventory/commands', {
    type: 'dailyExpense.save', operationId: 'daily-view-unpaid',
    data: { amount: '200', recordDate: '2026-12-13', expenseType: '办公用品', reimburser: '刘洋', note: '未付款对照', attachments: [proof.body.attachment], payment: null },
  });
  expect(unpaid.status, JSON.stringify(unpaid.body)).toBe(200);
  const expenses = (await api.request('/api/state')).body.payload.dailyExpenses;
  const paidExpense = expenses.find((item: { note: string }) => item.note === '已付清查看用例');
  const unpaidExpense = expenses.find((item: { note: string }) => item.note === '未付款对照');
  paidDocId = paidExpense.docId;
  paidExpenseId = paidExpense.id;
  unpaidDocId = unpaidExpense.docId;
  expect(paidDocId && unpaidDocId).toBeTruthy();

  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5397', '--strictPort'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function openDailyBoard(page: import('@playwright/test').Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '公司费用付款管理', exact: true }).click();
  await page.getByRole('tab', { name: '日常费用登记付款', exact: true }).click();
  const daily = page.locator('#expense-payment-panel-daily .daily-expenses-page');
  await expect(daily).toBeVisible();
  return daily;
}

test('a fully paid expense has a view button that opens its read-only payment records', async ({ page }) => {
  test.setTimeout(120000);
  const daily = await openDailyBoard(page);
  const paidRow = daily.locator('.daily-expense-row').filter({ hasText: paidDocId });
  await expect(paidRow).toContainText('已付款');
  const view = paidRow.getByRole('button', { name: '查看', exact: true });
  await expect(view).toBeVisible();
  await expect(view).toHaveCount(1);
  await expect(paidRow.getByRole('button', { name: `登记付款${paidDocId}`, exact: true })).toHaveCount(0);

  // 未付清的行：只有登记付款，没有查看。
  const unpaidRow = daily.locator('.daily-expense-row').filter({ hasText: unpaidDocId });
  await expect(unpaidRow.getByRole('button', { name: '查看', exact: true })).toHaveCount(0);
  await expect(unpaidRow.getByRole('button', { name: `登记付款${unpaidDocId}`, exact: true })).toBeVisible();

  await view.click();
  const dialog = page.locator('.modal.daily-expense-payment-records-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h3')).toHaveText(`付款记录 · ${paidDocId}`);
  await expect(dialog.locator('.daily-expense-payment-context')).toHaveText(`${paidDocId} · 办公用品 · 刘洋`);
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('费用金额¥100.00');
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('已付金额¥100.00');
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('待付金额¥0.00');
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('已付款');
  await expect(dialog.locator('.record-attachments-head')).toContainText('合计已付 ¥100.00');
  await expect(dialog.getByRole('columnheader')).toHaveText(['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态']);
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toHaveCount(1);
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toContainText('2026-12-14');
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toContainText('100.00');
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toContainText('已入账');
  await expect(dialog.getByRole('button', { name: /修改日常费用付款|删除日常费用付款|登记付款/ })).toHaveCount(0);
  await expect(dialog.getByRole('columnheader', { name: '操作', exact: true })).toHaveCount(0);

  await dialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(paidRow).toBeVisible();
  // 查看不影响列表与付款状态。
  await expect(paidRow).toContainText('已付款');
  expect(paidExpenseId).toBeTruthy();
});
