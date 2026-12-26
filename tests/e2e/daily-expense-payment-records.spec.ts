import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 24：公司费用付款管理「日常费用登记付款」页签——已完成付款（已付清）的行在操作列有「查看」按钮，
 * 点击打开「付款记录」弹窗（独立弹窗、底部关闭）。未付清的行仍然只有「登记付款」，没有「查看」。
 * 票 35：列表操作列的「查看」文字入口改成眼睛图标按钮（aria-label「查看付款记录+单据ID」）。
 * 票 34：弹窗按权限加「操作」列——有 dailyExpenseEdit / dailyExpenseDelete 时出现修改与删除按钮；
 * 修改关闭查看弹窗并进入登记付款弹窗的编辑态，删除在查看弹窗内二次确认后刷新记录与合计；
 * 没有这两个权限的账号看不到操作列。
 */

const APP = 'http://127.0.0.1:5397';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';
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
  accountId = account.body.result.account.id;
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

async function openDailyBoard(page: import('@playwright/test').Page, username = 'admin') {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill(username);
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
  const view = paidRow.getByRole('button', { name: `查看付款记录${paidDocId}`, exact: true });
  await expect(view).toBeVisible();
  await expect(view).toHaveCount(1);
  await expect(paidRow.getByRole('button', { name: `登记付款${paidDocId}`, exact: true })).toHaveCount(0);

  // 未付清的行：只有登记付款，没有查看。
  const unpaidRow = daily.locator('.daily-expense-row').filter({ hasText: unpaidDocId });
  await expect(unpaidRow.getByRole('button', { name: `查看付款记录${unpaidDocId}`, exact: true })).toHaveCount(0);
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
  await expect(dialog.getByRole('columnheader')).toHaveText(['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态', '操作']);
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toHaveCount(1);
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toContainText('2026-12-14');
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toContainText('100.00');
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toContainText('已入账');
  // 票 36：付款记录「方式」列显示真实资金账户名（日常费用查看账户），不再显示方式文字「现金」。
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr td').nth(2)).toHaveText('日常费用查看账户');
  // 票 34：管理员有 dailyExpenseEdit / dailyExpenseDelete，操作列每行两个按钮。
  await expect(dialog.getByRole('button', { name: '修改日常费用付款 2026-12-14', exact: true })).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: '删除日常费用付款 2026-12-14', exact: true })).toHaveCount(1);

  await dialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(paidRow).toBeVisible();
  // 查看不影响列表与付款状态。
  await expect(paidRow).toContainText('已付款');
  expect(paidExpenseId).toBeTruthy();
});

async function voucher(name: string) {
  const result = await api.request('/api/uploads', { name, mime: 'text/plain', dataUrl: `data:text/plain;base64,${Buffer.from(name).toString('base64')}` });
  expect([200, 201], JSON.stringify(result.body)).toContain(result.status);
  return result.body.attachment;
}

