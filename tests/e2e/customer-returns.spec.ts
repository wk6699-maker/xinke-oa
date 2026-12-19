import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeEach(async () => {
  api = await inventoryFixture(18872);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5198', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5198')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterEach(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('客户收款提醒显示超过十天及未设置日期的待收款，排除已结清销售', async ({ page }) => {
  test.setTimeout(90000);
  const command = async (type: string, data: object) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const confirm = (doc: { id: string; version: number }) => command('document.confirm', { id: doc.id, version: doc.version });
  const a = await command('product.save', { name: '提醒已付商品', unit: '台' });
  const b = await command('product.save', { name: '提醒未付商品', unit: '台' });
  await confirm(await command('document.save', { kind: 'opening', date: '2026-11-07', lines: [a, b].map(item => ({ productId: item.id, quantity: '1', unitPrice: '10' })) }));
  await confirm(await command('document.save', { kind: 'dispatch', mode: 'sale', date: '2026-11-07', clientId: 'client', employee: '经理', lines: [
    { productId: a.id, quantity: '1', unitPrice: '600', paymentStatus: 'paid', paymentMethod: '银行转账' },
    { productId: b.id, quantity: '1', unitPrice: '200', paymentStatus: 'unpaid', expectedPaymentDate: '2099-11-26' },
  ] }));
  await page.goto('http://127.0.0.1:5198');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  const sidebar = page.locator('.app-sidebar');
  const overview = sidebar.getByRole('button', { name: '总览', exact: true });
  if (await overview.getAttribute('aria-expanded') !== 'true') await overview.click();
  await sidebar.getByRole('button', { name: '客户收款提醒', exact: true }).click();
  const cards = page.locator('.dashboard-reminder-card');
  await expect(cards.filter({ hasText: '2099-11-26' })).toContainText('¥200.00');
  await expect(cards.filter({ hasText: '预计支付 待定' })).toContainText('¥1,000.00');
});

test('客户退货草稿可修改应退金额并重新打开', async ({ page }) => {
  test.setTimeout(90000);
  const command = async (type: string, data: object) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: '可编辑退款商品', unit: '台' });
  const save = (data: object) => command('document.save', { date: '2026-11-07', ...data });
  const confirm = (doc: { id: string; version: number }) => command('document.confirm', { id: doc.id, version: doc.version });
  await confirm(await save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] }));
  const sale = await confirm(await save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '800', paymentStatus: 'paid', paymentMethod: '现金' }] }));
  await save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
  await page.goto('http://127.0.0.1:5198');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '退货管理', exact: true }).click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel('应退金额', { exact: true }).fill('600');
  await page.getByRole('button', { name: '保存草稿' }).click();
  await expect(page.getByLabel('应退金额', { exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByLabel('应退金额', { exact: true })).toHaveValue('600');
});

