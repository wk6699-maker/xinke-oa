import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test('customer refund records the refund and mirrored receipt without a funds confirmation', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const command = async (type: string, data: unknown) => {
    const result = await api.command({ type, data });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return result.body.result;
  };
  const confirm = async (data: object) => {
    const draft = await command('document.save', { date: '2026-11-15', ...data });
    return command('document.confirm', { id: draft.id, version: draft.version });
  };
  const accounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-customer-refund-account', version: accounts.version, data: { name: 'Customer refund cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const product = await command('product.save', { name: 'Customer refund product', unit: 'piece' });
  await confirm({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] });
  const sale = await confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
  const returned = await confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
  await page.goto('http://127.0.0.1:5307');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户退款管理', exact: true }).click();
  await page.getByRole('button', { name: '登记客户退款', exact: true }).click();
  const form = page.getByRole('dialog', { name: '客户退款明细', exact: true });
  await form.getByLabel('退款金额', { exact: true }).fill('40');
  await form.getByLabel('退款日期', { exact: true }).fill('2026-11-15');
  await form.getByLabel('退款方式', { exact: true }).selectOption(account.body.result.account.id);
  // 附件是登记退款的必填项（CustomerRefundManagement.tsx:154），缺了连提交都发不出去。
  await form.locator('input[type="file"]').setInputFiles({ name: 'customer-refund.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=', 'base64') });
  await expect(form.getByRole('link', { name: 'customer-refund.png', exact: true })).toBeVisible();
  await form.getByRole('button', { name: '保存退款', exact: true }).click();
  // 客户退款登记后只落业务账与账户归属，不在当刻入账，因此不该弹资金收付。
  await expect(page.getByRole('dialog', { name: '确认资金收付', exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('customer-refund-registered.png'), fullPage: true });
  await expect(form.getByRole('button', { name: '关闭', exact: true })).toBeEnabled();
  await form.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(form).toHaveCount(0);
  const state = (await api.request('/api/state')).body;
  // /api/state 的 publicPayload 会剔除 inventory（server/access.mjs:13），库存侧的退款要从 /api/inventory 读。
  const inventory = (await api.request('/api/inventory')).body;
  const refund = inventory.refunds.find((item: { sourceId: string }) => item.sourceId === returned.id);
  expect(refund).toMatchObject({ sourceId: returned.id, amount: 40, method: '现金', accountId: account.body.result.account.id, status: 'confirmed' });
  // 退款镜像同步写入客户账目，金额取负；这是「钱去哪了」的唯一凭据。
  expect(state.payload.payments.find((item: { id: string }) => item.id === refund.id)).toMatchObject({ id: refund.id, sourceId: refund.id, inventoryRefund: true, amount: -40 });
  const ledger = (await api.request(`/api/funds/ledger?accountId=${account.body.result.account.id}`)).body;
  // 票 03：客户退款登记保存即入账，账户流水立刻出现这笔分录，余额立即减少。
  expect(ledger.entries).toHaveLength(1);
  expect(ledger.closingMinor).toBe(6000);
  const view = (await api.request('/api/customer-refunds')).body;
  expect(view.refunds.find((item: { id: string }) => item.id === refund.id).fundsPosted).toBe(true);
  await page.getByRole('button', { name: '退款明细', exact: true }).click();
  const history = page.getByRole('dialog', { name: '客户退款明细', exact: true });
  await expect(history).toContainText('已退款·已入账');
  await expect(history).not.toContainText('待核实');
  // 票 06：已入账退款可以修改与删除，删除时作废原资金分录并回退业务账与镜像。
  await expect(history.getByRole('button', { name: '修改退款', exact: true })).toBeVisible();
  await expect(history.getByRole('button', { name: '删除退款', exact: true })).toBeVisible();
  const deletedRefund = await api.command({ type: 'refund.delete', data: { id: refund.id, version: refund.version } });
  expect(deletedRefund.status, JSON.stringify(deletedRefund.body)).toBe(200);
  const after = (await api.request('/api/inventory')).body;
  expect(after.refunds.find((item: { id: string }) => item.id === refund.id)).toBeUndefined();
  expect((await api.request('/api/state')).body.payload.payments.filter((item: { inventoryRefund?: boolean }) => item.inventoryRefund)).toHaveLength(0);
  const ledgerAfterDelete = (await api.request(`/api/funds/ledger?accountId=${account.body.result.account.id}`)).body;
  expect(ledgerAfterDelete.entries).toHaveLength(0);
  expect(ledgerAfterDelete.closingMinor).toBe(10000);
});

