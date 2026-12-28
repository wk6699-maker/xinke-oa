import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 17：登记成本付款窗口的界面行为——
 * 居中弹出且无背景遮罩；删除记录用界面内确认窗口（不再用浏览器原生 confirm）；
 * 删除完成后登记成本付款窗口不关闭，可继续在同一窗口登记付款。
 */

const APP = 'http://127.0.0.1:5390';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';

const cost = {
  id: 'dialog-cost-open', docId: 'fee', clientId: 'client', supplier: '旧上下游', reimburser: '测试报销人',
  costType: '硬件成本', amount: 100, paymentStatus: 'unpaid', note: '弹窗行为用例用成本', createdAt: '2026-12-01T00:00:00.000Z', attachments: [],
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19431);
  const account = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: 'dialog-behavior-account', version: 1,
    data: { name: '弹窗行为用例账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] },
  });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  accountId = account.body.result.account.id;

  await api.updatePersistedPayload(payload => {
    payload.costs = [structuredClone(cost)];
    payload.costTypes = ['硬件成本'];
    payload.reimbursers = ['测试报销人'];
  });

  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5390', '--strictPort'], {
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

async function login(page: import('@playwright/test').Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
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

test('登记成本付款窗口居中且无背景，删除用界面内确认窗口，删除后窗口不关闭并可继续登记', async ({ page }) => {
  test.setTimeout(180000);
  let nativeDialogs = 0;
  page.on('dialog', async dialog => { nativeDialogs++; await dialog.dismiss().catch(() => {}); });

  const inventory = await api.request('/api/inventory');
  const number = inventory.body.supplierExpenses.find((expense: { id: string }) => expense.id === cost.id).recordNumber as string;
  expect(number).toMatch(/^SF-/);

  await login(page);
  const settlement = await openSettlement(page);
  const row = settlement.locator('tbody tr').filter({ hasText: number });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '登记成本付款', exact: true }).click();

  const dialog = page.locator('.modal.cost-payment-modal');
  const backdrop = page.locator('.modal-backdrop.cost-payment-backdrop');
  await expect(dialog).toBeVisible();
  await expect(backdrop).toHaveCount(1);
  // 票 58 起遮罩为轻遮罩（很淡、不模糊），弹窗仍在视口居中；弹窗自带柔和投影。
  const style = await backdrop.evaluate(element => {
    const computed = getComputedStyle(element);
    return { background: computed.backgroundColor, filter: computed.backdropFilter, display: computed.display, placeItems: computed.placeItems };
  });
  expect(style.background).toBe('rgba(16, 59, 58, 0.16)');
  const shadow = await dialog.evaluate(element => getComputedStyle(element).boxShadow);
  expect(shadow).toContain('rgba(16, 59, 58, 0.18)');
  expect(style.filter).toBe('none');
  expect(style.display).toBe('grid');
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(Math.abs(box!.x + box!.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(box!.y + box!.height / 2 - viewport.height / 2)).toBeLessThanOrEqual(1);

  // 登记一笔 40 元后弹窗关闭（原有行为）。
  await dialog.getByLabel('本次付款金额', { exact: true }).fill('40');
  await dialog.getByLabel('付款日期', { exact: true }).fill('2026-12-02');
  await dialog.getByLabel('付款方式', { exact: true }).selectOption(accountId);
  await dialog.locator('input[type="file"]').setInputFiles({ name: '弹窗行为凭证.txt', mimeType: 'text/plain', buffer: Buffer.from('dialog behavior proof') });
  await expect(dialog.getByRole('link', { name: '弹窗行为凭证.txt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '确认付款', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 再次打开：有 1 条付款记录，点删除出现界面内确认窗口。
  await row.getByRole('button', { name: '登记成本付款', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('table', { name: '付款记录' }).locator('tbody tr')).toHaveCount(1);
  await dialog.getByRole('button', { name: '删除付款记录', exact: true }).click();
  const confirm = page.locator('.modal.confirm-modal');
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('heading', { name: '删除付款记录', exact: true })).toBeVisible();
  await expect(confirm.locator('.confirm-message')).toHaveText('确定删除这笔付款记录？');
  expect(nativeDialogs).toBe(0);

  // 取消：确认窗口关闭，付款记录与登记窗口都还在。
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('table', { name: '付款记录' }).locator('tbody tr')).toHaveCount(1);

  // 确认删除：确认窗口关闭，登记成本付款窗口不关闭，记录清空、未付款恢复 100。
  await dialog.getByRole('button', { name: '删除付款记录', exact: true }).click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '登记成本付款', exact: true })).toBeVisible();
  await expect(dialog.locator('.attachment-empty').filter({ hasText: '暂无付款记录' })).toBeVisible();
  await expect(dialog.getByLabel('本次付款金额', { exact: true })).toHaveValue('100.00');
  await expect(dialog.locator('.cost-payment-summary')).toContainText('未付款 ¥100.00');
  expect(nativeDialogs).toBe(0);

  const state = (await api.request('/api/state')).body;
  const saved = state.payload.costs.find((item: { id: string }) => item.id === cost.id);
  expect(saved.paymentRecords).toEqual([]);
  expect(saved.paymentStatus).toBe('unpaid');
  const ledger = (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;
  expect(ledger.entries).toHaveLength(0);
  expect(ledger.closingMinor).toBe(100000);

  // 同一窗口里继续登记 30 元：成功后才关闭。
  await dialog.getByLabel('本次付款金额', { exact: true }).fill('30');
  await dialog.getByLabel('付款日期', { exact: true }).fill('2026-12-03');
  await dialog.getByLabel('付款方式', { exact: true }).selectOption(accountId);
  await dialog.locator('input[type="file"]').setInputFiles({ name: '弹窗行为凭证2.txt', mimeType: 'text/plain', buffer: Buffer.from('dialog behavior proof 2') });
  await expect(dialog.getByRole('link', { name: '弹窗行为凭证2.txt', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '确认付款', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.locator('td').nth(4)).toHaveText('30.00');
  await expect(row.locator('td').nth(6)).toHaveText('70.00');
});
