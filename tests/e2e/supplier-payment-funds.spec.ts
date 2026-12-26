import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { reloadAndWaitForApp } from './support/app-ready';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19409);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5228', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5228')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
    }
  const warmup = await browser.newPage();
  try { await warmup.goto('http://127.0.0.1:5228'); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('purchase payment retains its original request after a lost response and mobile refresh', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-purchase-account', version: 1, data: { name: 'Browser purchase cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const product = await api.command({ type: 'product.save', data: { name: 'Browser purchase product', unit: 'piece' } });
  expect(product.status).toBe(200);
  const supplier = await api.command({ type: 'supplier.save', data: { name: 'Browser purchase supplier' } });
  expect(supplier.status).toBe(200);
  const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '60', supplierPaymentStatus: 'onAccount' }] } });
  expect(draft.status).toBe(200);
  const purchase = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
  expect(purchase.status).toBe(200);
  await page.goto('http://127.0.0.1:5228');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '上下游付款管理', exact: true }).click();
  const row = page.locator('tr').filter({ hasText: purchase.body.result.id });
  await row.getByRole('button', { name: '付款明细', exact: true }).click();
  await page.getByRole('dialog', { name: '付款明细', exact: true }).getByRole('button', { name: '登记付款', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '登记采购付款', exact: true });
  await modal.getByLabel('本次付款金额', { exact: true }).fill('60');
  await modal.getByLabel('付款日期', { exact: true }).fill('2026-11-02');
  await modal.getByLabel('付款方式', { exact: true }).selectOption(account.body.result.account.id);
  let uploads = 0;
  page.on('request', request => { if (request.url().endsWith('/api/uploads')) uploads++; });
  await modal.getByLabel('付款附件', { exact: true }).setInputFiles({ name: 'purchase-proof.txt', mimeType: 'text/plain', buffer: Buffer.from('purchase payment proof') });
  await expect(modal.getByRole('link', { name: 'purchase-proof.txt', exact: true })).toBeVisible();
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await modal.getByRole('button', { name: '登记付款', exact: true }).scrollIntoViewIfNeeded();
    await expect(modal.getByRole('button', { name: '登记付款', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`purchase-payment-${width}.png`), fullPage: true });
  }
  const requests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'supplierPayment.add') return route.continue();
    requests.push(command);
    if (requests.length === 1) {
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '登记付款', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重试原付款', exact: true })).toBeVisible();
  await expect(modal.getByRole('button', { name: '关闭采购付款', exact: true })).toBeDisabled();
  await expect(modal.getByLabel('本次付款金额', { exact: true })).toBeDisabled();
  await reloadAndWaitForApp(page);
  await expect(modal.getByRole('button', { name: '重试原付款', exact: true })).toBeVisible();
  await expect(modal.getByLabel('本次付款金额', { exact: true })).toHaveValue('60');
  await modal.getByRole('button', { name: '重试原付款', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(uploads).toBe(1);
  const inventory = (await api.request('/api/inventory')).body;
  const saved = inventory.documents.find(item => item.id === purchase.body.result.id);
  expect(saved.supplierPayments).toHaveLength(1);
  expect(saved.supplierPaidAmount).toBe(60);
  const ledger = (await api.request(`/api/funds/ledger?accountId=${account.body.result.account.id}`)).body;
  // 票 03：上下游付款登记保存即入账，不再有待核实环节。
  expect(ledger.entries).toHaveLength(1);
  expect(ledger.closingMinor).toBe(4000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('purchase-payment-posted.png'), fullPage: true });
});

// 票 20：附件是采购付款的必填项（服务端 paymentAttachments 拒绝空附件）。提交前先给出
// 「请上传付款附件」，不要复用「未确认采购付款恢复信息异常」这类恢复记录文案，也不要发请求。
test('missing payment attachment reports the upload requirement before sending', async ({ page }) => {
  test.setTimeout(120000);
  const ledgerAccounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-attachment-account', version: ledgerAccounts.version, data: { name: 'Browser attachment cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const product = await api.command({ type: 'product.save', data: { name: 'Browser attachment product', unit: 'piece' } });
  expect(product.status).toBe(200);
  const supplier = await api.command({ type: 'supplier.save', data: { name: 'Browser attachment supplier' } });
  expect(supplier.status).toBe(200);
  const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-03', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '10', supplierPaymentStatus: 'onAccount' }] } });
  expect(draft.status).toBe(200);
  const purchase = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
  expect(purchase.status).toBe(200);
  await page.goto('http://127.0.0.1:5228');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '上下游付款管理', exact: true }).click();
  const row = page.locator('tr').filter({ hasText: purchase.body.result.id });
  await row.getByRole('button', { name: '付款明细', exact: true }).click();
  await page.getByRole('dialog', { name: '付款明细', exact: true }).getByRole('button', { name: '登记付款', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '登记采购付款', exact: true });
  await modal.getByLabel('本次付款金额', { exact: true }).fill('10');
  await modal.getByLabel('付款日期', { exact: true }).fill('2026-11-03');
  await modal.getByLabel('付款方式', { exact: true }).selectOption(account.body.result.account.id);
  const commands: unknown[] = [];
  page.on('request', request => { if (request.url().includes('/api/inventory/commands')) commands.push(request.postDataJSON()); });
  await modal.getByRole('button', { name: '登记付款', exact: true }).click();
  await expect(modal.getByRole('alert')).toHaveText('请上传付款附件');
  await page.waitForTimeout(600);
  expect(commands).toHaveLength(0);
  await modal.getByLabel('付款附件', { exact: true }).setInputFiles({ name: 'attachment-proof.txt', mimeType: 'text/plain', buffer: Buffer.from('payment proof') });
  await expect(modal.getByRole('link', { name: 'attachment-proof.txt', exact: true })).toBeVisible();
  await expect(modal.getByRole('alert')).toHaveCount(0);
  await modal.getByRole('button', { name: '登记付款', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const inventory = (await api.request('/api/inventory')).body;
  const saved = inventory.documents.find((item: { id: string }) => item.id === purchase.body.result.id);
  expect(saved.supplierPayments).toHaveLength(1);
  expect(saved.supplierPaidAmount).toBe(10);
});
