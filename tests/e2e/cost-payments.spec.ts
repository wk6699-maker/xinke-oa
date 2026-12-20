import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let fundsAccountId: string;

test('客户成本已付款保存后直接入账，已入账付款可以修改与删除', async ({ page }) => {
  test.setTimeout(90000);
  await seed('direct-post');
  const attachment = await voucher();
  const funds = (await api.request('/api/funds/accounts')).body;
  const saved = await api.request('/api/cost-payments', { operationId: 'direct-payment', costIds: ['direct-post-0'], amount: 20, paymentDate: '2026-11-26', attachments: [attachment], funds: { version: funds.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 2000 }] } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const ledger = (await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`)).body;
  expect(ledger.entries).toHaveLength(1);
  expect(ledger.closingMinor).toBe(98000);
  // 资金核实接口已下线：历史接口 404，驳回命令 400。
  expect((await api.request('/api/funds/history')).status).toBe(404);
  // 已入账的成本付款不接受驳回、修改或删除，状态与分录保持不变。
  const rejected = await api.request('/api/funds/commands', { type: 'funds.cost.reject', operationId: 'reject-direct', paymentId: 'direct-payment', reviewVersion: 1, version: (await api.request('/api/funds/accounts')).body.version, reason: '账户错误' });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(400);
  expect(rejected.body.error).toContain('资金核实已下线');
  const state = (await api.request('/api/state')).body;
  const original = state.payload.costs.find(item => item.id === 'direct-post-0').paymentRecords[0];
  const edit = { operationId: 'edit-direct', costIds: ['direct-post-0'], action: 'edit', paymentId: original.id, expectedUpdatedAt: original.createdAt, reviewVersion: 1, amount: 10, paymentDate: '2026-11-26', attachments: [attachment], funds: { version: (await api.request('/api/funds/accounts')).body.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 1000 }] } };
  const edited = await api.request('/api/cost-payments', edit);
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  const afterEdit = (await api.request('/api/state')).body.payload.costs.find(item => item.id === 'direct-post-0');
  // 20 元的成本只改了 10 元：按新金额重算状态，仍是部分付款。
  expect(afterEdit.paymentStatus).toBe('unpaid');
  expect(afterEdit.paymentRecords).toHaveLength(1);
  expect(afterEdit.paymentRecords[0]).toMatchObject({ id: 'direct-payment', amount: 10, totalAmount: 10 });
  const ledgerAfterEdit = (await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`)).body;
  expect(ledgerAfterEdit.entries).toHaveLength(1);
  expect(ledgerAfterEdit.closingMinor).toBe(99000);
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.locator('.cost-record-summary').filter({ hasText: 'direct-post-main-fee' }).getByRole('button', { name: /展开.*成本明细/ }).click();
  const costRow = page.locator('.cost-record-row').filter({ hasText: 'direct-post成本' }).first();
  // 只改 10 元：页面显示部分付款，而不是已付款。
  await expect(costRow).toContainText('已付 ¥10.00 · 未付 ¥10.00');
  await expect(costRow).not.toContainText('待核实');
  await expect(costRow).not.toContainText('已核实');
  await expect(costRow).not.toContainText('已驳回');
  const deleted = await api.request('/api/cost-payments', { ...edit, operationId: 'delete-direct', action: 'delete', expectedUpdatedAt: afterEdit.paymentRecords[0].updatedAt, attachments: [] });
  expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
  const afterDelete = (await api.request('/api/state')).body.payload.costs.find(item => item.id === 'direct-post-0');
  expect(afterDelete.paymentStatus).toBe('unpaid');
  expect(afterDelete.paymentRecords).toEqual([]);
  const ledgerAfterDelete = (await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`)).body;
  expect(ledgerAfterDelete.entries).toHaveLength(0);
  expect(ledgerAfterDelete.closingMinor).toBe(100000);
});

test('运维资料附件上传保存查看及移除', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '运维资料', exact: true }).click();
  await page.getByRole('button', { name: '添加运维资料', exact: true }).click();
  const modal = page.locator('.customer-info-edit');
  await modal.getByLabel('名称', { exact: true }).fill('附件测试资料');
  await modal.locator('input[type="file"]').setInputFiles({ name: 'maintenance.txt', mimeType: 'text/plain', buffer: Buffer.from('maintenance attachment') });
  await expect(modal.getByRole('link', { name: 'maintenance.txt', exact: true })).toBeVisible();
  await modal.getByRole('button', { name: '保存运维资料', exact: true }).click();
  await expect.poll(async () => (await api.request('/api/state')).body.payload.customerInfos.find(info => info.name === '附件测试资料')?.attachments?.length).toBe(1);
  await page.reload();
  const row = page.locator('.customer-info-row').filter({ hasText: '附件测试资料' });
  const link = row.getByRole('link', { name: '打开附件 maintenance.txt' });
  await expect(link).toBeVisible();
  await expect(row.locator('.customer-info-attachments').getByRole('link')).toHaveCount(1);
  await expect(row.locator('.customer-info-summary').getByRole('link')).toHaveCount(0);
  const response = await page.request.get(new URL((await link.getAttribute('href'))!, page.url()).href);
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe('maintenance attachment');
  await expect(row.locator('.customer-info-operator')).not.toHaveText('未记录');
  await row.getByRole('button', { name: '编辑附件测试资料', exact: true }).click();
  await modal.getByRole('button', { name: '删除附件maintenance.txt', exact: true }).click();
  await modal.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect.poll(async () => (await api.request('/api/state')).body.payload.customerInfos.find(info => info.name === '附件测试资料')?.attachments?.length).toBe(0);
});

test('运维资料摘要展开与只读详情支持手机端', async ({ page }, testInfo) => {
  const state = (await api.request('/api/state')).body;
  const note = Array.from({ length: 16 }, (_, index) => `第${index + 1}项维护记录：设备正常，检查网络和线路。`).join('\n') + '\n\n\n\n<script>alert(1)</script>';
  state.payload.customerInfos = [
    { id: 'info-long', clientId: 'client', name: '网络维护说明', note, operatorName: '测试操作员' },
    { id: 'info-short', clientId: 'client', name: '简短说明', note: '正常' },
  ];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '运维资料', exact: true }).click();
  const row = page.locator('.customer-info-row').filter({ hasText: '网络维护说明' });
  await expect(row.getByRole('button', { name: '展开全文' })).toBeVisible();
  await expect(page.locator('.customer-info-row').filter({ hasText: '简短说明' }).getByRole('button', { name: '展开全文' })).toHaveCount(0);
  const collapsedHeight = await row.locator('p').evaluate(el => el.clientHeight);
  await row.getByRole('button', { name: '展开全文' }).click();
  expect(await row.locator('p').evaluate(el => el.clientHeight)).toBeGreaterThan(collapsedHeight);
  await row.getByRole('button', { name: '收起', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('info-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await row.getByRole('button', { name: '网络维护说明', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '运维资料详情' });
  await expect(dialog.locator('.customer-info-detail-note')).toHaveText(note.replace(/\n{3,}/g, '\n\n'));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await dialog.getByRole('button', { name: '复制全文' }).click();
  await expect(dialog.getByRole('status')).toHaveText('已复制');
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(note);
  await expect(dialog.locator('input, textarea, script')).toHaveCount(0);
  expect(await page.locator('.customer-info-detail').evaluate(el => { const rect = el.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight; })).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('info-mobile-detail.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('费用明细附件可上传保存并在编辑时移除', async ({ page }) => {
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.app-sidebar')).toBeVisible();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  await page.getByRole('button', { name: '增加费用', exact: true }).click();
  const modal = page.locator('.record-modal');
  await modal.getByLabel('费用类型').selectOption({ index: 1 });
  await modal.getByLabel('业务经理').selectOption({ index: 1 });
  await modal.getByLabel('费用金额（元）').fill('123');
  await modal.locator('input[type="file"]').setInputFiles({ name: 'fee-attachment.txt', mimeType: 'text/plain', buffer: Buffer.from('fee attachment') });
  await expect(modal.locator('.attachment-item:not(.attachment-pending)').getByRole('link', { name: 'fee-attachment.txt' })).toBeVisible();
  await modal.getByRole('button', { name: '保存费用明细' }).click();
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.records.find(record => record.fee === 123)?.attachments?.length).toBe(1);
  await page.reload();
  const row = page.locator('.fee-record-grid').filter({ has: page.getByRole('link', { name: '打开附件 fee-attachment.txt', exact: true }) });
  await row.getByRole('button', { name: '编辑费用明细', exact: true }).click();
  await expect(modal.getByRole('link', { name: 'fee-attachment.txt' })).toBeVisible();
  await modal.getByRole('button', { name: '删除附件fee-attachment.txt', exact: true }).click();
  await modal.getByRole('button', { name: '保存费用明细' }).click();
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.records.find(record => record.fee === 123)?.attachments?.length).toBe(0);
});

test('总览待核实笔数跳转到对应采购结算单据', async ({ page }) => {
  const product = (await api.command({ type: 'product.save', data: { name: '待核实跳转商品', unit: '台' } })).body.result;
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '待核实跳转供应商' } })).body.result;
  const saved = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.id, date: '2026-11-16', lines: [{ productId: product.id, quantity: '1', unitPrice: '23', supplierPaymentStatus: 'onAccount' }] } });
  expect((await api.command({ type: 'document.confirm', data: { id: saved.body.result.id, version: saved.body.result.version } })).status).toBe(200);
  // Simulate a legacy purchase with no payment status without changing persisted data.
  await page.route('**/api/inventory', async route => {
    const response = await route.fetch();
    const data = await response.json();
    const doc = data.documents.find((item: { id: string }) => item.id === saved.body.result.id);
    delete doc.supplierPaymentStatus;
    delete doc.supplierPaidAmount;
    for (const line of doc.lines) delete line.supplierPaymentStatus;
    await route.fulfill({ response, json: data });
  });
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.getByRole('button', { name: '查看1笔付款状态待核实单据', exact: true }).click();
  const panel = page.getByRole('region', { name: '供应商采购结算', exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await expect(panel.locator('tbody')).toContainText(saved.body.result.id);
  await expect(panel.locator('tbody')).toContainText('待核实跳转供应商');
  await expect(panel.getByRole('button', { name: '清除筛选', exact: true })).toBeVisible();
});

test('已入账付款修改与删除同步作废旧分录并重算余额', async () => {
  await seed('change');
  const attachment = await voucher();
  const fundsVersion = async () => (await api.request('/api/funds/accounts')).body.version;
  const command = { operationId: 'change-payment', costIds: ['change-0', 'change-1'], amount: 50, paymentDate: '2026-10-27', attachments: [attachment], funds: { version: await fundsVersion(), method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 5000 }] } };
  const created = await api.request('/api/cost-payments', command);
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  let state = (await api.request('/api/state')).body;
  const original = state.payload.costs.find(cost => cost.id === 'change-0').paymentRecords[0];
  const ledgerBefore = (await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`)).body;
  expect(ledgerBefore.entries).toHaveLength(1);
  expect(ledgerBefore.closingMinor).toBe(95000);
  const editFunds = { version: await fundsVersion(), method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 4000 }] };
  const edit = { ...command, operationId: 'change-edit', action: 'edit', paymentId: original.id, expectedUpdatedAt: original.createdAt, reviewVersion: 1, amount: 40, funds: editFunds };
  const edited = await api.request('/api/cost-payments', edit);
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  state = (await api.request('/api/state')).body;
  const changed = state.payload.costs.find(cost => cost.id === 'change-0');
  expect(changed.paymentStatus).toBe('paid');
  expect(changed.paymentRecords[0]).toMatchObject({ id: 'change-payment', amount: 20, totalAmount: 40 });
  expect(state.payload.costs.find(cost => cost.id === 'change-1').paymentRecords[0]).toMatchObject({ id: 'change-payment', amount: 20 });
  const ledgerAfter = (await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`)).body;
  expect(ledgerAfter.entries).toHaveLength(1);
  expect(ledgerAfter.closingMinor).toBe(96000);
  expect(ledgerAfter.entries[0].id).not.toBe(ledgerBefore.entries[0].id);
  const updatedAt = changed.paymentRecords[0].updatedAt;
  const deleted = await api.request('/api/cost-payments', { ...edit, operationId: 'change-delete', action: 'delete', expectedUpdatedAt: updatedAt, attachments: [] });
  expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
  state = (await api.request('/api/state')).body;
  for (const id of ['change-0', 'change-1']) {
    const cost = state.payload.costs.find(item => item.id === id);
    expect(cost.paymentStatus).toBe('unpaid');
    expect(cost.paymentRecords).toEqual([]);
  }
  const ledgerAfterDelete = (await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`)).body;
  expect(ledgerAfterDelete.entries).toHaveLength(0);
  expect(ledgerAfterDelete.closingMinor).toBe(100000);
});

