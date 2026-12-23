import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 12：上下游付款管理页的手工成本行（费用类型列所在行）在操作列多一个「登记成本付款」按钮，
 * 点击后弹出「登记成本付款」弹窗（复用成本付款弹窗），在该弹窗里完成登记付款并直接入账。
 * 票 19：付清后「登记成本付款」消失，操作列改为「查看记录」，点开只读展示该笔成本的付款记录。
 * 没有登记成本付款权限的账号看不到登记按钮。
 */

const APP = 'http://127.0.0.1:5389';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';

type Cost = {
  id: string; docId: string; clientId: string; supplier?: string; reimburser?: string; costType?: string;
  amount: number; paymentStatus?: string; note?: string; createdAt: string; attachments?: unknown[];
  recordNumber?: string; paymentRecords?: { id: string; amount: number; totalAmount: number; paymentDate: string }[];
};

const openCost: Cost = {
  id: 'settle-cost-open', docId: 'fee', clientId: 'client', supplier: '旧供应商', reimburser: '测试报销人',
  costType: '硬件成本', amount: 100, paymentStatus: 'unpaid', note: '结算页登记付款用', createdAt: '2026-12-01T00:00:00.000Z', attachments: [],
};
const paidCost: Cost = {
  id: 'settle-cost-paid', docId: 'fee', clientId: 'client', supplier: '旧供应商', reimburser: '测试报销人',
  costType: '硬件成本', amount: 30, paymentStatus: 'paid', note: '已付清的手工成本', createdAt: '2026-11-01T00:00:00.000Z', attachments: [],
};
const noSupplierCost: Cost = {
  id: 'settle-cost-nosupplier', docId: 'fee', clientId: 'client', supplier: '', reimburser: '测试报销人',
  costType: '施工费用', amount: 20, paymentStatus: 'unpaid', note: '没有供应商的手工成本', createdAt: '2026-10-01T00:00:00.000Z', attachments: [],
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19430);
  const account = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: 'settlement-cost-pay-account', version: 1,
    data: { name: '结算成本付款账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] },
  });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  accountId = account.body.result.account.id;

  // 老数据：直接写库模拟升级前的手工成本（没有 recordNumber，读路径补发 SF 号）。
  await api.updatePersistedPayload(payload => {
    payload.costs = [structuredClone(openCost), structuredClone(paidCost), structuredClone(noSupplierCost)];
    payload.costTypes = ['硬件成本', '施工费用'];
    payload.reimbursers = ['测试报销人'];
  });

  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5389', '--strictPort'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  // 预热一次前端模块，避免第一个用例在冷启动上超时。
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

