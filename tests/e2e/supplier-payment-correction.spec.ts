import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

for (const source of ['supplier', 'dailyExpense', 'customerReceipt', 'costPayment', 'customerRefund', 'supplierRefund', 'payroll'] as const) test.describe(`${source} amount correction`, () => {
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId: string;
const baseURL = 'http://127.0.0.1:5249';
const income = source === 'customerReceipt' || source === 'supplierRefund';
const correctionLabel = { supplier: '供应商付款更正', dailyExpense: '日常费用付款更正', customerReceipt: '客户回款更正', costPayment: '客户零星付款更正', customerRefund: '客户退款更正', supplierRefund: '供应商退款更正', payroll: '工资金额更正' }[source];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19449, { setupPayload(payload: any) {
    const admin = payload.users.find((user: { id: string }) => user.id === 'admin');
    for (const id of ['maker', 'reviewer', 'approver', 'cashier']) payload.users.push({ ...admin, id, username: id, name: id });
    if (source === 'dailyExpense') payload.dailyExpenses = [{ id: 'browser-daily-correction', docId: 'DAY-BROWSER', amount: 100, reimburser: 'Fixture', attachments: [] }];
    if (source === 'costPayment') payload.costs = [{ id: 'cost-a', supplier: 'Fixture', amount: 40, paymentStatus: 'unpaid' }, { id: 'cost-b', supplier: 'Fixture', amount: 60, paymentStatus: 'unpaid' }];
    if (source === 'payroll') payload.payroll = { records: [{ id: 'salary-correction', employeeId: 'employee', employeeName: 'Fixture', month: '2026-11', status: 'approved', version: 3, base: 60, performance: 0, allowance: 0, bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0, gross: 60, deduction: 0, net: 60 }] };
  } });
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-correction-account', version: 1, data: { name: 'Correction cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, enabled: true, grants: [] } });
  expect(account.status).toBe(200); accountId = account.body.result.account.id;
  const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
  if (source === 'customerRefund' || source === 'supplierRefund') {
    const product = (await api.command({ type: 'product.save', data: { name: 'Refund correction product', unit: 'piece' } })).body.result;
    const supplier = (await api.command({ type: 'supplier.save', data: { name: 'Refund correction supplier' } })).body.result;
    const confirm = async (data: unknown) => {
      const draft = await api.command({ type: 'document.save', data });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
      const result = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.result;
    };
    const purchase = await confirm({ kind: 'purchase', date: '2026-11-02', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] });
    let data;
    if (source === 'supplierRefund') {
      expect((await api.command({ type: 'supplierPayment.add', data: { id: purchase.id, version: purchase.version, amount: '100', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] } })).status).toBe(200);
      const returned = await confirm({ kind: 'supplierReturn', date: '2026-11-03', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] });
      data = { id: returned.id };
    } else {
      const sale = await confirm({ kind: 'dispatch', date: '2026-11-03', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
      const returned = await confirm({ kind: 'customerReturn', date: '2026-11-04', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
      data = { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId };
    }
    const payment = await api.command({ type: source === 'supplierRefund' ? 'supplierRefund.save' : 'refund.save', data: { ...data, amount: '60', date: '2026-11-05', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  } else if (source === 'payroll') {
    const payment = await api.request('/api/payroll/commands', { type: 'pay', id: 'salary-correction', version: 3, paymentDate: '2026-11-15', method: '现金', operationId: 'browser-salary-pay', funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  } else if (source === 'supplier') {
  const product = await api.command({ type: 'product.save', data: { name: 'Browser correction product', unit: 'piece' } });
  const supplier = await api.command({ type: 'supplier.save', data: { name: 'Browser correction supplier' } });
  const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } });
  const purchase = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
  const payment = await api.command({ type: 'supplierPayment.add', data: { id: purchase.body.result.id, version: purchase.body.result.version, amount: '60', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
  expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  } else if (source === 'dailyExpense') {
    const context = await api.request('/api/daily-expense-payment?id=browser-daily-correction');
    const payment = await api.command({ type: 'dailyExpense.pay', data: { id: 'browser-daily-correction', fingerprint: context.body.fingerprint, amount: '60', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  } else if (source === 'costPayment') {
    const payment = await api.request('/api/cost-payments', { operationId: 'browser-cost', costIds: ['cost-a', 'cost-b'], amount: 60, paymentDate: '2026-11-02', attachments: [upload.body.attachment], funds: { version: 2, method: '现金', splits: [{ accountId, amountMinor: 6000 }] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  } else {
    const payment = await api.request('/api/customer-receipts', { operationId: 'browser-receipt', payment: { id: 'browser-receipt', clientId: 'client', docId: 'fee', amount: 60, paymentDate: '2026-11-02', method: '现金', note: '', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  }
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5249', '--strictPort'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  vite.stdout?.on('data', data => process.stdout.write(data));
  vite.stderr?.on('data', data => process.stderr.write(data));
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(baseURL)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try { await warmup.goto(baseURL); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function login(page: Page, user: string) {
  await page.goto(baseURL);
  await page.getByLabel(/用户名|账号/).fill(user);
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
}

test('four roles correct a payment with exact lost-response recovery and compact layout', async ({ browser }, testInfo) => {
  test.setTimeout(180000);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await login(page, 'maker');
    await page.locator('.app-sidebar').getByRole('button', { name: '资金账户管理', exact: true }).click();
    await page.getByRole('tab', { name: '账户流水', exact: true }).click();
    await page.getByLabel('查看账户流水', { exact: true }).selectOption(accountId);
    await page.getByRole('button', { name: '申请更正收付金额', exact: true }).click();
    const modal = page.locator('.funds-account-modal');
    if (source === 'payroll') {
      await expect(modal.getByLabel('更正后收付金额', { exact: true })).toHaveAttribute('readonly', '');
      await modal.getByLabel('奖金', { exact: true }).fill('10');
    } else await modal.getByLabel('更正后收付金额', { exact: true }).fill('70');
    await modal.getByLabel('更正原因', { exact: true }).fill('Verified original amount');
    if (source === 'payroll') {
      for (const width of [1280, 320, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
        await modal.getByRole('button', { name: '提交更正审批', exact: true }).scrollIntoViewIfNeeded();
        await expect(modal.getByRole('button', { name: '提交更正审批', exact: true })).toBeInViewport();
        for (const label of ['更正后收付金额', '更正原因']) {
          const input = modal.getByLabel(label, { exact: true });
          await input.scrollIntoViewIfNeeded();
          await expect(input).toBeInViewport();
          const inputBox = await input.boundingBox();
          const actionsBox = await modal.locator('.form-actions').boundingBox();
          expect(inputBox).not.toBeNull();
          expect(actionsBox).not.toBeNull();
          expect(inputBox!.y + inputBox!.height).toBeLessThanOrEqual(actionsBox!.y);
        }
        await page.screenshot({ path: testInfo.outputPath(`salary-request-${width}.png`), fullPage: true });
      }
    }
    const requests: unknown[] = [];
    await page.route('**/api/funds/commands', async route => {
      if (route.request().postDataJSON().type !== 'correction.request') return route.continue();
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
      else await route.continue();
    });
    await modal.getByRole('button', { name: '提交更正审批', exact: true }).click();
    await expect(modal.getByRole('button', { name: '重试原收付更正', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('查看账户流水', { exact: true })).toBeVisible({ timeout: 30000 });
    await expect(modal.getByLabel('更正后收付金额', { exact: true })).toHaveValue('70.00');
    await modal.getByRole('button', { name: '重试原收付更正', exact: true }).click();
    await expect(modal).toHaveCount(0);
    expect(requests).toHaveLength(2); expect(requests[0]).toEqual(requests[1]);
    expect((await api.request(`/api/funds/ledger?accountId=${accountId}`)).body.closingMinor).toBe(income ? 26000 : 14000);
  } finally { await context.close(); }
  for (const user of ['reviewer', 'approver']) {
    const roleContext = await browser.newContext();
    try {
      const rolePage = await roleContext.newPage();
      await login(rolePage, user);
      await rolePage.locator('.app-sidebar').getByRole('button', { name: '付款审批', exact: true }).click();
      await rolePage.getByRole('button', { name: '审批明细', exact: true }).click();
      await expect(rolePage.getByText('原收付金额：60.00；申请更正金额：70.00', { exact: true })).toBeVisible();
      if (source === 'payroll') {
        await expect(rolePage.getByRole('term').filter({ hasText: '奖金' })).toBeVisible();
        await expect(rolePage.getByRole('definition').filter({ hasText: '0.00 → 10.00' })).toBeVisible();
      }
      await rolePage.getByRole('row').filter({ hasText: correctionLabel }).getByRole('button', { name: '通过', exact: true }).click();
      await rolePage.getByRole('dialog', { name: '处理付款申请' }).getByRole('button', { name: '确认', exact: true }).click();
      await expect(rolePage.getByRole('dialog', { name: '处理付款申请' })).toHaveCount(0);
    } finally { await roleContext.close(); }
  }
  const cashierContext = await browser.newContext();
  try {
    const cashier = await cashierContext.newPage();
    await login(cashier, 'cashier');
    await cashier.locator('.app-sidebar').getByRole('button', { name: '付款审批', exact: true }).click();
    await cashier.getByRole('button', { name: '执行付款更正', exact: true }).click();
    const modal = cashier.locator('.funds-account-modal');
    await modal.getByLabel('更正账户1', { exact: true }).selectOption(accountId);
    for (const width of [1280, 320, 390, 430]) {
      await cashier.setViewportSize({ width, height: 844 });
      expect(await cashier.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
      await modal.getByRole('button', { name: '确认执行更正', exact: true }).scrollIntoViewIfNeeded();
      await expect(modal.getByRole('button', { name: '确认执行更正', exact: true })).toBeInViewport();
      await cashier.screenshot({ path: testInfo.outputPath(`payment-correction-${width}.png`), fullPage: true });
    }
    const requests: unknown[] = [];
    await cashier.route('**/api/funds/commands', async route => {
      if (route.request().postDataJSON().type !== 'correction.execute') return route.continue();
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
      else await route.continue();
    });
    await modal.getByRole('button', { name: '确认执行更正', exact: true }).click();
    await expect(modal.getByRole('button', { name: '重试原收付更正', exact: true })).toBeVisible();
    await cashier.reload();
    await expect(modal.getByText('批准后收付金额：70.00', { exact: true })).toBeVisible();
    await modal.getByRole('button', { name: '重试原收付更正', exact: true }).click();
    await expect(modal).toHaveCount(0);
    expect(requests).toHaveLength(2); expect(requests[0]).toEqual(requests[1]);
    await expect(cashier.getByRole('cell', { name: '已更正', exact: true })).toBeVisible();
    await cashier.getByRole('button', { name: '审批明细', exact: true }).click();
    await expect(cashier.getByText('原收付金额：60.00；更正后金额：70.00', { exact: true })).toBeVisible();
    const ledger = (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;
    expect(ledger).toMatchObject(income ? { incomeMinor: 7000, closingMinor: 27000 } : { expenseMinor: 7000, closingMinor: 13000 });
    expect(ledger.entries).toHaveLength(3);
  } finally { await cashierContext.close(); }
});
});
