/**
 * 票 06 收口后的导航五条用户路径：
 * 侧栏台账组是 发票台账管理 → 公司费用管理 → 公司信息管理 三项，
 * 财务组五项（资金账户管理、退款管理、借款还款管理、供应商采购结算、客户零星付款管理）。
 * 「工资管理」与「日常费用管理」不再是侧栏一级项，能力全部并入「公司费用管理」；
 * 只有「查看本人工资条」权限的普通员工也要能进这个板块并看到自己的工资条。
 */
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
const VITE = 'http://127.0.0.1:5388';

test.beforeAll(async () => {
  api = await inventoryFixture(18865);
  // 只有「查看本人工资条」权限的账号：没有 companyExpenses、没有 dailyExpenses、没有 payroll，
  // 只能通过 payrollOwn 看到一条已核实（paid）的本方工资记录。
  await api.updatePersistedPayload(payload => {
    payload.permissionGroups.push({ id: 'wage-own', name: '工资条查看', permissions: ['payrollOwn'] });
    payload.users.push({ id: 'wageviewer', username: 'wageviewer', name: '工资条员工', role: '操作员', status: '正常', permissionGroupId: 'wage-own', password: api.password });
    payload.payroll = payload.payroll || { records: [] };
    payload.payroll.records.push({
      id: 'own-record', version: 1, employeeId: 'wageviewer', employeeName: '工资条员工',
      month: '2026-11', note: '本人工资条', base: 5000, performance: 0, allowance: 0,
      bonus: 0, other: 0, absence: 0, insurance: 0, housingFund: 0, tax: 0,
      gross: 5000, deduction: 0, net: 5000, status: 'paid', operatorName: '财务',
      paymentRecords: [{ id: 'own-payment', status: 'verified', amount: 5000, paidOn: '2026-11-25', accountId: 'any' }],
    });
  });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5388', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(VITE)).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

/** 侧栏父级都是 toggle：按 aria-expanded 判一次再点，来回切换时不会把已展开的子项折掉。 */
async function openGroup(page: Page, name: string) {
  const sidebar = page.locator('.app-sidebar');
  const group = sidebar.getByRole('button', { name, exact: true });
  if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
  return sidebar;
}

async function signIn(page: Page, identifier = 'admin') {
  await page.goto(VITE);
  await page.getByLabel(/用户名|账号/).fill(identifier);
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}

test('发票台账管理仍在台账组，点进去是发票台账页', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  const sidebar = await openGroup(page, '公司台账管理');
  await sidebar.getByRole('button', { name: '发票台账管理', exact: true }).click();
  await expect(page.locator('main h2').first()).toHaveText('发票台账管理');
  await expect(page.locator('.invoice-ledger')).toBeVisible();
  await expect(page.getByLabel('发票分类', { exact: true })).toBeVisible();
});

test('借款还款管理仍在财务组，点进去是借款还款页', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  const sidebar = await openGroup(page, '财务管理');
  await sidebar.getByRole('button', { name: '借款还款管理', exact: true }).click();
  await expect(page.locator('main h2').first()).toHaveText('借款还款管理');
  await expect(page.getByRole('region', { name: '借款还款管理', exact: true })).toBeVisible();
});

test('退款管理是财务组的单一入口，内含客户与供应商两个页签', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  const sidebar = await openGroup(page, '财务管理');
  await sidebar.getByRole('button', { name: '退款管理', exact: true }).click();
  await expect(page.locator('main h2').first()).toHaveText('退款管理');
  const tabs = page.getByRole('tablist', { name: '退款管理页面', exact: true });
  await expect(tabs.getByRole('tab', { name: '客户退款管理', exact: true })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: '供应商退款管理', exact: true })).toBeVisible();
});

test('公司费用管理是台账组里的三项之一，两个页签在位且工资录入能力可见', async ({ page }) => {
  test.setTimeout(90000);
  await signIn(page);
  const sidebar = await openGroup(page, '公司台账管理');
  // 台账组恰好三项，且两个旧一级项已经消失。
  await expect(sidebar.getByRole('button', { name: '工资管理', exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole('button', { name: '日常费用管理', exact: true })).toHaveCount(0);
  await sidebar.getByRole('button', { name: '公司费用管理', exact: true }).click();
  await expect(page.locator('main h2').first()).toHaveText('公司费用管理');
  const tabs = page.getByRole('tablist', { name: '公司费用管理页签', exact: true });
  // 票 03：工资记录页签已迁到财务组「公司费用付款管理」，台账组只剩两个页签。
  for (const label of ['日常费用', '工资管理']) {
    await expect(tabs.getByRole('tab', { name: label, exact: true })).toBeVisible();
  }
  await expect(tabs.getByRole('tab', { name: '工资记录', exact: true })).toHaveCount(0);
  await tabs.getByRole('tab', { name: '工资管理', exact: true }).click();
  await expect(page.getByRole('button', { name: '登记工资', exact: true })).toBeVisible();
});

test('只有查看本人工资条权限的普通员工也能进公司费用管理并看到自己的工资条', async ({ page }) => {
  test.setTimeout(90000);
  await signIn(page, 'wageviewer');
  const sidebar = await openGroup(page, '公司台账管理');
  await expect(sidebar.getByRole('button', { name: '公司费用管理', exact: true })).toBeVisible();
  await sidebar.getByRole('button', { name: '公司费用管理', exact: true }).click();
  await expect(page.locator('main h2').first()).toHaveText('公司费用管理');
  // 没有日常费用权限，默认直接落到工资管理页签，不渲染一块自己没有权限的日常费用区。
  await expect(page.getByRole('tab', { name: '工资管理', exact: true })).toHaveAttribute('aria-selected', 'true');
  // 工具条搬进页签行后不再渲染独立 h3；页签行承担标题，员工看到的是本人工资条表格。
  await expect(page.locator('.payroll-page .payroll-table')).toBeVisible();
  // 月份筛选默认停在当月，清掉才能看到这条 2026-11 的记录。
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.locator('.payroll-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.payroll-table tbody')).toContainText('5,000.00');
});
