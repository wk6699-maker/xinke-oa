import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 21：「查看记录」弹窗按权限显示操作列——
 * 有 costPaymentEdit / costPaymentDelete 时出现「修改付款记录」「删除付款记录」按钮；
 * 修改走登记成本付款弹窗的编辑态（服务端作废原分录并补记新分录）；
 * 删除在查看记录弹窗内二次确认，成功后停留在查看记录弹窗并展示最新记录；
 * 没有修改/删除权限的账号在弹窗里看不到操作列。
 */

const APP = 'http://127.0.0.1:5391';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';

type Cost = {
  id: string; docId: string; clientId: string; supplier?: string; reimburser?: string; costType?: string;
  amount: number; paymentStatus?: string; note?: string; createdAt: string; attachments?: unknown[];
  recordNumber?: string; paymentRecords?: { id: string; amount: number; totalAmount: number; paymentDate: string }[];
};

const cost: Cost = {
  id: 'records-cost', docId: 'fee', clientId: 'client', supplier: '旧供应商', reimburser: '测试报销人',
  costType: '硬件成本', amount: 50, paymentStatus: 'unpaid', note: '查看记录弹窗操作列用例', createdAt: '2026-12-01T00:00:00.000Z', attachments: [],
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19432);
  const account = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: 'records-actions-account', version: 1,
    data: { name: '记录操作账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] },
  });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  accountId = account.body.result.account.id;

  await api.updatePersistedPayload(payload => {
    payload.costs = [structuredClone(cost)];
    payload.costTypes = ['硬件成本'];
    payload.reimbursers = ['测试报销人'];
  });

  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5391', '--strictPort'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try {
    await warmup.goto(APP);
    await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 });
  } finally {
    await warmup.close();
  }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function login(page: import('@playwright/test').Page, username = 'admin') {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
}

async function openSettlement(page: import('@playwright/test').Page) {
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '上下游付款管理', exact: true }).click();
  const settlement = page.getByRole('region', { name: '上下游付款管理', exact: true });
  await expect(settlement).toBeVisible();
  return settlement;
}

async function expenseNumber(id: string) {
  const inventory = await api.request('/api/inventory');
  return inventory.body.supplierExpenses.find((expense: { id: string }) => expense.id === id)?.recordNumber as string;
}

async function voucher(name: string) {
  const result = await api.request('/api/uploads', { name, mime: 'text/plain', dataUrl: `data:text/plain;base64,${Buffer.from(name).toString('base64')}` });
  expect(result.status).toBe(201);
  return result.body.attachment;
}

