import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { reloadAndWaitForApp } from './support/app-ready';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let fundsAccountId: string;

for (const installments of [false, true]) {
test(`客户成本已付款被驳回后可以修改账户并重新提交核实${installments ? '（分次付款）' : ''}`, async ({ page }, testInfo) => {
  test.setTimeout(90000);
  await seed('reject-resubmit');
  const attachment = await voucher();
  const funds = (await api.request('/api/funds/accounts')).body;
  const paymentAmount = installments ? 8 : 20;
  const saved = await api.request('/api/cost-payments', { operationId: 'rejected-payment', costIds: ['reject-resubmit-0'], amount: paymentAmount, paymentDate: '2026-11-26', attachments: [attachment], funds: { version: funds.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: paymentAmount * 100 }] } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  if (installments) {
    const another = await api.request('/api/cost-payments', { operationId: 'other-payment', costIds: ['reject-resubmit-0'], amount: 5, paymentDate: '2026-11-26', attachments: [attachment], funds: { version: (await api.request('/api/funds/accounts')).body.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 500 }] } });
    expect(another.status, JSON.stringify(another.body)).toBe(200);
  }
  const rejected = await api.request('/api/funds/commands', { type: 'funds.cost.reject', operationId: 'reject-payment', paymentId: 'rejected-payment', reviewVersion: 1, version: (await api.request('/api/funds/accounts')).body.version, reason: '账户错误' });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
  const second = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'second-account', version: (await api.request('/api/funds/accounts')).body.version, data: { name: 'Corrected account', kind: 'bank', ownership: 'corporate', custodian: 'Fixture', institution: 'Bank', last4: '1234', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
  expect(second.status, JSON.stringify(second.body)).toBe(200);
  const accountId = second.body.result.account.id;
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.locator('.cost-record-summary').filter({ hasText: 'reject-resubmit-main-fee' }).getByRole('button', { name: /展开.*成本明细/ }).click();
  await page.getByRole('button', { name: '修改reject-resubmit-main-fee第1笔成本费用', exact: true }).click();
  const modal = page.locator('.modal').filter({ has: page.getByRole('heading', { name: /修改成本费用/ }) });
  await expect(modal.getByLabel('付款状态', { exact: true })).toHaveValue('paid');
  await expect(modal.getByLabel('付款状态', { exact: true })).toBeEnabled();
  await expect(modal.getByLabel('付款方式', { exact: true })).toBeVisible();
  await expect(modal.getByLabel('付款方式', { exact: true })).toHaveValue(fundsAccountId);
  await modal.getByLabel('付款状态', { exact: true }).selectOption('unpaid');
  await expect(modal.getByLabel('付款方式', { exact: true })).toHaveCount(0);
  await modal.getByLabel('付款状态', { exact: true }).selectOption('paid');
  await expect(modal.getByLabel('付款方式', { exact: true })).toHaveValue(fundsAccountId);
  await modal.getByLabel('付款方式', { exact: true }).selectOption(accountId);
  await modal.getByPlaceholder('填写成本费用说明').fill('保存表单并重新提交核实');
  await expect(modal.getByRole('button', { name: '重新提交核实', exact: true })).toHaveCount(1);
  await expect(modal.locator('tbody tr').getByRole('button')).toHaveCount(0);
  const statusBox = await modal.getByLabel('付款状态', { exact: true }).boundingBox();
  const accountBox = await modal.getByLabel('付款方式', { exact: true }).boundingBox();
  expect(Math.abs(statusBox!.y - accountBox!.y)).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('resubmit-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await modal.getByRole('button', { name: '重新提交核实', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('resubmit-mobile.png'), fullPage: true });
  await page.route('**/api/cost-payments', route => route.abort('failed'), { times: 1 });
  await modal.getByRole('button', { name: '重新提交核实', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重新提交核实', exact: true })).toBeEnabled();
  await expect(modal.getByRole('status')).toContainText('保存结果尚未确认');
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: '重新提交核实', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const cost = (await api.request('/api/state')).body.payload.costs.find(item => item.id === 'reject-resubmit-0');
  expect(cost.paymentRecords).toHaveLength(installments ? 2 : 1);
  expect(cost.note).toBe('保存表单并重新提交核实');
  expect(cost.paymentRecords.find(item => item.id === 'rejected-payment')).toMatchObject({ id: 'rejected-payment', amount: paymentAmount, method: '银行转账', paymentReview: { status: 'pending', accountId } });
  const history = (await api.request('/api/funds/history')).body;
  expect(history.pending.find(item => item.sourceId === 'cost:rejected-payment')?.receiptReview.status).toBe('pending');
  expect((await api.request(`/api/funds/ledger?accountId=${accountId}`)).body.entries).toHaveLength(0);
  const rejectedAgain = await api.request('/api/funds/commands', { type: 'funds.cost.reject', operationId: 'reject-again', paymentId: 'rejected-payment', reviewVersion: 3, version: (await api.request('/api/funds/accounts')).body.version, reason: '实际未付款' });
  expect(rejectedAgain.status, JSON.stringify(rejectedAgain.body)).toBe(200);
  await page.reload();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '修改reject-resubmit-main-fee第1笔成本费用', exact: true }).click();
  await modal.getByLabel('付款状态', { exact: true }).selectOption('unpaid');
  await expect(modal.getByLabel('付款方式', { exact: true })).toHaveCount(0);
  await modal.getByRole('button', { name: '重新提交核实', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const unpaid = (await api.request('/api/state')).body.payload.costs.find(item => item.id === 'reject-resubmit-0');
  expect(unpaid.paymentStatus).toBe('unpaid');
  if (installments) {
    expect(unpaid.paymentRecords).toHaveLength(1);
    expect(unpaid.paymentRecords[0]).toMatchObject({ id: 'other-payment', amount: 5, paymentReview: { status: 'pending', accountId: fundsAccountId } });
  } else expect(unpaid.paymentRecords).toEqual([]);
  expect((await api.request('/api/funds/history')).body.pending.some(item => item.sourceId === 'cost:rejected-payment')).toBe(false);
});
}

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

test('总览未设置付款状态金额跳转并保留日期筛选', async ({ page }) => {
  const state = (await api.request('/api/state')).body;
  state.payload.costs.push(...[
    { id: 'unknown-cost-target', amount: 1073, createdAt: '2026-11-16T00:00:00.000Z' },
    { id: 'unknown-cost-outside', amount: 50, createdAt: '2026-10-01T00:00:00.000Z' },
    { id: 'unknown-cost-paid', amount: 30, createdAt: '2026-11-16T00:00:00.000Z', paymentStatus: 'paid' },
  ].map(cost => ({ clientId: 'client', docId: 'fee', note: cost.id, attachments: [], ...cost })));
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.welcome').getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('开始时间', { exact: true }).fill('2026-11-16');
  await page.getByLabel('结束时间', { exact: true }).fill('2026-11-16');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  const link = page.getByRole('button', { name: '查看未设置付款状态单据', exact: true });
  await expect(link).toHaveText('¥1,073.00');
  await link.click();
  await expect(page.getByLabel('筛选成本付款状态')).toHaveValue('unknown');
  const panel = page.locator('.unpaid-costs-panel');
  await expect(panel.locator('tbody tr')).toHaveCount(1);
  await expect(panel.locator('tbody')).toContainText('unknown-cost-target');
  await expect(panel.getByLabel('客户成本付款统计')).toContainText('¥1,073.00');
  await panel.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.getByLabel('筛选成本付款状态')).toHaveValue('');
  await expect(panel.locator('tbody')).toContainText('unknown-cost-outside');
  await expect(panel.locator('tbody')).toContainText('unknown-cost-paid');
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

test('全站历史返回恢复筛选并支持浏览器前进及刷新', async ({ page }) => {
  await seed('history');
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  const panel = page.locator('.unpaid-costs-panel');
  await panel.getByRole('searchbox').fill('history成本');
  await panel.getByLabel('筛选成本付款状态').selectOption('unpaid');
  await panel.locator('.dashboard-pagination select').selectOption('20');
  const row = panel.locator('tbody tr').filter({ has: page.getByLabel('选择成本history-2', { exact: true }) });
  await row.getByRole('button', { name: /成本history-2.*付款/ }).click();
  const recordModal = page.locator('.modal');
  await expect(recordModal.getByLabel('已有付款记录')).toBeVisible();
  await recordModal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(panel.getByRole('searchbox')).toHaveValue('history成本');
  await expect(panel.getByLabel('筛选成本付款状态')).toHaveValue('unpaid');
  await expect(panel.locator('.dashboard-pagination select')).toHaveValue('20');
  await expect(panel.locator('tbody tr')).toHaveCount(3);
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await page.goForward();
  await expect(panel.getByRole('searchbox')).toHaveValue('history成本');
  await expect(panel.getByLabel('筛选成本付款状态')).toHaveValue('unpaid');
  await reloadAndWaitForApp(page);
  await expect(panel.getByRole('searchbox')).toHaveValue('history成本');
  await expect(panel.getByLabel('筛选成本付款状态')).toHaveValue('unpaid');
  const overview = sidebar.getByRole('button', { name: '总览', exact: true });
  if (await overview.getAttribute('aria-expanded') !== 'true') await overview.click();
  await sidebar.getByRole('button', { name: '客户利润分析', exact: true }).click();
  await expect(page.locator('.topbar h2')).toHaveText('客户利润分析');
  await expect(page.getByRole('button', { name: '前进下一页', exact: true })).toBeDisabled();
});

test('历史返回保护未保存付款表单且移动端入口不溢出', async ({ page }) => {
  await seed('guard');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.getByRole('button', { name: '打开菜单', exact: true }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  const panel = page.locator('.unpaid-costs-panel');
  await panel.getByRole('searchbox').fill('guard成本');
  await panel.getByRole('button', { name: '登记成本guard-0付款', exact: true }).click();
  await page.locator('.modal').getByLabel('本次付款金额').fill('9');
  page.once('dialog', async dialog => { expect(dialog.message()).toContain('请先保存或关闭当前表单'); await dialog.accept(); });
  await page.goBack();
  await expect(page.locator('.modal').getByLabel('本次付款金额')).toHaveValue('9');
  await page.locator('.modal').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('.topbar h2')).toHaveText('客户零星付款管理');
  const controls = await page.locator('.page-history-controls').boundingBox();
  expect(controls!.x).toBeGreaterThanOrEqual(0);
  expect(controls!.x + controls!.width).toBeLessThanOrEqual(390);
  const title = await page.locator('.topbar h2').boundingBox();
  const account = await page.locator('.topbar .top-actions').boundingBox();
  expect(title!.x + title!.width).toBeLessThanOrEqual(account!.x);
  await page.screenshot({ path: 'test-results/navigation-mobile.png' });
  await page.getByRole('button', { name: '返回上一页', exact: true }).click();
  await expect(page.locator('.topbar h2')).not.toHaveText('客户零星付款管理');
});

test('费用单据链接展开并定位同一单据的指定成本记录', async ({ page }) => {
  await seed('locate');
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  const openPayments = async () => {
    const sidebar = page.locator('.app-sidebar');
    if (!await sidebar.getByRole('button', { name: '客户零星付款管理', exact: true }).isVisible()) {
      await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
    }
    await sidebar.getByRole('button', { name: '客户零星付款管理', exact: true }).click();
    await page.locator('.unpaid-costs-panel').getByRole('searchbox').fill('locate成本');
  };
  for (const [costId, ordinal] of [['locate-2', '2'], ['locate-0', '1']]) {
    await openPayments();
    const row = page.locator('.unpaid-costs-panel tbody tr').filter({ has: page.getByLabel(`选择成本${costId}`, { exact: true }) });
    await row.getByRole('button', { name: 'locate-main-fee', exact: true }).click();
    const target = page.locator(`#cost-record-${costId}`);
    await expect(target).toBeVisible();
    await expect(target).toContainText(`第 ${ordinal} 笔成本`);
    await expect(target).toHaveClass(/cost-record-target/);
    await expect(target).toBeInViewport();
    await expect(page.locator('[id^="cost-record-locate-"]')).toHaveCount(2);
    await expect(page.locator('#cost-record-locate-0')).toBeVisible();
    await expect(page.locator('#cost-record-locate-2')).toBeVisible();
    await expect(page.locator('.cost-record-target')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '收缩locate-main-fee成本明细', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('button', { name: '收缩locate-main-fee成本明细', exact: true }).click();
    await expect(target).toHaveCount(0);
  }
});

test('成本付款汇总随搜索状态和日期筛选更新', async ({ page }) => {
  await seed('summary-filter');
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  const panel = page.locator('.unpaid-costs-panel');
  const amounts = panel.getByLabel('客户成本付款统计').locator('strong');
  await panel.getByRole('searchbox').fill('summary-filter-main-fee');
  await expect(amounts).toHaveText(['¥60.00', '¥0.00', '¥60.00', '¥0.00']);
  await panel.getByLabel('筛选成本付款状态').selectOption('paid');
  await expect(amounts).toHaveText(['¥0.00', '¥0.00', '¥0.00', '¥0.00']);
  await panel.getByLabel('筛选成本付款状态').selectOption('unpaid');
  await expect(amounts).toHaveText(['¥60.00', '¥0.00', '¥60.00', '¥0.00']);
  await panel.getByRole('button', { name: '筛选', exact: true }).click();
  await panel.getByLabel('开始日期', { exact: true }).fill('2099-01-01');
  await panel.getByRole('button', { name: '确定', exact: true }).click();
  await expect(amounts).toHaveText(['¥0.00', '¥0.00', '¥0.00', '¥0.00']);
  await panel.getByRole('button', { name: '清除筛选', exact: true }).click();
  await panel.getByRole('searchbox').fill('summary-filter成本');
  await expect(amounts).toHaveText(['¥90.00', '¥0.00', '¥90.00', '¥0.00']);
});

test('修改和删除付款记录同步余额并阻止过期修改', async () => {
  await seed('change');
  const attachment = await voucher();
  const fundsVersion = async () => (await api.request('/api/funds/accounts')).body.version;
  const command = { operationId: 'change-payment', costIds: ['change-0', 'change-1'], amount: 50, paymentDate: '2026-10-27', attachments: [attachment], funds: { version: await fundsVersion(), method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 5000 }] } };
  const created = await api.request('/api/cost-payments', command);
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  let state = (await api.request('/api/state')).body;
  const original = state.payload.costs.find(cost => cost.id === 'change-0').paymentRecords[0];
  const editFunds = { version: await fundsVersion(), method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 1000 }] };
  const edit = { ...command, operationId: 'change-edit', action: 'edit', paymentId: original.id, expectedUpdatedAt: original.createdAt, reviewVersion: 1, amount: 10, funds: editFunds };
  const edited = await api.request('/api/cost-payments', edit);
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  const stale = await api.request('/api/cost-payments', { ...edit, operationId: 'change-edit-stale', funds: { ...editFunds, version: await fundsVersion() } });
  expect(stale.status, JSON.stringify(stale.body)).toBe(400);
  state = (await api.request('/api/state')).body;
  const changed = state.payload.costs.find(cost => cost.id === 'change-0');
  expect(changed.paymentStatus).toBe('unpaid');
  expect(changed.paymentRecords[0].amount).toBe(10);
  expect(state.payload.costs.find(cost => cost.id === 'change-1').paymentRecords).toHaveLength(0);
  const current = changed.paymentRecords[0];
  const deleted = await api.request('/api/cost-payments', { ...edit, operationId: 'change-delete', action: 'delete', expectedUpdatedAt: current.updatedAt, attachments: [] });
  expect(deleted.status, JSON.stringify(deleted.body)).toBe(400);
  expect(deleted.body.error).toContain('已提交核实的付款不能删除');
  state = (await api.request('/api/state')).body;
  expect(state.payload.costs.find(cost => cost.id === 'change-0').paymentRecords).toHaveLength(1);
  expect(state.payload.costs.find(cost => cost.id === 'change-0').paymentStatus).toBe('unpaid');
});