test('总览付款与库存统计沿用结算口径并支持时间筛选和手机布局', async ({ page }) => {
  // Includes fixture setup, cold preview loading, mobile layout and seven return trips.
  test.setTimeout(120000);
  await seed('dashboard');
  const attachment = await voucher();
  const funds = (await api.request('/api/funds/accounts')).body;
  expect((await api.request('/api/cost-payments', { operationId: 'dashboard-partial', costIds: ['dashboard-0'], amount: 8, paymentDate: '2026-10-24', attachments: [attachment], funds: { version: funds.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 800 }] } })).status).toBe(200);
  const product = (await api.command({ type: 'product.save', data: { name: '总览统计商品', unit: '台' } })).body.result;
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '总览统计供应商' } })).body.result;
  const create = async (kind: string, unitPrice: string, supplierPaymentStatus = 'onAccount') => {
    const saved = await api.command({ type: 'document.save', data: { kind, supplierId: supplier.id, date: '2026-11-16', lines: [{ productId: product.id, quantity: '1', unitPrice, supplierPaymentStatus }] } });
    expect(saved.status).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: saved.body.result.id, version: saved.body.result.version } })).status).toBe(200);
  };
  await create('purchase', '100');
  await create('supplierReturn', '40');
  await create('purchase', '50', 'paid');
  await page.goto('http://127.0.0.1:5199', { waitUntil: 'domcontentloaded' });
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const supplierTotals = page.getByRole('region', { name: '供应商付款统计', exact: true });
  const stockTotals = page.getByRole('region', { name: '库存价值统计', exact: true });
  const clearDashboardFilters = page.locator('.welcome').getByRole('button', { name: '清除筛选', exact: true });
  await expect(clearDashboardFilters).toHaveCount(0);
  await expect(supplierTotals.locator('strong')).toHaveText(['¥200.00', '¥58.00', '¥142.00']);
  await expect(supplierTotals).toContainText('供应商退货冲抵金额：¥40.00');
  await expect(page.getByRole('region', { name: '客户零星付款统计', exact: true })).toHaveCount(0);
  await expect(stockTotals.locator('strong')).toHaveText(['¥50.00']);
  await page.screenshot({ path: 'test-results/dashboard-finance-desktop.png', fullPage: true });
  await page.locator('.welcome').getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('开始时间', { exact: true }).fill('2026-11-16');
  await page.getByLabel('结束时间', { exact: true }).fill('2026-11-16');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await expect(supplierTotals.locator('strong')).toHaveText(['¥110.00', '¥50.00', '¥60.00']);
  await expect(stockTotals.locator('strong')).toHaveText(['¥50.00']);
  await page.setViewportSize({ width: 390, height: 844 });
  await stockTotals.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/dashboard-finance-mobile.png', fullPage: true });
  await clearDashboardFilters.click();
  await expect(clearDashboardFilters).toHaveCount(0);
  await expect(page.getByRole('region', { name: '客户零星付款统计', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [label, count] of [['供应商应付总额', 5], ['供应商已付款', 2], ['供应商未付款', 4]] as const) {
    await page.getByRole('button', { name: `查看${label}明细`, exact: true }).click();
    const panel = page.getByRole('region', { name: '供应商采购结算', exact: true });
    await expect(panel.locator('tbody tr')).toHaveCount(count);
    await page.goBack();
    await expect(supplierTotals).toBeVisible();
  }
  await page.getByRole('button', { name: '查看当前库存价值明细', exact: true }).click();
  await expect(page.locator('.dashboard-finance-summary')).toHaveCount(0);
  await expect(page.getByRole('tablist', { name: '库存管理视图', exact: true })).toBeVisible();
  await page.goBack();
  await expect(stockTotals).toBeVisible();
  const offsetLink = page.getByRole('button', { name: '查看供应商退货冲抵单据', exact: true });
  await expect(offsetLink).toHaveText('¥40.00');
  await offsetLink.click();
  const settlement = page.getByRole('region', { name: '供应商采购结算', exact: true });
  await expect(settlement).toBeVisible();
  await expect(settlement.locator('tbody tr')).toHaveCount(1);
  await expect(settlement.locator('tbody')).toContainText('总览统计供应商');
  await expect(settlement.getByLabel('供应商采购结算金额统计').locator('strong').nth(2)).toHaveText('¥40.00');
  await expect(settlement.getByRole('status')).toContainText('当前仅显示有供应商退货冲抵的采购单据');
  await settlement.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(settlement.locator('tbody tr')).toHaveCount(5);
});

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5199', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: 'http://127.0.0.1:18871' } });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch('http://127.0.0.1:5199')).ok) { ready = true; break; } } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error('Preview failed to start');
  // Transform the shared frontend once without creating a shared authenticated session.
  const context = await browser.newContext();
  try {
    await context.route('**/api/auth/me', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:5199', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await expect(page.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 });
  } finally {
    await context.close();
  }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
});