test('结算页手工成本行显示「登记成本付款」，弹窗登记后直接入账并刷新行金额', async ({ page }) => {
  test.setTimeout(150000);
  const number = await expenseNumber(openCost.id);
  expect(number).toMatch(/^SF-/);
  await login(page);
  const settlement = await openSettlement(page);
  const row = settlement.locator('tbody tr').filter({ hasText: number });
  await expect(row).toHaveCount(1);
  const button = row.getByRole('button', { name: '登记成本付款', exact: true });
  await expect(button).toBeVisible();
  await button.click();

  const dialog = page.locator('.modal.cost-payment-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '登记成本付款', exact: true })).toBeVisible();
  await expect(dialog.locator('.cost-payment-summary')).toContainText('旧供应商');
  await dialog.getByLabel('本次付款金额', { exact: true }).fill('40');
  await dialog.getByLabel('付款日期', { exact: true }).fill('2026-12-02');
  await dialog.getByLabel('付款方式', { exact: true }).selectOption(accountId);
  await dialog.locator('input[type="file"]').setInputFiles({ name: '结算成本付款凭证.txt', mimeType: 'text/plain', buffer: Buffer.from('settlement cost payment proof') });
  await expect(dialog.getByRole('link', { name: '结算成本付款凭证.txt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '确认付款', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 行金额刷新为已付 40、未付 60，仍可继续登记。
  await expect(row.locator('td').nth(4)).toHaveText('40.00');
  await expect(row.locator('td').nth(6)).toHaveText('60.00');
  await expect(row.getByRole('button', { name: '登记成本付款', exact: true })).toBeVisible();

  // 服务端：业务记录已入账并生成一条资金分录，账户余额减少 40。
  const state = (await api.request('/api/state')).body;
  const saved = state.payload.costs.find((cost: Cost) => cost.id === openCost.id);
  expect(saved.paymentStatus).toBe('unpaid');
  expect(saved.paymentRecords).toHaveLength(1);
  expect(saved.paymentRecords[0]).toMatchObject({ amount: 40, totalAmount: 40, paymentDate: '2026-12-02' });
  const ledger = (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;
  expect(ledger.closingMinor).toBe(96000);
  expect(ledger.entries).toHaveLength(1);
  expect(ledger.entries[0].amountMinor).toBe(-4000);
  expect(ledger.entries[0].source.type).toBe('costPayment');

  // 再登记剩余 60 元付清：按钮消失，行显示已付款 100。
  await row.getByRole('button', { name: '登记成本付款', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('本次付款金额', { exact: true })).toHaveValue('60.00');
  await dialog.getByLabel('付款日期', { exact: true }).fill('2026-12-03');
  await dialog.getByLabel('付款方式', { exact: true }).selectOption(accountId);
  await dialog.locator('input[type="file"]').setInputFiles({ name: '结算成本付款凭证2.txt', mimeType: 'text/plain', buffer: Buffer.from('second proof') });
  await expect(dialog.getByRole('link', { name: '结算成本付款凭证2.txt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '确认付款', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.locator('td').nth(4)).toHaveText('100.00');
  await expect(row.locator('td').nth(6)).toHaveText('0.00');
  await expect(row.getByRole('button', { name: '登记成本付款', exact: true })).toHaveCount(0);
  // 票 19：付清后操作列变为「查看记录」，点开显示两笔付款记录与合计。
  const viewButton = row.getByRole('button', { name: '查看记录', exact: true });
  await expect(viewButton).toBeVisible();
  await viewButton.click();
  const recordsDialog = page.locator('.modal.cost-payment-records-modal');
  await expect(recordsDialog).toBeVisible();
  await expect(recordsDialog.getByRole('heading', { name: `付款记录 · ${number}`, exact: true })).toBeVisible();
  await expect(recordsDialog.locator('.cost-payment-history-table tbody tr')).toHaveCount(2);
  await expect(recordsDialog.locator('.record-attachments-head')).toContainText('合计已付 ¥100.00');
  // 票 21：管理员有修改/删除权限，查看记录弹窗带操作列（7 列 + 操作）。
  await expect(recordsDialog.getByRole('columnheader')).toHaveCount(8);
  await expect(recordsDialog.getByRole('button', { name: '修改付款记录', exact: true })).toHaveCount(2);
  await expect(recordsDialog.getByRole('button', { name: '删除付款记录', exact: true })).toHaveCount(2);
  await expect(recordsDialog.getByRole('cell', { name: '¥40.00', exact: true })).toBeVisible();
  await expect(recordsDialog.getByRole('cell', { name: '¥60.00', exact: true })).toBeVisible();
  await recordsDialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
  await expect(recordsDialog).toHaveCount(0);
  const afterAll = (await api.request('/api/state')).body;
  const paid = afterAll.payload.costs.find((cost: Cost) => cost.id === openCost.id);
  expect(paid.paymentStatus).toBe('paid');
  expect(paid.paymentRecords).toHaveLength(2);
  expect((await api.request(`/api/funds/ledger?accountId=${accountId}`)).body.closingMinor).toBe(90000);
});

test('已付清的手工成本行显示「查看记录」并能看到空态，没有供应商的手工成本行没有入口', async ({ page }) => {
  test.setTimeout(90000);
  const paidNumber = await expenseNumber(paidCost.id);
  const noSupplierNumber = await expenseNumber(noSupplierCost.id);
  await login(page);
  const settlement = await openSettlement(page);
  const paidRow = settlement.locator('tbody tr').filter({ hasText: paidNumber });
  await expect(paidRow).toHaveCount(1);
  await expect(paidRow.getByRole('button', { name: '登记成本付款', exact: true })).toHaveCount(0);
  await paidRow.getByRole('button', { name: '查看记录', exact: true }).click();
  const recordsDialog = page.locator('.modal.cost-payment-records-modal');
  await expect(recordsDialog).toBeVisible();
  await expect(recordsDialog.locator('.attachment-empty')).toHaveText('暂无付款记录');
  await recordsDialog.getByRole('button', { name: '关闭付款记录', exact: true }).click();
  await expect(recordsDialog).toHaveCount(0);
  const noSupplierRow = settlement.locator('tbody tr').filter({ hasText: noSupplierNumber });
  await expect(noSupplierRow).toHaveCount(1);
  await expect(noSupplierRow.getByRole('button', { name: '登记成本付款', exact: true })).toHaveCount(0);
  await expect(noSupplierRow.getByRole('button', { name: '查看记录', exact: true })).toHaveCount(0);
});

test('没有成本付款登记权限的账号在结算页看不到「登记成本付款」按钮', async ({ browser }) => {
  test.setTimeout(90000);
  // 给操作员仓管角色补上结算页与成本查看权限，但不给 costPaymentCreate。
  // 前一个用例已把 openCost 付清，这里另加一笔未付清的手工成本，保证有按钮可对照。
  const freshCost: Cost = {
    id: 'settle-cost-permission', docId: 'fee', clientId: 'client', supplier: '旧供应商', reimburser: '测试报销人',
    costType: '硬件成本', amount: 50, paymentStatus: 'unpaid', note: '权限对照用的未付手工成本', createdAt: '2026-12-04T00:00:00.000Z', attachments: [],
  };
  const state = (await api.request('/api/state')).body;
  state.payload.permissionGroups[0].permissions = ['inventory', 'inventoryCost', 'supplierPurchaseView'];
  state.payload.costs.push(freshCost);
  const put = await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  const number = (await expenseNumber(freshCost.id)) as string;
  expect(number).toMatch(/^SF-/);

  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await login(page, 'operator');
    const settlement = await openSettlement(page);
    const row = settlement.locator('tbody tr').filter({ hasText: number });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('button', { name: '登记成本付款', exact: true })).toHaveCount(0);
    // 有权限的管理员仍然能看到这个按钮。
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    try {
      await login(adminPage);
      const adminSettlement = await openSettlement(adminPage);
      const adminRow = adminSettlement.locator('tbody tr').filter({ hasText: number });
      await expect(adminRow).toHaveCount(1);
      await expect(adminRow.getByRole('button', { name: '登记成本付款', exact: true })).toBeVisible();
    } finally {
      await adminContext.close();
    }
  } finally {
    await context.close();
  }
});