test('页面登记两次分批付款后自动付清', async ({ page }) => {
  test.setTimeout(120000);
  await seed('installment');
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('yunqiao-ledger-navigation-v1', JSON.stringify({ active: 'clients', selectedId: '', recordTab: 'cost' })));
  await page.reload();
  const panel = page.locator('.unpaid-costs-panel');
  await expect(panel).toHaveCount(0);
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  await reloadAndWaitForApp(page);
  await expect(page.locator('.topbar')).toContainText('客户零星付款管理');
  const toolbar = panel.locator('.panel-head .financial-toolbar');
  await expect(page.locator('#financial-page-tools')).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
  await toolbar.getByRole('button', { name: '筛选', exact: true }).click();
  await toolbar.getByLabel('开始日期', { exact: true }).fill('2099-01-01');
  await toolbar.getByRole('button', { name: '确定', exact: true }).click();
  await expect(panel.locator('tbody tr')).toHaveCount(0);
  await toolbar.getByLabel('筛选成本付款状态').selectOption('paid');
  await toolbar.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(toolbar.getByLabel('筛选成本付款状态')).toHaveValue('');
  await expect(toolbar.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
  await expect(panel.locator('tbody tr')).not.toHaveCount(0);
  await toolbar.getByRole('searchbox').fill('installment成本');
  const row = panel.locator('tbody tr').filter({ has: page.getByLabel('选择成本installment-0', { exact: true }) });
  for (const amount of ['8', '12']) {
    await row.getByRole('button', { name: '登记成本installment-0付款', exact: true }).click();
    const modal = page.locator('.modal');
    const history = modal.getByLabel('已有付款记录');
    await expect(history).toBeVisible();
    if (amount === '8') await expect(history).toContainText('暂无付款记录');
    else {
      await expect(history).toContainText('¥8.00');
      await expect(history.getByRole('link', { name: '付款8.txt' })).toBeVisible();
    }
    await expect(modal.getByLabel('本次付款金额')).toHaveValue(amount === '8' ? '20.00' : '12.00');
    await modal.getByLabel('本次付款金额').fill(amount);
    await modal.getByLabel('付款方式', { exact: true }).selectOption(fundsAccountId);
    await modal.getByLabel('付款凭证', { exact: true }).setInputFiles({ name: `付款${amount}.txt`, mimeType: 'text/plain', buffer: Buffer.from(amount) });
    await modal.getByRole('button', { name: '确认付款', exact: true }).click();
    await expect(modal).not.toBeVisible();
    await expect(row).toContainText(amount === '8' ? '未付 ¥12.00' : '未付 ¥0.00');
  }
  await expect(row.getByRole('button', { name: '登记成本installment-0付款', exact: true })).toHaveCount(0);
  await expect(panel.getByRole('columnheader', { name: '付款记录', exact: true })).toHaveCount(0);
  const state = (await api.request('/api/state')).body;
  expect(state.payload.costs.find(cost => cost.id === 'installment-0').paymentStatus).toBe('paid');
  await row.getByRole('button', { name: '查看成本installment-0付款记录', exact: true }).click();
  const pending = page.locator('.modal').getByLabel('已有付款记录').locator('tbody tr').filter({ hasText: '待核实' });
  await expect(pending).toHaveCount(2);
  // 两行都在待核实态，各带一个同名按钮；逐行断言，避免 strict mode 把两行的按钮当成同一个。
  for (const row of await pending.all()) {
    await expect(row.getByRole('button', { name: '修改付款记录', exact: true })).toBeEnabled();
    await expect(row.getByRole('button', { name: '删除付款记录', exact: true })).toBeDisabled();
  }
  await page.locator('.modal').getByRole('button', { name: '取消', exact: true }).click();
  await expect(row).toContainText('已付 ¥20.00 · 未付 ¥0.00');
  await row.getByRole('button', { name: '查看成本installment-0付款记录', exact: true }).click();
  const history = page.locator('.modal').getByLabel('已有付款记录');
  await expect(history.locator('tbody tr')).toHaveCount(2);
  const verifiedPending = history.locator('tbody tr').filter({ hasText: '待核实' });
  await expect(verifiedPending).toHaveCount(2);
  for (const row of await verifiedPending.all()) await expect(row.getByRole('button', { name: '删除付款记录', exact: true })).toBeDisabled();
  await page.locator('.modal').getByRole('button', { name: '取消', exact: true }).click();
  await expect(row).toContainText('已付 ¥20.00 · 未付 ¥0.00');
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
  const costTotals = page.getByRole('region', { name: '客户零星付款统计', exact: true });
  const stockTotals = page.getByRole('region', { name: '库存价值统计', exact: true });
  const clearDashboardFilters = page.locator('.welcome').getByRole('button', { name: '清除筛选', exact: true });
  await expect(clearDashboardFilters).toHaveCount(0);
  await expect(supplierTotals.locator('strong')).toHaveText(['¥110.00', '¥50.00', '¥60.00']);
  await expect(supplierTotals).toContainText('供应商退货冲抵金额：¥40.00');
  await expect(costTotals.locator('strong')).toHaveText(['¥90.00', '¥8.00', '¥82.00']);
  await expect(stockTotals.locator('strong')).toHaveText(['¥50.00']);
  await page.screenshot({ path: 'test-results/dashboard-finance-desktop.png', fullPage: true });
  await page.locator('.welcome').getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('开始时间', { exact: true }).fill('2026-11-16');
  await page.getByLabel('结束时间', { exact: true }).fill('2026-11-16');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await expect(costTotals.locator('strong')).toHaveText(['¥0.00', '¥0.00', '¥0.00']);
  await expect(supplierTotals.locator('strong')).toHaveText(['¥110.00', '¥50.00', '¥60.00']);
  await expect(stockTotals.locator('strong')).toHaveText(['¥50.00']);
  await page.setViewportSize({ width: 390, height: 844 });
  await stockTotals.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/dashboard-finance-mobile.png', fullPage: true });
  await clearDashboardFilters.click();
  await expect(clearDashboardFilters).toHaveCount(0);
  await expect(costTotals.locator('strong')).toHaveText(['¥90.00', '¥8.00', '¥82.00']);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [label, count] of [['供应商应付总额', 2], ['供应商已付款', 1], ['供应商未付款', 1]] as const) {
    await page.getByRole('button', { name: `查看${label}明细`, exact: true }).click();
    const panel = page.getByRole('region', { name: '供应商采购结算', exact: true });
    await expect(panel.locator('tbody tr')).toHaveCount(count);
    await page.goBack();
    await expect(supplierTotals).toBeVisible();
  }
  for (const [label, count] of [['客户零星应付总额', 3], ['客户零星已付款', 1], ['客户零星未付款', 3]] as const) {
    await page.getByRole('button', { name: `查看${label}明细`, exact: true }).click();
    const panel = page.locator('.unpaid-costs-panel');
    await expect(panel.locator('tbody tr')).toHaveCount(count);
    if (label === '客户零星已付款') await expect(panel.locator('tbody')).toContainText('dashboard-main-fee');
    await page.goBack();
    await expect(costTotals).toBeVisible();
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
  await expect(settlement.locator('tbody tr')).toHaveCount(2);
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

async function seed(prefix: string) {
  const state = (await api.request('/api/state')).body;
  state.payload.clients.push({ ...state.payload.clients[0], id: `${prefix}-client`, company: `${prefix}第二客户` });
  state.payload.records.push({ ...state.payload.records[0], id: `${prefix}-fee`, docId: `${prefix}-fee`, clientId: `${prefix}-client` });
  state.payload.records.push({ ...state.payload.records[0], id: `${prefix}-main-fee`, docId: `${prefix}-main-fee`, clientId: 'client' });
  state.payload.costs.push(...[20, 30, 40].map((amount, i) => ({ id: `${prefix}-${i}`, clientId: i === 1 ? `${prefix}-client` : 'client', docId: i === 1 ? `${prefix}-fee` : `${prefix}-main-fee`, supplier: i === 2 ? '其他供应商' : '旧供应商', reimburser: '测试报销人', costType: '硬件成本', paymentStatus: 'unpaid', amount, note: `${prefix}成本`, createdAt: '2026-10-24T00:00:00.000Z', attachments: [] })));
  const result = await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

test('登记成本付款桌面表格无横向溢出且手机保留滑动', async ({ page }) => {
  test.setTimeout(90000);
  await seed('layout');
  const attachment = await voucher();
  const funds = (await api.request('/api/funds/accounts')).body;
  const payment = await api.request('/api/cost-payments', { operationId: 'layout-payment', costIds: ['layout-0'], amount: 1, paymentDate: '2026-11-25', attachments: [attachment], funds: { version: funds.version, method: '现金', splits: [{ accountId: fundsAccountId, amountMinor: 100 }] } });
  expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  await page.getByRole('button', { name: '登记成本layout-0付款', exact: true }).click();
  const modal = page.locator('.cost-payment-modal');
  await expect(modal.getByRole('table', { name: '付款记录' })).toBeVisible();
  const historyFile = modal.locator('.cost-payment-history-attachments').getByRole('link');
  await expect(historyFile).toBeVisible();
  await expect(historyFile).toHaveText('');
  await expect(historyFile).toHaveAttribute('href', attachment.url);
  await expect(historyFile).toHaveAttribute('target', '_blank');
  const popupPromise = page.waitForEvent('popup');
  await historyFile.click();
  const popup = await popupPromise;
  await popup.waitForLoadState();
  expect(new URL(popup.url()).pathname).toBe(attachment.url);
  await popup.close();
  for (const width of [1440, 1024, 800]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => modal.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect.poll(() => modal.locator('.cost-payment-history-wrap').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  await page.screenshot({ path: 'test-results/cost-payment-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => modal.evaluate(element => element.getBoundingClientRect().width <= 390)).toBe(true);
  await expect.poll(() => modal.locator('.cost-payment-history-wrap').evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/cost-payment-mobile.png' });
});

test('付款凭证立即上传并支持追加预览移除和取消清理', async ({ page }) => {
  test.setTimeout(90000);
  await seed('vouchers');
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  await page.getByRole('button', { name: '登记成本vouchers-0付款', exact: true }).click();
  const modal = page.locator('.cost-payment-modal');
  for (const name of ['first.txt', 'second.txt']) {
    await modal.getByLabel('付款凭证', { exact: true }).setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
    await expect(modal.getByRole('link', { name, exact: true })).toBeVisible();
  }
  const firstUrl = await modal.getByRole('link', { name: 'first.txt', exact: true }).getAttribute('href');
  const secondUrl = await modal.getByRole('link', { name: 'second.txt', exact: true }).getAttribute('href');
  expect(await (await page.request.get(new URL(firstUrl!, page.url()).href)).text()).toBe('first.txt');
  await modal.getByRole('button', { name: '移除付款凭证first.txt', exact: true }).click();
  await expect(modal.getByRole('link', { name: 'first.txt', exact: true })).toHaveCount(0);
  await expect(modal.getByRole('link', { name: 'second.txt', exact: true })).toBeVisible();
  const cleanup = page.waitForResponse(response => response.request().method() === 'DELETE' && response.url().endsWith(`/api/uploads/${secondUrl!.split('/').pop()}`));
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  expect((await cleanup).ok()).toBe(true);
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => (await page.request.get(new URL(secondUrl!, page.url()).href)).status()).toBe(403);
  expect((await api.request('/api/state')).body.payload.costs.find(cost => cost.id === 'vouchers-0').paymentRecords || []).toHaveLength(0);
});

async function voucher() {
  const result = await api.request('/api/uploads', { name: '付款凭证.txt', mime: 'text/plain', dataUrl: `data:text/plain;base64,${Buffer.from('付款凭证').toString('base64')}` });
  expect(result.status).toBe(201);
  return result.body.attachment;
}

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
  // 并发第二笔被资金账户版本校验拦下，走的是 funds 版本冲突的 400（server/cost-payment-review.mjs:47
  // 的 fail 默认 400），不是 state 层的 409；前端 FundsAccounts.tsx:118 把 400 与 409 同等当作冲突处理。
  expect(results.map(result => result.status).sort()).toEqual([200, 400]);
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

test('页面默认展开、同供应商跨客户付款、凭证和客户成本状态同步', async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await seed('browser');
  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('yunqiao-ledger-navigation-v1', JSON.stringify({ active: 'clients', selectedId: '', recordTab: 'cost' })));
  await page.reload();
  const panel = page.locator('.unpaid-costs-panel');
  await expect(panel).toHaveCount(0);
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户零星付款管理', exact: true }).click();
  const toggle = panel.getByRole('button', { name: '客户零星付款管理' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByLabel('客户成本付款统计')).toContainText('总成本');
  const totals = panel.getByLabel('客户成本付款统计');
  await expect(totals.locator(':scope > span')).toHaveCount(4);
  await expect(totals).toContainText('未设置');
  const summaryBounds = await totals.locator(':scope > span').evaluateAll(items => items.map(item => {
    const { y, width } = item.getBoundingClientRect();
    return { y, width };
  }));
  expect(new Set(summaryBounds.map(item => item.y)).size).toBe(1);
  expect(Math.max(...summaryBounds.map(item => item.width)) - Math.min(...summaryBounds.map(item => item.width))).toBeLessThan(1);
  const titleBounds = await toggle.boundingBox();
  const toolbarBounds = await panel.locator('.panel-head .financial-toolbar').boundingBox();
  expect(titleBounds).not.toBeNull();
  expect(toolbarBounds).not.toBeNull();
  expect(toolbarBounds!.x - titleBounds!.x - titleBounds!.width).toBeGreaterThanOrEqual(0);
  // 当前布局标题与工具栏间距实测 144px，上界放宽到 200 仍能拦住工具栏掉到标题下方的塌陷。
  expect(toolbarBounds!.x - titleBounds!.x - titleBounds!.width).toBeLessThan(200);
  await page.screenshot({ path: 'test-results/cost-payment-summary-desktop.png', fullPage: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await panel.getByRole('searchbox').fill('browser成本');
  await expect(panel.locator('tbody tr')).toHaveCount(3);
  await panel.getByLabel('选择成本browser-0', { exact: true }).check();
  await expect(panel.getByLabel('选择成本browser-2', { exact: true })).toBeDisabled();
  await panel.getByLabel('选择成本browser-1', { exact: true }).check();
  await panel.getByRole('button', { name: '合并付款（2）' }).click();
  const modal = page.locator('.modal');
  await expect(modal).toContainText('2 笔');
  await modal.getByLabel('付款日期').fill('');
  await modal.getByRole('button', { name: '确认付款' }).click();
  await expect(modal.getByRole('alert')).toContainText('付款日期');
  await modal.getByLabel('付款日期').fill('2026-10-23');
  await modal.getByLabel('付款方式', { exact: true }).selectOption(fundsAccountId);
  await modal.getByLabel('本次付款金额', { exact: true }).fill('50');
  let uploads = 0;
  page.on('request', request => { if (request.url().endsWith('/api/uploads') && request.method() === 'POST') uploads++; });
  await modal.getByLabel('付款凭证').setInputFiles({ name: '银行回单.txt', mimeType: 'text/plain', buffer: Buffer.from('银行付款50元') });
  const commands: unknown[] = [];
  const ledgerBefore = await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`);
  expect(ledgerBefore.status).toBe(200);
  const previousEntryIds = new Set(ledgerBefore.body.entries.map((entry: { id: string }) => entry.id));
  await page.route('**/api/cost-payments', async route => {
    commands.push(route.request().postDataJSON());
    if (commands.length === 1) {
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '确认付款' }).click();
  await expect(modal.getByRole('status')).toContainText('结果尚未确认');
  await expect(modal.getByRole('button', { name: '取消', exact: true })).toBeDisabled();
  await expect(modal.getByLabel('本次付款金额')).toBeDisabled();
  expect((await api.request('/api/state')).body.payload.costs.find(cost => cost.id === 'browser-0').paymentStatus).toBe('paid');
  await reloadAndWaitForApp(page);
  await expect(modal.getByRole('button', { name: '重试原付款请求' })).toBeVisible();
  await expect(modal.getByLabel('付款方式', { exact: true })).toBeDisabled();
  await modal.getByRole('button', { name: '重试原付款请求' }).click();
  await expect(modal).not.toBeVisible();
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  expect(uploads).toBe(1);
  const ledger = await api.request(`/api/funds/ledger?accountId=${fundsAccountId}`);
  expect(ledger.status).toBe(200);
  // 付款登记只落业务账与账户归属，入账由「资金核实」负责（见 inventory-actual-funds.spec.ts 的
  // 「登记后不该弹资金收付」断言），所以重试成功也不该新增账本分录。
  const newEntries = ledger.body.entries.filter((entry: { id: string }) => !previousEntryIds.has(entry.id));
  expect(newEntries).toHaveLength(0);
  await panel.getByRole('searchbox').fill('browser成本');
  await expect(panel.locator('tbody tr')).toHaveCount(3);
  await panel.getByLabel('筛选成本付款状态').selectOption('paid');
  await expect(panel.locator('tbody tr')).toHaveCount(2);
  await panel.getByRole('button', { name: '查看成本browser-0付款记录', exact: true }).click();
  await expect(modal.getByLabel('已有付款记录')).toContainText('2026-10-23');
  await expect(modal.getByRole('link', { name: '银行回单.txt' })).toHaveCount(1);
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('cost-payments-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('cost-payments-mobile.png'), fullPage: true });
  await panel.getByLabel('筛选成本付款状态').selectOption('unpaid');
  await panel.getByRole('button', { name: '登记成本browser-2付款' }).click();
  await expect(modal).toBeVisible();
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await modal.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await modal.getByRole('button', { name: '取消', exact: true }).scrollIntoViewIfNeeded();
    await expect(modal.getByRole('button', { name: '取消', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`cost-payment-modal-mobile-${width}.png`), fullPage: true });
  }
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await reloadAndWaitForApp(page);
  await expect(page.locator('.unpaid-costs-panel .panel-collapse-head')).toHaveAttribute('aria-expanded', 'true');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.locator('.cost-record-summary').filter({ hasText: 'browser-main-fee' }).getByRole('button', { name: /展开.*成本明细/ }).click();
  const row = page.locator('.cost-record-row').filter({ hasText: 'browser成本' });
  await expect(row).toHaveCount(2);
  await expect(row.filter({ hasText: '已付款' })).toHaveCount(1);
  const group = page.locator('.cost-record-group').filter({ has: page.locator('.cost-record-summary').filter({ hasText: 'browser-main-fee' }) });
  const summary = group.locator('.cost-record-summary');
  await expect(summary).toContainText('共 2 笔成本');
  await expect(summary).toContainText('¥60.00');
  await summary.getByRole('button', { name: /收缩.*成本明细/ }).click();
  await expect(row).toHaveCount(0);
  await expect(summary).toBeVisible();
  await expect(summary.getByRole('button', { name: /添加成本费用/ })).toHaveCount(1);
  await summary.getByRole('button', { name: /展开.*成本明细/ }).click();
  await expect(row).toHaveCount(2);
  const paymentRow = page.locator('.cost-payment-record-row[data-cost-id="browser-0"]');
  await expect(paymentRow).toHaveCount(0);
  const state = (await api.request('/api/state')).body;
  expect(state.payload.costs.find(cost => cost.id === 'browser-0').paymentStatus).toBe('paid');
  expect(state.payload.costs.find(cost => cost.id === 'browser-1').paymentRecords[0].totalAmount).toBe(50);
});

test('展开的成本子行计入每页条数并在超过一页后分页续接', async ({ page }) => {
  test.setTimeout(120000);
  // fixture 自带 fee 单据，再加一张 12 笔成本的 paging-fee：折叠时 2 条汇总；展开后 2 汇总 + 12 成本 = 14 条，按默认每页 10 条分 2 页。
  const state = (await api.request('/api/state')).body;
  state.payload.records.push({ ...state.payload.records[0], id: 'paging-fee', docId: 'paging-fee', clientId: 'client', feeType: '分页费用' });
  state.payload.costs.push(...Array.from({ length: 12 }, (_, index) => ({
    id: `paging-${index}`, clientId: 'client', docId: 'paging-fee', supplier: '旧供应商', reimburser: '测试报销人', costType: '硬件成本', paymentStatus: 'unpaid', amount: 10 + index,
    note: `paging成本${index}`, createdAt: `2026-10-24T00:00:${String(index).padStart(2, '0')}.000Z`, attachments: [],
  })));
  const saved = await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);

  await page.goto('http://127.0.0.1:5199');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  const table = page.locator('.cost-records-table');
  const pager = page.locator('.cost-record-pagination .dashboard-pagination');
  await expect(table.locator('.cost-record-summary')).toHaveCount(2);
  await expect(table.locator('.cost-record-row')).toHaveCount(0);
  await expect(pager).toContainText('共 2 条');

  await page.getByRole('button', { name: '展开paging-fee成本明细', exact: true }).click();
  await expect(table.locator('.cost-record-group.is-expanded')).toHaveCount(1);
  await expect(table.locator('.cost-record-summary')).toHaveCount(2);
  await expect(table.locator('.cost-record-row')).toHaveCount(8);
  await expect(pager).toContainText('共 14 条');
  await expect(pager.locator('.dashboard-page-numbers button')).toHaveCount(2);
  await expect(table.locator('.cost-record-row').first()).toContainText('第 1 笔成本');

  await pager.locator('.dashboard-page-numbers button', { hasText: '2' }).click();
  await expect(table.locator('.cost-record-summary')).toHaveCount(0);
  await expect(table.locator('.cost-record-row')).toHaveCount(4);
  await expect(table.locator('.cost-record-group.is-continued')).toHaveCount(1);
  await expect(table.locator('.cost-record-row').first()).toContainText('第 9 笔成本');

  await pager.locator('.dashboard-page-numbers button', { hasText: '1' }).click();
  await expect(table.locator('.cost-record-summary')).toHaveCount(2);
  await expect(table.locator('.cost-record-row')).toHaveCount(8);
  await page.getByRole('button', { name: '收缩paging-fee成本明细', exact: true }).click();
  await expect(table.locator('.cost-record-row')).toHaveCount(0);
  await expect(table.locator('.cost-record-group.is-expanded')).toHaveCount(0);
  await expect(pager).toContainText('共 2 条');
});