test.beforeEach(async () => {
  api = await inventoryFixture(18871, { strictPort: true });
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-cost-account', version: 1, data: { name: 'Cost payment fixture', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  fundsAccountId = account.body.result.account.id;
});

test.afterEach(async () => {
  await api?.close();
});


test('付款接口验证权限、附件、合并限制、原子保存和重复提交', async () => {
  await seed('api');
  const attachment = await voucher();
  const funds = (await api.request('/api/funds/accounts')).body;
  const command = { operationId: 'api-payment', costIds: ['api-0', 'api-1'], amount: 50, paymentDate: '2026-10-24', attachments: [attachment], funds: { version: funds.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 5000 }] } };
  for (const invalid of [
    { ...command, attachments: null },
    { ...command, paymentDate: '2026-02-30' },
    { ...command, costIds: ['api-0', 'api-2'] },
    { ...command, costIds: ['api-0', 'api-0'] },
    { ...command, attachments: [{ ...attachment, url: 'https://invalid.example/' }] },
    { ...command, attachments: [{ ...attachment, id: 'missing.txt', url: '/uploads/missing.txt' }] },
  ]) expect((await api.request('/api/cost-payments', invalid)).status).toBe(400);
  const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
  const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
  expect((await api.request('/api/cost-payments', command, 'POST', { cookie })).status).toBe(403);
  await api.withWriteFailure(async () => {
    expect((await api.request('/api/cost-payments', command)).status).toBe(400);
    const state = (await api.request('/api/state')).body;
    expect(state.payload.costs.filter(cost => command.costIds.includes(cost.id)).every(cost => cost.paymentStatus === 'unpaid')).toBe(true);
  });
  const freshFunds = (await api.request('/api/funds/accounts')).body;
  const attempt = { ...command, funds: { ...command.funds, version: freshFunds.version }, operationId: 'api-payment-final' };
  const results = await Promise.all([api.request('/api/cost-payments', attempt), api.request('/api/cost-payments', { ...attempt, operationId: 'competing-payment' })]);
  if (results.some(result => result.status !== 200 && result.status !== 409)) console.log('payment 400 bodies', JSON.stringify(results.map(result => result.body)));
  // 票 03 后成本付款登记即入账，不再有 funds 版本冲突的 400 分支；并发第二笔由成本状态校验拦下，
  // 返回 409「所选成本已付款、已删除或金额无效」（server/cost-payments.mjs:41），
  // 前端 UnpaidCostsPanel.tsx:230 把 400 与 409 同等当作冲突处理。
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  const winner = results[0].status === 200 ? attempt : { ...attempt, operationId: 'competing-payment' };
  const replay = await api.request('/api/cost-payments', winner);
  expect(replay.status).toBe(200);
  expect(replay.body.replay).toBe(true);
  const state = (await api.request('/api/state')).body;
  for (const id of command.costIds) {
    const cost = state.payload.costs.find(cost => cost.id === id);
    expect(cost.paymentStatus).toBe('paid');
    expect(cost.paymentRecords).toHaveLength(1);
    expect(cost.paymentRecords[0]).toMatchObject({ id: winner.operationId, totalAmount: 50, operatorId: 'admin', paymentDate: command.paymentDate, attachments: [attachment] });
  }
  const receipt = await fetch(`${api.baseURL}${attachment.url}`, { headers: { cookie: api.cookie } });
  expect(receipt.status).toBe(200);
  expect(await receipt.text()).toBe('付款凭证');
  expect((await api.request(`/api/uploads/${attachment.id}`, undefined, 'DELETE')).status).toBe(409);
  state.payload.costs.find(cost => cost.id === 'api-0').paymentRecords = [];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(400);
});