const ledger = async () => (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;

test('an admin edits and deletes a payment from the records dialog', async ({ page }) => {
  test.setTimeout(180000);
  // 另起一笔已付清费用，避免影响上一条用例的数据。
  const proof = await voucher('付款凭证2.txt');
  const saved = await api.request('/api/inventory/commands', {
    type: 'dailyExpense.save', operationId: 'daily-view-actions',
    data: {
      amount: '100', recordDate: '2026-12-14', expenseType: '办公用品', reimburser: '刘洋', note: '查看弹窗操作列用例', attachments: [proof],
      accountId, method: '现金',
      payment: { amount: '100', date: '2026-12-14', method: '现金', accountId, attachments: [proof], note: '首笔付款' },
    },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const expense = (await api.request('/api/state')).body.payload.dailyExpenses.find((item: { note: string }) => item.note === '查看弹窗操作列用例');
  const docId = expense.docId;
  // 1000 元开户余额，先有 beforeAll 那笔已付清 100，再加这笔 100 → 800。
  expect((await ledger()).closingMinor).toBe(80000);
  expect((await ledger()).entries).toHaveLength(2);

  const daily = await openDailyBoard(page);
  const row = daily.locator('.daily-expense-row').filter({ hasText: docId });
  await expect(row).toContainText('已付款');
  await row.getByRole('button', { name: `查看付款记录${docId}`, exact: true }).click();
  const dialog = page.locator('.modal.daily-expense-payment-records-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('columnheader')).toHaveText(['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态', '操作']);
  await expect(dialog.getByRole('button', { name: '修改日常费用付款 2026-12-14', exact: true })).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: '删除日常费用付款 2026-12-14', exact: true })).toHaveCount(1);

  // 修改：关闭查看弹窗，打开登记付款弹窗的编辑态并回填原值（与票 21 成本付款一致）。
  await dialog.getByRole('button', { name: '修改日常费用付款 2026-12-14', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const payment = page.getByRole('dialog', { name: '日常费用付款明细', exact: true });
  await expect(payment).toBeVisible();
  await expect(payment.locator('h4')).toHaveText('修改付款');
  await expect(payment.getByLabel('付款金额', { exact: true })).toHaveValue('100');
  await expect(payment.getByLabel('付款日期', { exact: true })).toHaveValue('2026-12-14');
  await expect(payment.getByLabel('日常费用付款方式', { exact: true })).toHaveValue(accountId);
  await expect(payment.getByLabel('付款备注', { exact: true })).toHaveValue('首笔付款');
  await expect(payment.locator('.attachment-list').getByRole('link', { name: '付款凭证2.txt', exact: true })).toBeVisible();
  await payment.getByLabel('付款日期', { exact: true }).fill('2026-12-15');
  await payment.getByLabel('付款备注', { exact: true }).fill('修改后的备注');
  await payment.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect(payment.locator('.daily-expense-payment-form')).toHaveCount(0);
  const detailTable = payment.locator('table[aria-label="日常费用付款明细表"] tbody tr');
  await expect(detailTable).toContainText('2026-12-15');
  await expect(detailTable).toContainText('修改后的备注');
  // 票 36：登记付款弹窗里的明细表「方式」列同样显示真实资金账户名。
  await expect(detailTable.locator('td').nth(2)).toHaveText('日常费用查看账户');

  let state = (await api.request('/api/state')).body;
  const record = state.payload.dailyExpenses.find((item: { id: string }) => item.id === expense.id).paymentRecords[0];
  expect(record).toMatchObject({ amount: 100, date: '2026-12-15', note: '修改后的备注', status: 'verified' });
  expect((await ledger()).entries).toHaveLength(2);
  // 原分录已作废重记：12-14 只剩 beforeAll 那笔的 1 条（本笔的旧分录没有残留），本笔在 12-15 新增 1 条。
  expect((await ledger()).entries.filter((entry: { amountMinor: number; occurredOn: string }) => entry.amountMinor === -10000 && entry.occurredOn === '2026-12-15')).toHaveLength(1);
  expect((await ledger()).entries.filter((entry: { amountMinor: number; occurredOn: string }) => entry.amountMinor === -10000 && entry.occurredOn === '2026-12-14')).toHaveLength(1);
  expect((await ledger()).closingMinor).toBe(80000);

  // 关掉付款弹窗，回到列表：仍是已付款，可再次「查看」。
  await payment.getByRole('button', { name: '关闭日常费用付款', exact: true }).click();
  await expect(payment).toHaveCount(0);
  await expect(row).toContainText('已付款');
  await row.getByRole('button', { name: `查看付款记录${docId}`, exact: true }).click();
  await expect(dialog).toBeVisible();

  // 删除：弹窗内二次确认，取消不动数据，确认后查看弹窗不关闭并刷新记录与合计。
  await dialog.getByRole('button', { name: '删除日常费用付款 2026-12-15', exact: true }).click();
  const confirm = page.locator('.modal.confirm-modal');
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('heading', { name: '删除日常费用付款', exact: true })).toBeVisible();
  await expect(confirm.locator('.confirm-message')).toHaveText('确定删除这笔 100.00 元的日常费用付款吗？删除后原资金分录作废、账户余额同步恢复。');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('table[aria-label="付款记录"] tbody tr')).toHaveCount(1);

  await dialog.getByRole('button', { name: '删除日常费用付款 2026-12-15', exact: true }).click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('已付金额¥0.00');
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('待付金额¥100.00');
  await expect(dialog.locator('.daily-expense-payment-summary')).toContainText('未付款');
  await expect(dialog.locator('.record-attachments-head')).toContainText('合计已付 ¥0.00');
  await expect(dialog.getByText('暂无付款记录')).toBeVisible();

  state = (await api.request('/api/state')).body;
  expect(state.payload.dailyExpenses.find((item: { id: string }) => item.id === expense.id).paymentRecords || []).toHaveLength(0);
  expect((await ledger()).entries).toHaveLength(1);
  expect((await ledger()).closingMinor).toBe(90000);

  await dialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).not.toContainText('已付款');
  await expect(row.getByRole('button', { name: `查看付款记录${docId}`, exact: true })).toHaveCount(0);
});

test('an operator without edit or delete permission sees no action column', async ({ browser }) => {
  test.setTimeout(120000);
  const state = (await api.request('/api/state')).body;
  const original = [...state.payload.permissionGroups[0].permissions];
  // 只给日常费用查看与登记付款权限，不给 dailyExpenseEdit / dailyExpenseDelete。
  state.payload.permissionGroups[0].permissions = ['dailyExpenses', 'dailyExpensePay'];
  const put = await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const daily = await openDailyBoard(page, 'operator');
    const row = daily.locator('.daily-expense-row').filter({ hasText: paidDocId });
    await expect(row).toContainText('已付款');
    await row.getByRole('button', { name: `查看付款记录${paidDocId}`, exact: true }).click();
    const dialog = page.locator('.modal.daily-expense-payment-records-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('columnheader')).toHaveText(['付款日期', '金额', '方式', '备注', '附件', '经办人', '状态']);
    // 票 36：没有资金查看权限的操作员也看到真实资金账户名（服务端随记录下发）。
    await expect(dialog.locator('table[aria-label="付款记录"] tbody tr td').nth(2)).toHaveText('日常费用查看账户');
    await expect(dialog.getByRole('button', { name: /修改日常费用付款|删除日常费用付款/ })).toHaveCount(0);
    await dialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await context.close();
    const latest = (await api.request('/api/state')).body;
    latest.payload.permissionGroups[0].permissions = original;
    await api.request('/api/state', { payload: latest.payload }, 'PUT', { 'if-match': String(latest.version) });
  }
});