test('客户费用展开退货，跳转退货单并登记退款同步待退余额', async ({ page }) => {
  test.setTimeout(90000);
  const command = async (type: string, data: object) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const confirm = (doc: { id: string; version: number }) => command('document.confirm', { id: doc.id, version: doc.version });
  const save = (data: object) => command('document.save', { date: '2026-11-03', ...data });
  const product = await command('product.save', { name: '退货验收商品', unit: '台' });
  await confirm(await save({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] }));
  const sale = await confirm(await save({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] }));
  const returned = await confirm(await save({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] }));
  const accounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'return-test-cash', version: accounts.version, data: { name: 'Return test cash', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  await page.goto('http://127.0.0.1:5198');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  const row = page.locator('.fee-record-grid').filter({ hasText: sale.feeDocId });
  await expect(row).not.toContainText('已全额退货');
  await expect(row.locator('.fee-return-amount strong')).toHaveText('¥150.00');
  await expect(row).toContainText('待退款');
  await expect(row.locator('.fee-refund-pending strong')).toHaveCSS('color', 'rgb(220, 38, 38)');
  await expect(row.locator('.fee-refund-pending small')).toHaveCSS('color', 'rgb(220, 38, 38)');
  await expect(row.locator('.fee-money-cell').last().locator('strong')).toHaveText('¥150.00');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await row.getByRole('button', { name: '展开退货记录' }).click();
    await expect(page.locator('.fee-return-records')).toContainText(returned.id);
    await expect(page.locator('.fee-return-records')).toContainText('已冲减应收');
    await expect(page.locator('.fee-return-summary')).toContainText('原金额');
    await expect(page.locator('.fee-return-summary')).toContainText('当前应收');
    await page.screenshot({ path: `test-results/customer-return-style-${width}.png`, fullPage: true });
    await row.getByRole('button', { name: '收起退货记录' }).click();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await row.getByRole('button', { name: '展开退货记录' }).click();
  await page.screenshot({ path: 'test-results/customer-returns-desktop.png', fullPage: true });
  await page.getByRole('button', { name: returned.id, exact: true }).click();
  await expect(page.locator('.inventory-page')).toBeVisible();
  const returnDetail = page.getByRole('dialog', { name: '单据详情', exact: true });
  if (await returnDetail.count()) await returnDetail.locator('header button[aria-label="关闭"]').click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户退款管理', exact: true }).click();
  await page.getByRole('button', { name: '登记客户退款', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '客户退款明细', exact: true });
  await expect(modal).toContainText('待退款：150.00');
  // 退款在保存那一刻即记账，表单里的「退款方式」就是资金账户下拉，选账户即可，没有后续的「确认资金收付」步骤。
  await modal.getByLabel('退款方式', { exact: true }).selectOption(account.body.result.account.id);
  await modal.getByLabel('退款金额', { exact: true }).fill('50');
  await modal.locator('input[type="file"]').setInputFiles({ name: 'refund.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=', 'base64') });
  await expect(modal.getByRole('link', { name: 'refund.png' })).toBeVisible();
  await modal.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(modal).toContainText('待退款：100.00');
  await expect(modal.getByRole('link', { name: 'refund.png' })).toBeVisible();
  await modal.getByRole('button', { name: '登记客户退款', exact: true }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(modal.getByRole('button', { name: '保存退款', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: `test-results/customer-refund-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await modal.getByLabel('退款方式', { exact: true }).selectOption(account.body.result.account.id);
  // 新开一张退款表单，附件同样是必填（CustomerRefundManagement.tsx:154），第二笔也要单独上传。
  await modal.locator('input[type="file"]').setInputFiles({ name: 'refund2.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=', 'base64') });
  await expect(modal.getByRole('link', { name: 'refund2.png' })).toBeVisible();
  await modal.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(modal).toContainText('待退款：0.00');
  const state = (await api.request('/api/state')).body.payload;
  expect(state.payments.filter(item => item.docId === sale.feeDocId).reduce((sum, item) => sum + item.amount, 0)).toBe(0);
  expect((await api.request('/api/inventory')).body.settlements.find(item => item.docId === sale.feeDocId).refundable).toBe(0);
  await expect(modal.locator('tbody tr')).toHaveCount(2);
  // 票 03：客户退款登记保存即入账，两笔都显示「已退款·已入账」，不再提供修改或删除。
  await expect(modal.locator('tbody tr').filter({ hasText: '已退款·已入账' })).toHaveCount(2);
  await expect(modal.getByRole('button', { name: '删除退款', exact: true })).toHaveCount(0);
  await expect(modal.getByRole('button', { name: '修改退款', exact: true })).toHaveCount(0);
  const ledger = (await api.request(`/api/funds/ledger?accountId=${account.body.result.account.id}`)).body;
  expect(ledger.entries).toHaveLength(2);
  // 期初 100000（1000.00），两笔退款 50.00 + 100.00 均登记即入账。
  expect(ledger.closingMinor).toBe(85000);
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: '退款明细', exact: true }).click();
  await expect(modal.locator('tbody tr')).toHaveCount(2);
  await expect(modal).toContainText('待退款：0.00');
  const final = (await api.request('/api/inventory')).body;
  expect(final.settlements.find(item => item.docId === sale.feeDocId)).toMatchObject({ collected: 150, refunded: 150, refundable: 0 });
  expect(final.documents.find(item => item.id === returned.id).refundStatus).toBe('refunded');
});