// 票 04：日常费用付款保存即入账——登记当场产生分录、余额立即减少，不再有待核实与核实环节。
// 失败重试必须复用同一个 operationId，否则会多扣一笔。
test('daily expense payment posts immediately once and survives a retry', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const state = (await api.request('/api/state')).body;
  state.payload.dailyExpenses = [{ id: 'browser-daily', docId: 'DAY-BROWSER', amount: 100, reimburser: '日常报销', type: '办公费', date: '2026-11-15', accountId: 'browser-daily-account', attachments: [] }];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  const accounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-daily-account', version: accounts.version, data: { name: 'Browser daily cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const accountId = account.body.result.account.id;
  const ledger = async () => (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;
  await page.goto('http://127.0.0.1:5307');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  // 登记付款入口只在财务组的「公司费用付款管理」：台账组「公司费用管理」是录入口径，不给登记付款按钮。
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '公司费用付款管理', exact: true }).click();
  await page.getByRole('tab', { name: '日常费用登记付款', exact: true }).click();
  await page.getByRole('button', { name: '登记付款DAY-BROWSER', exact: true }).click();
  const form = page.getByRole('dialog', { name: '日常费用付款明细', exact: true });
  await form.getByRole('button', { name: '登记付款', exact: true }).click();
  await form.getByLabel('付款金额', { exact: true }).fill('60');
  await form.getByLabel('付款日期', { exact: true }).fill('2026-11-15');
  await form.getByLabel('日常费用付款方式', { exact: true }).selectOption(accountId);
  await form.locator('input[type="file"]').setInputFiles({ name: 'proof.txt', mimeType: 'text/plain', buffer: Buffer.from('proof') });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await expect(form.getByRole('button', { name: '保存付款', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`daily-payment-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 844 });
  // 第一次请求在发出前就被掐断：服务端没落库，重试应当复用同一个 operationId 成功登记一笔。
  const requests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    if (route.request().postDataJSON().type !== 'dailyExpense.pay') return route.continue();
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) await route.abort('failed');
    else await route.continue();
  });
  await form.getByRole('button', { name: '保存付款', exact: true }).click();
  await expect(form.locator('.inventory-error')).toBeVisible();
  await page.unroute('**/api/inventory/commands');
  await form.getByRole('button', { name: '保存付款', exact: true }).click();
  await expect(form.locator('.daily-expense-payment-form')).toHaveCount(0);
  expect(requests).toHaveLength(1);
  // 票 04：登记即入账——明细显示已入账，账户流水立刻出现一笔 60 元支出，余额从 100 减到 40。
  await expect(form.getByText('已入账').first()).toBeVisible();
  await expect(form.getByText('待核实')).toHaveCount(0);
  const ledgerBody = await ledger();
  expect(ledgerBody.entries).toHaveLength(1);
  expect(ledgerBody.entries[0]).toMatchObject({ amountMinor: -6000, kind: 'expense' });
  expect(ledgerBody.closingMinor).toBe(4000);
  expect((await api.request('/api/daily-expense-payment?id=browser-daily')).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
  // 票 07：已入账的日常费用付款可以在明细表里修改与删除，账户流水同步。
  await expect(form.getByRole('button', { name: '修改日常费用付款 2026-11-15', exact: true })).toBeVisible();
  await expect(form.getByRole('button', { name: '删除日常费用付款 2026-11-15', exact: true })).toBeVisible();
  await form.getByRole('button', { name: '修改日常费用付款 2026-11-15', exact: true }).click();
  await expect(form.locator('h4')).toHaveText('修改付款');
  await expect(form.getByLabel('付款金额', { exact: true })).toHaveValue('60');
  // 修改时上限是「待付 40 + 这笔原值 60」= 100。
  await expect(form.getByLabel('付款金额', { exact: true })).toHaveAttribute('max', '100');
  await form.getByLabel('付款金额', { exact: true }).fill('30');
  await form.getByLabel('付款日期', { exact: true }).fill('2026-11-20');
  await form.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect(form.locator('.daily-expense-payment-form')).toHaveCount(0);
  await expect(form.locator('table')).toContainText('30.00');
  const afterEdit = await ledger();
  expect(afterEdit.closingMinor).toBe(7000);
  expect(afterEdit.entries).toHaveLength(1);
  expect(afterEdit.entries[0]).toMatchObject({ amountMinor: -3000, occurredOn: '2026-11-20' });
  expect((await api.request('/api/daily-expense-payment?id=browser-daily')).body).toMatchObject({ paidMinor: 3000, remainingMinor: 7000, status: 'partial' });
  // 删掉这一笔：余额恢复 100 元，费用回到未付款。
  page.once('dialog', confirm => confirm.accept());
  await form.getByRole('button', { name: '删除日常费用付款 2026-11-20', exact: true }).click();
  await expect(form.locator('table')).toContainText('暂无付款记录');
  expect((await ledger()).closingMinor).toBe(10000);
  expect((await ledger()).entries).toHaveLength(0);
  expect((await api.request('/api/daily-expense-payment?id=browser-daily')).body).toMatchObject({ paidMinor: 0, remainingMinor: 10000, status: 'unpaid' });
});
test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19411);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5307', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5307')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
    }
  const warmup = await browser.newPage();
  try { await warmup.goto('http://127.0.0.1:5307'); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('supplier refund records the receipt against the chosen account exactly once', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const accounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-refund-account', version: accounts.version, data: { name: 'Browser refund cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const product = await api.command({ type: 'product.save', data: { name: 'Refund browser product', unit: 'piece' } });
  expect(product.status, JSON.stringify(product.body)).toBe(200);
  const supplier = await api.command({ type: 'supplier.save', data: { name: 'Refund browser supplier' } });
  expect(supplier.status, JSON.stringify(supplier.body)).toBe(200);
  async function confirm(data: unknown) {
    const draft = await api.command({ type: 'document.save', data });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const result = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return result.body.result;
  }
  const purchase = await confirm({ kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] });
  const proof = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
  const payment = await api.command({ type: 'supplierPayment.add', data: { id: purchase.id, version: purchase.version, amount: '100', date: '2026-11-02', method: '现金', attachments: [proof.body.attachment] } });
  expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  const returned = await confirm({ kind: 'supplierReturn', supplierId: supplier.body.result.id, date: '2026-11-03', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100' }] });
  await page.goto('http://127.0.0.1:5307');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '上下游退款管理', exact: true }).click();
  const row = page.locator('tr').filter({ hasText: returned.id });
  await row.getByRole('button', { name: '登记上下游退款到账', exact: true }).click();
  const form = page.getByRole('dialog', { name: '登记上下游退款到账', exact: true });
  // 金额 / 日期 走 field() 的 cloneElement 覆盖（InventoryPanel.tsx:568），得到的是「金额」「日期」；
  // 但「方式」这一格装的是自定义组件 PaymentAccountSelect，它只用自己解构到的 label 渲染 aria-label
  // （PaymentAccountSelect.tsx:14 `aria-label={label}`），cloneElement 塞进去的 aria-label 被丢弃，
  // 所以可访问名仍是传进去的「退款方式」。
  await form.getByLabel('金额', { exact: true }).fill('60');
  await form.getByLabel('日期', { exact: true }).fill('2026-11-03');
  await form.getByLabel('退款方式', { exact: true }).selectOption(account.body.result.account.id);
  // 附件与账户都是提交前的必填项（InventoryPanel.tsx:865 的 onSubmit 前置校验），缺任一都发不出请求。
  await form.locator('input[type="file"]').setInputFiles({ name: 'supplier-refund.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=', 'base64') });
  await expect(form.getByRole('link', { name: 'supplier-refund.png', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('supplier-refund-form.png'), fullPage: true });
  await form.getByRole('button', { name: '登记', exact: true }).click();
  // 上下游退款只登记业务账与账户归属，登记成功即关闭弹窗，全程不弹资金收付。
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '确认资金收付', exact: true })).toHaveCount(0);
  // /api/state 的 publicPayload 会剔除 inventory（server/access.mjs:13），库存侧的退款要从 /api/inventory 读。
  const saved = (await api.request('/api/inventory')).body;
  const refunds = saved.refunds.filter((refund: { sourceId: string }) => refund.sourceId === returned.id);
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({ sourceId: returned.id, amount: 60, date: '2026-11-03', method: '现金', accountId: account.body.result.account.id });
  expect(refunds[0].attachments).toHaveLength(1);
  // 到账金额累加到退货单的 received 上，这是「钱去哪了」的业务凭据。
  const received = saved.documents.find((document: { id: string }) => document.id === returned.id);
  expect(received).toMatchObject({ receivable: 100, received: 60 });
  // 票 03：上下游退款登记保存即入账，账户流水立刻出现入账分录，余额立即增加。
  const ledger = (await api.request(`/api/funds/ledger?accountId=${account.body.result.account.id}`)).body;
  expect(ledger.entries).toHaveLength(1);
  expect(ledger.closingMinor).toBe(16000);
});

// 票 04：工资付款登记即入账，不再有「核实归属」弹窗。
// 这条用例守的幂等语义（响应丢失后不会重复入账）现在挂在登记付款命令本身上：
// 第一次请求服务端已落库但响应丢失 → 页面报错 → 再提交一次被拒绝 → 只入账一次。
test('salary payment registration posts once even when the response is lost', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const state = (await api.request('/api/state')).body;
  state.payload.permissionGroups[0].permissions.push('payroll', 'payrollPay');
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  const accounts = (await api.request('/api/funds/accounts')).body;
  const createdAccount = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-salary-account', version: accounts.version, data: { name: 'Browser salary cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(createdAccount.status, JSON.stringify(createdAccount.body)).toBe(200);
  const account = createdAccount.body.result.account;
  await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' });
  const saved = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: 'operator', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 60 } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  // 保存只产出草稿：没有付款明细，也没有资金证据。
  expect(saved.body.result.paymentRecords).toEqual([]);

  await page.goto('http://127.0.0.1:5307');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  // 付款入口在财务组「公司费用付款管理」的「工资登记付款」页签（票 03 统一入口）。
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '公司费用付款管理', exact: true }).click();
  await page.getByRole('tab', { name: '工资登记付款', exact: true }).click();
  const boardRow = page.locator('#expense-payment-panel-payroll .daily-expense-row:not(.daily-expense-row-head)').filter({ hasText: '仓管' });
  await boardRow.getByRole('button', { name: '登记付款', exact: true }).click();
  const dialog = page.locator('.modal').filter({ has: page.getByRole('heading', { name: '登记工资付款', exact: true }) });
  await dialog.locator('.payroll-payment-add').click();
  await dialog.getByLabel('工资付款金额', { exact: true }).fill('60');
  await dialog.getByLabel('工资付款方式', { exact: true }).selectOption(account.id);
  await dialog.getByLabel('上传工资付款凭证', { exact: true }).setInputFiles({ name: 'salary-payment-proof.txt', mimeType: 'text/plain', buffer: Buffer.from('salary payment proof') });
  // 窄屏巡检（原核实弹窗上的三档宽度检查挂到登记付款弹窗上）：320/390/430 无横向溢出、提交按钮在视口内。
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await dialog.locator('form').getByRole('button', { name: '登记付款', exact: true }).scrollIntoViewIfNeeded();
    await expect(dialog.locator('form').getByRole('button', { name: '登记付款', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`salary-payment-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 844 });
  // 第一次请求真的到达服务端并落库，但响应在回程丢失：浏览器只看到失败。
  const requests: unknown[] = [];
  await page.route('**/api/payroll/commands', async route => {
    if (route.request().postDataJSON().type !== 'payroll.payment.register') return route.continue();
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  const submit = dialog.locator('form').getByRole('button', { name: '登记付款', exact: true });
  await submit.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  // 服务端已入账：余额从 100 减到 40，分录一条。
  expect((await api.request(`/api/funds/ledger?accountId=${account.id}`)).body.closingMinor).toBe(4000);
  // 再点一次提交：提交前会重拉上下文，指纹已变，页面提示刷新而不是重复登记。
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('数据已变化，请刷新后重试');
  await page.unroute('**/api/payroll/commands');
  expect(requests).toHaveLength(1);
  // 只入账一次：记录已发放、分录一条、余额仍 40。
  expect((await api.request('/api/payroll')).body.records[0].status).toBe('paid');
  const ledger = (await api.request(`/api/funds/ledger?accountId=${account.id}`)).body;
  expect(ledger.closingMinor).toBe(4000);
  expect(ledger.entries.filter((entry: { amountMinor: number }) => entry.amountMinor < 0)).toHaveLength(1);
});

