import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18948);
  await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' });
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'payroll-submit-account', version: 1, data: { name: '工资付款账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5248', '--strictPort'], { windowsHide: true, env: { ...process.env, VITE_API_TARGET: api.baseURL }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch('http://127.0.0.1:5248')).ok) return; } catch { /* Wait for Vite. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite未启动');
});
test.afterAll(async () => {
  if (vite && vite.exitCode === null) { vite.kill(); await new Promise(resolve => vite.once('exit', resolve)); }
  await api?.close();
});

test('selecting a payroll account saves wages and creates pending funds verification', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:5248');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '工资管理', exact: true }).click();
  await page.getByRole('button', { name: '登记工资', exact: true }).click();
  const modal = page.locator('.payroll-editor');
  await modal.getByRole('combobox', { name: '员工', exact: true }).fill('仓管');
  await modal.getByRole('option', { name: '仓管', exact: true }).click();
  await modal.getByLabel('基本工资', { exact: true }).fill('3500');
  await modal.getByLabel('付款账户', { exact: true }).selectOption({ label: '工资付款账户' });
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/payroll/commands') && response.request().method() === 'POST');
  await modal.getByRole('button', { name: '确定提交', exact: true }).click();
  const response = await responsePromise;
  expect(response.status(), await response.text()).toBe(200);
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.payroll-table tbody')).toContainText('待核实');
  const history = await api.request('/api/funds/history');
  expect(history.status, JSON.stringify(history.body)).toBe(200);
  expect(history.body.pending).toEqual(expect.arrayContaining([expect.objectContaining({ sourceType: 'payrollPayment', amountMinor: 350000, status: 'pending' })]));
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '资金账户管理', exact: true }).click();
  const row = page.locator('.funds-history-table tbody tr').filter({ hasText: '工资发放' });
  await expect(row.locator('td').first()).toHaveText('仓管');
  await row.getByRole('button', { name: '核实归属', exact: true }).click();
  await page.getByLabel('核实依据 / 驳回原因').fill('工资账户需要更正');
  await page.getByRole('button', { name: '驳回并退回更正', exact: true }).click();
  await expect(row).toContainText('已驳回');
  await page.locator('.app-sidebar').getByRole('button', { name: '工资管理', exact: true }).click();
  await page.getByRole('button', { name: '编辑工资', exact: true }).click();
  await expect(modal).toContainText('驳回原因：工资账户需要更正');
  await modal.getByRole('button', { name: '确定提交', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.payroll-table tbody')).toContainText('待核实');
});
