import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 02 / 票 15：手工成本录入迁到客户成本页签，供应商采购结算的「添加费用」入口已下线。
 *
 * 客户成本页签新增的手工成本落成供应商费用单据（SF-…），在客户成本行与供应商采购
 * 结算列表上显示同一个号；客户零星付款管理入口与页面不再存在。
 */
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19411);
  const supplier = await api.command({ type: 'supplier.save', data: { name: '票02供应商' } });
  expect(supplier.status).toBe(200);
  expect(supplier.body.result.name).toBe('票02供应商');
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5238', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5238')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try { await warmup.goto('http://127.0.0.1:5238'); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function login(page: import('@playwright/test').Page) {
  await page.goto('http://127.0.0.1:5238');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
}

async function findSavedCost(note: string) {
  let found: { recordNumber?: string; supplier?: string; clientId?: string; sourceId?: string; docId?: string } | undefined;
  await expect.poll(async () => {
    const costs = (await api.request('/api/state')).body.payload.costs as Array<Record<string, string>>;
    found = costs.find(cost => cost.note === note);
    return Boolean(found);
  }, { timeout: 15000, message: '成本应同步到服务端' }).toBe(true);
  return found!;
}

async function fillCost(modal: import('@playwright/test').Locator, amount: string, note: string) {
  const kind = modal.getByLabel('费用类型', { exact: true });
  if (await kind.inputValue() === '') await kind.selectOption({ index: 1 });
  const reimburser = modal.getByLabel('报销人', { exact: true });
  if (await reimburser.inputValue() === '') await reimburser.selectOption({ index: 1 });
  await modal.getByLabel('供应商', { exact: true }).selectOption({ label: '票02供应商' });
  await modal.getByLabel('时间选择').fill('2026-12-01');
  await modal.getByLabel('成本费用（元）').fill(amount);
  await modal.getByLabel('付款状态', { exact: true }).selectOption('unpaid');
  await modal.getByLabel('备注').fill(note);
  await modal.getByRole('button', { name: '保存成本费用', exact: true }).click();
}

test('供应商采购结算页没有添加费用入口，客户成本页签新增的手工成本在结算列表显示同一供应商费用单据号', async ({ page }) => {
  test.setTimeout(120000);
  await login(page);
  const sidebar = page.locator('.app-sidebar');
  // 票 02：客户零星付款管理入口已下线。
  await expect(sidebar.getByRole('button', { name: '客户零星付款管理', exact: true })).toHaveCount(0);
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '供应商采购结算', exact: true }).click();
  // 票 15：供应商采购结算页去掉「添加费用」按钮，其余工具栏不变。
  await expect(page.getByRole('button', { name: '添加费用', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '筛选', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '导出', exact: true })).toBeVisible();
  // 客户成本页签新增手工成本：供应商必选，不再让用户选择费用单据。
  await sidebar.getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.getByRole('button', { name: '添加成本', exact: true }).click();
  const modal = page.locator('.modal');
  await expect(modal.getByRole('heading', { name: /添加成本费用/ })).toBeVisible();
  // 客户上下文已带客户，不再显示客户下拉；费用单据不再由用户选择。
  await expect(modal.getByLabel('客户', { exact: true })).toHaveCount(0);
  await expect(modal.getByLabel('费用单据', { exact: true })).toHaveCount(0);
  await fillCost(modal, '123.45', '客户成本页签添加后结算页显示的手工成本');
  await expect(modal).toHaveCount(0);
  const saved = await findSavedCost('客户成本页签添加后结算页显示的手工成本');
  expect(saved.supplier).toBe('票02供应商');
  expect(saved.clientId).toBe('client');
  expect(saved.sourceId || '').toBe('');
  expect(saved.recordNumber).toMatch(/^SF-/);
  expect(saved.docId).toBe('fee');
  // 成本先写本地状态再整包同步，刷新后结算列表才会出现新行。
  await page.reload();
  await expect(page.locator('.cost-record-summary').filter({ hasText: 'fee' })).toBeVisible();
  await page.locator('.cost-record-summary').filter({ hasText: 'fee' }).getByRole('button', { name: /展开.*成本明细/ }).click();
  const costRow = page.locator('.cost-record-row').filter({ hasText: '客户成本页签添加后结算页显示的手工成本' }).first();
  await expect(costRow).toContainText(saved.recordNumber);
  await expect(costRow).toContainText('客户费用单据 fee');
  await expect(costRow.getByRole('button', { name: `打开供应商费用单据 ${saved.recordNumber}` })).toBeVisible();
  // 同一笔成本出现在供应商采购结算列表，并显示同一个供应商费用单据号。
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '供应商采购结算', exact: true }).click();
  await page.locator('input[aria-label="搜索进销存"]').fill(saved.recordNumber!);
  const settlementRow = page.locator('tbody tr').filter({ hasText: saved.recordNumber });
  await expect(settlementRow).toBeVisible();
  await expect(settlementRow).toContainText('票02供应商');
  await page.locator('input[aria-label="搜索进销存"]').fill('');
  // 结算页在最小支持宽度 320 上不得撑出横向滚动。
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({ path: 'test-results/supplier-expense-entry.png', fullPage: true });
});

test('客户成本页签仍可新增手工成本且不再让用户选择费用单据', async ({ page }) => {
  test.setTimeout(120000);
  await login(page);
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.getByRole('button', { name: '添加成本', exact: true }).click();
  const modal = page.locator('.modal');
  await expect(modal.getByLabel('费用单据', { exact: true })).toHaveCount(0);
  // 客户上下文已带客户，不再显示客户下拉。
  await expect(modal.getByLabel('客户', { exact: true })).toHaveCount(0);
  await fillCost(modal, '66.00', '客户成本页签添加的手工成本');
  await expect(modal).toHaveCount(0);
  const saved = await findSavedCost('客户成本页签添加的手工成本');
  expect(saved.clientId).toBe('client');
  expect(saved.recordNumber).toMatch(/^SF-/);
  // 单号由服务端在整包同步时补发，刷新后导航快照会回到该客户的成本明细。
  await page.reload();
  await expect(page.locator('.cost-record-summary').filter({ hasText: 'fee' })).toBeVisible();
  await page.locator('.cost-record-summary').filter({ hasText: 'fee' }).getByRole('button', { name: /展开.*成本明细/ }).click();
  const costRow = page.locator('.cost-record-row').filter({ hasText: '客户成本页签添加的手工成本' }).first();
  await expect(costRow).toContainText(saved.recordNumber);
  // 旧的客户零星付款管理页面路由不再可达，回落到总览。
  await page.evaluate(() => localStorage.setItem('yunqiao-financial-view', 'customerPayments'));
  await page.reload();
  await expect(page.locator('.topbar h2')).not.toHaveText('客户零星付款管理');
  await expect(sidebar.getByRole('button', { name: '客户零星付款管理', exact: true })).toHaveCount(0);
});