test('成本支持分批付款、余额校验、重试和累计付清', async () => {
  await seed('partial');
  const attachment = await voucher();
  const funds = (await api.request('/api/funds/accounts')).body;
  const command = { operationId: 'partial-first', costIds: ['partial-0', 'partial-1'], amount: 10, paymentDate: '2026-10-27', attachments: [attachment], funds: { version: funds.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 1000 }] } };
  expect((await api.request('/api/cost-payments', command)).status).toBe(200);
  expect((await api.request('/api/cost-payments', command)).body.replay).toBe(true);
  let state = (await api.request('/api/state')).body;
  let first = state.payload.costs.find(cost => cost.id === 'partial-0');
  expect(first.paymentStatus).toBe('unpaid');
  expect(first.paymentRecords).toHaveLength(1);
  expect(first.paymentRecords[0].amount).toBe(10);
  expect(state.payload.costs.find(cost => cost.id === 'partial-1').paymentRecords).toBeUndefined();
  const edited = structuredClone(state.payload);
  edited.costs.find(cost => cost.id === 'partial-0').note = '分批付款后补充备注';
  expect((await api.request('/api/state', { payload: edited }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  for (const amount of [0, -1, 41]) {
    expect((await api.request('/api/cost-payments', { ...command, operationId: `invalid-${amount}`, amount })).status).toBe(400);
  }
  const fundsAfter = (await api.request('/api/funds/accounts')).body;
  expect((await api.request('/api/cost-payments', { ...command, operationId: 'partial-final', amount: 40, funds: { version: fundsAfter.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 4000 }] } })).status).toBe(200);
  state = (await api.request('/api/state')).body;
  first = state.payload.costs.find(cost => cost.id === 'partial-0');
  const second = state.payload.costs.find(cost => cost.id === 'partial-1');
  expect(first.paymentStatus).toBe('paid');
  expect(second.paymentStatus).toBe('paid');
  expect(first.paymentRecords.map(record => record.amount)).toEqual([10, 10]);
  expect(second.paymentRecords.map(record => record.amount)).toEqual([30]);
});

