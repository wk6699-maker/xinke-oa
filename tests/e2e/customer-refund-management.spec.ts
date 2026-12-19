import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let refundAccountId: string;
let smallAccountId: string;
test.beforeAll(async () => {
  api = await inventoryFixture(18869);
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'refund-cash-account', version: 1, data: { name: '退款现金账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  refundAccountId = account.body.result.account.id;
  const fundsVersion = (await api.request('/api/funds/accounts')).body.version;
  // 余额只有 50 元的小额账户：用于验证登记即入账时余额不足会被拒绝。
  const small = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'refund-small-account', version: fundsVersion, data: { name: '退款零钱账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 5000, enabled: true, grants: [] } });
  expect(small.status, JSON.stringify(small.body)).toBe(200);
  smallAccountId = small.body.result.account.id;
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5209', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5209')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('customer refund posts to the funds ledger immediately and cannot be edited or deleted', async ({ page }, testInfo) => {
  // 票 03：客户退款登记保存即入账，不再有「待核实」状态与核实、驳回、撤销核实动作。
  test.setTimeout(180000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const confirm = async (data: unknown) => {
    const draft = await command('document.save', { date: '2026-11-15', ...(data as object) });
    return command('document.confirm', { id: draft.id, version: draft.version });
  };
  const product = await command('product.save', { name: '退款商品', unit: '台' });
  await confirm({ kind: 'opening', lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] });
  const sale = await confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
  await confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5209');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户退款管理', exact: true }).click();
  const panel = page.getByRole('region', { name: '客户退款记录', exact: true });
  // 三层结构：卡片头签行（标题 + 工具条）→ 独立页签行 → 页签内容。
  const header = page.locator('section.inventory-page[aria-label="退款管理"] > .financial-record-panel > .supplier-accounting-header');
  await expect(header.getByRole('heading', { name: '退款管理', exact: true })).toBeVisible();
  await expect(header.getByRole('toolbar', { name: '客户退款筛选' })).toBeVisible();
  await expect(panel.locator('.supplier-accounting-header')).toHaveCount(0);
  await expect(panel.locator('.inventory-statistics')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/customer-refunds-layout-desktop.png', fullPage: true });
  await page.getByRole('button', { name: '退款明细', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '客户退款明细' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('待退款：150.00');
  // 页面登记退款：选了资金账户，保存后立即入账。
  await dialog.getByRole('button', { name: '登记客户退款', exact: true }).click();
  await dialog.getByLabel('退款金额').fill('40');
  await dialog.getByLabel('退款日期').fill('2026-11-15');
  await dialog.getByLabel('退款方式', { exact: true }).selectOption(refundAccountId);
  await dialog.getByLabel('退款附件', { exact: true }).setInputFiles({ name: 'refund-proof.txt', mimeType: 'text/plain', buffer: Buffer.from('refund fixture proof') });
  await expect(dialog.getByRole('link', { name: 'refund-proof.txt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(dialog).toContainText('已退款·已入账');
  await expect(dialog).not.toContainText('待核实');
  await expect(dialog).toContainText('待退款：110.00');
  // 已入账退款没有「修改退款 / 删除退款」入口——改删要等票 06 的作废补记机制。
  await expect(dialog.getByRole('button', { name: '修改退款', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '删除退款', exact: true })).toHaveCount(0);
  const view = (await api.request('/api/customer-refunds')).body;
  const refund = view.refunds.find((item: { amount: number }) => item.amount === 40);
  expect(refund).toMatchObject({ amount: 40, fundsPosted: true });
  const ledger = (await api.request(`/api/funds/ledger?accountId=${refundAccountId}`)).body;
  expect(ledger.entries).toHaveLength(1);
  expect(ledger.closingMinor).toBe(96000);
  // 登记即入账的来源不再进入资金核实的待核实列表。
  expect((await api.request('/api/funds/history')).body.pending.some((item: { sourceType: string }) => item.sourceType === 'customerRefund')).toBe(false);
  await page.screenshot({ path: 'test-results/customer-refunds-desktop.png', fullPage: true });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/customer-refunds-layout-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.reload();
  await page.getByRole('button', { name: '退款明细', exact: true }).click();
  await expect(dialog).toContainText('已退款·已入账');
  await expect(dialog).toContainText('待退款：110.00');
  await expect(dialog.getByRole('button', { name: '删除退款', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: 'test-results/customer-refunds-mobile.png', fullPage: true });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  // 已入账退款不能直接删除：服务端拒绝，业务账、镜像与分录都保持不变。
  const rejectedDelete = await api.command({ type: 'refund.delete', data: { id: refund.id, version: refund.version } });
  expect(rejectedDelete.status).toBe(400);
  expect(rejectedDelete.body.error).toContain('先撤销核实');
  expect((await api.request('/api/inventory')).body.refunds.find((item: { id: string }) => item.id === refund.id)).toBeDefined();
  expect((await api.request('/api/state')).body.payload.payments.filter((item: { inventoryRefund?: boolean }) => item.inventoryRefund)).toHaveLength(1);
  expect((await api.request(`/api/funds/ledger?accountId=${refundAccountId}`)).body.closingMinor).toBe(96000);
  await page.screenshot({ path: testInfo.outputPath('refund-posted.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('customer refund rejects missing attachments and insufficient balance before posting', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:5209');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户退款管理', exact: true }).click();
  await page.getByRole('button', { name: '退款明细', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '客户退款明细' });
  const before = (await api.request('/api/customer-refunds')).body.refunds.length;
  await dialog.getByRole('button', { name: '登记客户退款', exact: true }).click();
  await dialog.getByLabel('退款金额').fill('60');
  await dialog.getByLabel('退款日期').fill('2026-11-16');
  await dialog.getByLabel('退款方式', { exact: true }).selectOption(smallAccountId);
  await dialog.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('请上传退款附件');
  await dialog.getByLabel('退款附件', { exact: true }).setInputFiles({ name: 'small-refund.txt', mimeType: 'text/plain', buffer: Buffer.from('small refund proof') });
  await expect(dialog.getByRole('link', { name: 'small-refund.txt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('账户余额不足');
  // 被拒绝的登记不落业务账、不产生分录，余额保持原样。
  expect((await api.request('/api/customer-refunds')).body.refunds.length).toBe(before);
  expect((await api.request(`/api/funds/ledger?accountId=${smallAccountId}`)).body.entries).toHaveLength(0);
  // 换回余额充足的账户后保存成功，立即出现在账户流水里。
  await dialog.getByLabel('退款方式', { exact: true }).selectOption(refundAccountId);
  await dialog.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(dialog).toContainText('已退款·已入账');
  await expect(dialog).toContainText('待退款：50.00');
  const ledger = (await api.request(`/api/funds/ledger?accountId=${refundAccountId}`)).body;
  expect(ledger.entries).toHaveLength(2);
  expect(ledger.closingMinor).toBe(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: 'test-results/customer-refunds-guards-mobile.png', fullPage: true });
});
