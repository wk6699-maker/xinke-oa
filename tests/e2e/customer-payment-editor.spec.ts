import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18979, { strictPort: true });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5197', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: 'http://127.0.0.1:18979' } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5197')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Fixture preview failed');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('editing a receipt prefills the clicked document and amount', async ({ page }) => {
  test.setTimeout(120000);
  const state = (await api.request('/api/state')).body;
  state.payload.records.push({ ...state.payload.records[0], id: 'other-fee', docId: '202611190002', fee: 10000 });
  state.payload.payments = [
    { id: 'first-payment', clientId: 'client', docId: 'fee', paymentDate: '2026-11-19', expectedPaymentDate: '2026-11-29', method: '银行转账', amount: 100, note: 'First receipt', attachments: [] },
    { id: 'clicked-payment', clientId: 'client', docId: '202611190002', paymentDate: '2026-11-24', expectedPaymentDate: '2026-11-29', method: '银行转账', amount: 3000, note: 'Clicked receipt', attachments: [] },
  ];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await page.goto('http://127.0.0.1:5197');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  await page.locator('.payment-detail-grid').filter({ hasText: 'Clicked receipt' }).getByRole('button', { name: '修改回款', exact: true }).click();
  const modal = page.locator('.payment-editor');
  await expect(modal.getByLabel('备注信息')).toHaveValue('Clicked receipt');
  await expect(modal.getByLabel('欠款单据ID')).toHaveValue('202611190002');
  await expect(modal.getByLabel('收款金额（元）')).toHaveValue('3000');
  await expect(modal.getByLabel('收款时间')).toHaveValue('2026-11-24');
});

test('unconfirmed receipt can close, reopen, attach a receipt and save the original payment', async ({ page }) => {
  test.setTimeout(120000);
  const payment = { id: 'recovery-edit', clientId: 'client', docId: 'fee', paymentDate: '2026-11-24', expectedPaymentDate: '2026-11-29', method: '银行转账', amount: 300, note: 'Recovery fixture', attachments: [] };
  const state = (await api.request('/api/state')).body;
  state.payload.payments = [{ ...payment, note: 'Before edit' }];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await page.addInitScript(payment => {
    localStorage.setItem('yunqiao-unconfirmed-payment:admin', JSON.stringify({ version: 1, userId: 'admin', payment, editing: true }));
  }, payment);
  await page.goto('http://127.0.0.1:5197', { timeout: 90000 });
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const modal = page.locator('.payment-editor');
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('yunqiao-unconfirmed-payment:admin'))).toBeTruthy();
  await page.getByRole('button', { name: '修改回款', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.getByRole('button', { name: '处理未确认回款', exact: true }).click();
  await expect(modal).toBeVisible();
  const debtOption = modal.getByLabel('欠款单据ID').locator('option:checked');
  await expect(debtOption).toContainText('欠款 ¥700.00');
  await modal.getByLabel('收款金额（元）').fill('400');
  await expect(debtOption).toContainText('欠款 ¥600.00');
  await modal.getByLabel('收款金额（元）').fill('');
  await expect(debtOption).toContainText('欠款 ¥1,000.00');
  await modal.getByLabel('收款金额（元）').fill('1200');
  await expect(debtOption).toContainText('欠款 ¥0.00');
  await modal.getByLabel('收款金额（元）').fill('300');
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.getByRole('button', { name: '处理未确认回款', exact: true }).click();
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.getByRole('button', { name: '处理未确认回款', exact: true }).click();
  // 产品文案是「回款凭证选填，选中后立即上传」（src/App.tsx 的 payment editor note），
  // 未确认回款没有凭证必填校验（见票 #16 的 A 路线裁决）。先传附件再保存，
  // 覆盖「带附件保存未确认回款」这条真实路径，而不是旧的「无凭证被拦」。
  await modal.locator('input[type="file"]').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('receipt fixture') });
  await expect(modal.getByRole('link', { name: 'receipt.txt', exact: true })).toBeVisible();
  await modal.getByRole('button', { name: '保存回款', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const saved = (await api.request('/api/state')).body.payload.payments;
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ id: payment.id, amount: 300 });
  expect(saved[0].attachments).toHaveLength(1);
});