async function seed(prefix: string) {
  const state = (await api.request('/api/state')).body;
  state.payload.clients.push({ ...state.payload.clients[0], id: `${prefix}-client`, company: `${prefix}第二客户` });
  state.payload.records.push({ ...state.payload.records[0], id: `${prefix}-fee`, docId: `${prefix}-fee`, clientId: `${prefix}-client` });
  state.payload.records.push({ ...state.payload.records[0], id: `${prefix}-main-fee`, docId: `${prefix}-main-fee`, clientId: 'client' });
  state.payload.costs.push(...[20, 30, 40].map((amount, i) => ({ id: `${prefix}-${i}`, clientId: i === 1 ? `${prefix}-client` : 'client', docId: i === 1 ? `${prefix}-fee` : `${prefix}-main-fee`, supplier: i === 2 ? '其他供应商' : '旧供应商', reimburser: '测试报销人', costType: '硬件成本', paymentStatus: 'unpaid', amount, note: `${prefix}成本`, createdAt: '2026-10-24T00:00:00.000Z', attachments: [] })));
  const result = await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

async function voucher() {
  const result = await api.request('/api/uploads', { name: '付款凭证.txt', mime: 'text/plain', dataUrl: `data:text/plain;base64,${Buffer.from('付款凭证').toString('base64')}` });
  expect(result.status).toBe(201);
  return result.body.attachment;
}