async function pay(costId: string, amount: number, operationId: string) {
  const funds = (await api.request('/api/funds/accounts')).body;
  const result = await api.request('/api/cost-payments', {
    operationId, costIds: [costId], amount, paymentDate: '2026-12-02',
    attachments: [await voucher(`${operationId}.txt`)],
    funds: { version: funds.version, method: '现金', splits: [{ accountId, amountMinor: Math.round(amount * 100) }] },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

test('查看记录弹窗可修改与删除付款记录：修改走编辑态，删除确认后留在弹窗并刷新记录', async ({ page }) => {
  test.setTimeout(180000);
  const number = await expenseNumber(cost.id);
  expect(number).toMatch(/^SF-/);
  await pay(cost.id, 50, 'records-pay-50');

  await login(page);
  const settlement = await openSettlement(page);
  const row = settlement.locator('tbody tr').filter({ hasText: number });
  await expect(row).toHaveCount(1);
  await expect(row.locator('td').nth(4)).toHaveText('50.00');
  await row.getByRole('button', { name: '查看记录', exact: true }).click();

  const recordsDialog = page.locator('.modal.cost-payment-records-modal');
  await expect(recordsDialog).toBeVisible();
  // 管理员有修改/删除权限：8 列（7 列 + 操作），每行两个操作按钮。
  await expect(recordsDialog.getByRole('columnheader')).toHaveCount(8);
  await expect(recordsDialog.getByRole('button', { name: '修改付款记录', exact: true })).toHaveCount(1);
  await expect(recordsDialog.getByRole('button', { name: '删除付款记录', exact: true })).toHaveCount(1);
  // 票 36：付款方式列直接显示真实资金账户名（「记录操作账户」），不再是占位「—」。
  const paymentRow = recordsDialog.locator('.cost-payment-history-table tbody tr').first();
  await expect(paymentRow.locator('td').nth(3)).toHaveText('记录操作账户');
  await expect(paymentRow.locator('td').nth(3)).not.toHaveText('—');

  // 修改：关闭查看记录弹窗，打开登记成本付款弹窗的编辑态并回填原值。
  await recordsDialog.getByRole('button', { name: '修改付款记录', exact: true }).click();
  await expect(recordsDialog).toHaveCount(0);
  const editDialog = page.locator('.modal.cost-payment-modal');
  await expect(editDialog).toBeVisible();
  await expect(editDialog.getByRole('heading', { name: '修改成本付款', exact: true })).toBeVisible();
  await expect(editDialog.getByLabel('本次付款金额', { exact: true })).toHaveValue('50.00');
  await expect(editDialog.getByLabel('付款方式', { exact: true })).toHaveValue(accountId);
  await editDialog.getByLabel('本次付款金额', { exact: true }).fill('30');
  await editDialog.getByRole('button', { name: '确认付款', exact: true }).click();
  await expect(editDialog).toHaveCount(0);

  // 50 → 30：行显示已付 30、未付 20，可继续登记；服务端记录金额 30，账户余额 1000 - 30 = 970。
  await expect(row.locator('td').nth(4)).toHaveText('30.00');
  await expect(row.locator('td').nth(6)).toHaveText('20.00');
  await expect(row.getByRole('button', { name: '登记成本付款', exact: true })).toBeVisible();
  let state = (await api.request('/api/state')).body;
  let saved = state.payload.costs.find((item: Cost) => item.id === cost.id);
  expect(saved.paymentRecords).toHaveLength(1);
  expect(saved.paymentRecords[0]).toMatchObject({ amount: 30, totalAmount: 30 });
  expect((await api.request(`/api/funds/ledger?accountId=${accountId}`)).body.closingMinor).toBe(97000);

  // 再登记剩余 20 元付清，使查看记录再次出现（两条记录）。
  await row.getByRole('button', { name: '登记成本付款', exact: true }).click();
  await expect(editDialog.getByRole('heading', { name: '登记成本付款', exact: true })).toBeVisible();
  await expect(editDialog.getByLabel('本次付款金额', { exact: true })).toHaveValue('20.00');
  await editDialog.getByLabel('付款方式', { exact: true }).selectOption(accountId);
  await editDialog.locator('input[type="file"]').setInputFiles({ name: '记录操作凭证.txt', mimeType: 'text/plain', buffer: Buffer.from('records actions proof') });
  await expect(editDialog.getByRole('link', { name: '记录操作凭证.txt', exact: true })).toBeVisible();
  await editDialog.getByRole('button', { name: '确认付款', exact: true }).click();
  await expect(editDialog).toHaveCount(0);
  await expect(row.locator('td').nth(4)).toHaveText('50.00');
  await expect(row.locator('td').nth(6)).toHaveText('0.00');

  await row.getByRole('button', { name: '查看记录', exact: true }).click();
  await expect(recordsDialog).toBeVisible();
  await expect(recordsDialog.locator('.cost-payment-history-table tbody tr')).toHaveCount(2);
  await expect(recordsDialog.locator('.record-attachments-head')).toContainText('合计已付 ¥50.00');

  // 删除第一条（30 元）：先弹界面内确认窗，确认后查看记录弹窗不关闭，记录与合计刷新为 1 条 / ¥20.00。
  await recordsDialog.getByRole('button', { name: '删除付款记录', exact: true }).first().click();
  const confirm = page.locator('.modal.confirm-modal');
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('heading', { name: '删除付款记录', exact: true })).toBeVisible();
  await expect(confirm.locator('.confirm-message')).toHaveText('确定删除这笔付款记录？');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(recordsDialog).toBeVisible();
  await expect(recordsDialog.locator('.cost-payment-history-table tbody tr')).toHaveCount(2);

  await recordsDialog.getByRole('button', { name: '删除付款记录', exact: true }).first().click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(recordsDialog).toBeVisible();
  await expect(recordsDialog.locator('.cost-payment-history-table tbody tr')).toHaveCount(1);
  await expect(recordsDialog.locator('.record-attachments-head')).toContainText('合计已付 ¥20.00');

  state = (await api.request('/api/state')).body;
  saved = state.payload.costs.find((item: Cost) => item.id === cost.id);
  expect(saved.paymentRecords).toHaveLength(1);
  expect(saved.paymentRecords[0]).toMatchObject({ amount: 20, totalAmount: 20 });
  expect(saved.paymentStatus).toBe('unpaid');
  expect((await api.request(`/api/funds/ledger?accountId=${accountId}`)).body.closingMinor).toBe(98000);

  await recordsDialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
  await expect(recordsDialog).toHaveCount(0);
});

test('没有修改/删除付款权限的账号在查看记录弹窗里看不到操作列', async ({ browser }) => {
  test.setTimeout(120000);
  // 另加一笔已付清的手工成本，给没有 costPaymentEdit/Delete 的操作员对照。
  const fresh: Cost = {
    id: 'records-cost-permission', docId: 'fee', clientId: 'client', supplier: '旧供应商', reimburser: '测试报销人',
    costType: '硬件成本', amount: 40, paymentStatus: 'unpaid', note: '权限对照用的手工成本', createdAt: '2026-12-04T00:00:00.000Z', attachments: [],
  };
  const state = (await api.request('/api/state')).body;
  state.payload.permissionGroups[0].permissions = ['inventory', 'inventoryCost', 'supplierPurchaseView'];
  state.payload.costs.push(fresh);
  const put = await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  await pay(fresh.id, 40, 'records-pay-permission');
  const number = await expenseNumber(fresh.id);

  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await login(page, 'operator');
    const settlement = await openSettlement(page);
    const row = settlement.locator('tbody tr').filter({ hasText: number });
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: '查看记录', exact: true }).click();
    const recordsDialog = page.locator('.modal.cost-payment-records-modal');
    await expect(recordsDialog).toBeVisible();
    await expect(recordsDialog.locator('.cost-payment-history-table tbody tr')).toHaveCount(1);
    await expect(recordsDialog.getByRole('columnheader')).toHaveCount(7);
    // 票 36：没有资金查看权限的账号（这里只有 inventory / inventoryCost / supplierPurchaseView）
    // 也能在付款记录弹窗里直接看到真实资金账户名——名称由服务端随记录下发，不依赖 /api/funds/accounts。
    await expect(recordsDialog.locator('.cost-payment-history-table tbody tr').first().locator('td').nth(3)).toHaveText('记录操作账户');
    await expect(recordsDialog.getByRole('button', { name: '修改付款记录', exact: true })).toHaveCount(0);
    await expect(recordsDialog.getByRole('button', { name: '删除付款记录', exact: true })).toHaveCount(0);
    await recordsDialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
    await expect(recordsDialog).toHaveCount(0);
  } finally {
    await context.close();
  }
});
