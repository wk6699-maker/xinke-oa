/**
 * 工资保存与登记付款拆开之后的端到端路径：
 * 保存只产生草稿，登记一笔付款才是「未付清」，核实那一笔之后才是「已发放」。
 */
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
const VITE = 'http://127.0.0.1:5248';
// 工资面板默认按当前月份筛选，种子记录必须落在同一个月才看得见。
const MONTH = new Date().toLocaleDateString('sv-SE').slice(0, 7);

test.beforeAll(async () => {
  api = await inventoryFixture(18948);
  await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' });
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'payroll-submit-account', version: 1, data: { name: '工资付款账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5248', '--strictPort'], { windowsHide: true, env: { ...process.env, VITE_API_TARGET: api.baseURL }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(VITE)).ok) return; } catch { /* Wait for Vite. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite未启动');
});
test.afterAll(async () => {
  if (vite && vite.exitCode === null) { vite.kill(); await new Promise(resolve => vite.once('exit', resolve)); }
  await api?.close();
});

// Modal 组件没有 role="dialog"，只能按标题过滤 .modal。
const paymentDialog = (page: Page) => page.locator('.modal').filter({ has: page.getByRole('heading', { name: '登记工资付款', exact: true }) });
const reviewDialog = (page: Page) => page.locator('.modal').filter({ has: page.getByRole('heading', { name: '核实归属', exact: true }) });

// 侧栏父级按钮是 toggle：这条链路里来回切换台账页与资金核实页，直接点父级会把已展开的子项折叠掉，
// 所以按 aria-expanded 判一次再点，写成幂等的 openSub（与 payroll-payments.spec.ts 同口径）。
async function openSub(page: Page, parent: string, child: string) {
  const sidebar = page.locator('.app-sidebar');
  const parentButton = sidebar.getByRole('button', { name: parent, exact: true });
  if ((await parentButton.getAttribute('aria-expanded')) !== 'true') await parentButton.click();
  await sidebar.getByRole('button', { name: child, exact: true }).click();
}

test('saving wages keeps the record a draft and registering a payment makes it unpaid until verified', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto(VITE);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await openSub(page, '公司台账管理', '公司费用管理');
  await page.getByRole('tab', { name: '工资管理', exact: true }).click();

  await page.getByRole('button', { name: '登记工资', exact: true }).click();
  const modal = page.locator('.payroll-editor');
  await modal.getByRole('combobox', { name: '员工', exact: true }).fill('仓管');
  await modal.getByRole('option', { name: '仓管', exact: true }).click();
  await modal.getByLabel('基本工资', { exact: true }).fill('3500');
  // 编辑弹窗里已经没有付款字段：付款只能走登记付款弹窗。
  await expect(modal.getByLabel('付款账户', { exact: true })).toHaveCount(0);
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/payroll/commands') && response.request().method() === 'POST');
  await modal.getByRole('button', { name: '确定提交', exact: true }).click();
  const response = await responsePromise;
  expect(response.status(), await response.text()).toBe(200);
  await expect(modal).toHaveCount(0);

  // 保存不产生任何付款明细，所以既不是「未付清」也不是「待核实」，而是草稿。
  const row = page.locator('.payroll-table tbody tr').filter({ hasText: '仓管' });
  await expect(row.locator('.payroll-status')).toHaveText('草稿');
  // 票 05：工资管理页没有发放日期列，也没有行内登记付款入口。
  await expect(page.locator('.payroll-table thead')).not.toContainText('发放日期');
  await expect(row.locator('.payroll-paid-date')).toHaveCount(0);
  await expect(row.getByRole('button', { name: '登记付款', exact: true })).toHaveCount(0);
  const saved = (await api.request('/api/payroll')).body.records.find((item: { employeeName: string }) => item.employeeName === '仓管');
  expect(saved.month).toBe(MONTH);
  expect(saved.paymentRecords).toEqual([]);
  const historyBefore = await api.request('/api/funds/history');
  expect(historyBefore.status, JSON.stringify(historyBefore.body)).toBe(200);
  expect(historyBefore.body.pending.filter((item: { sourceType: string }) => item.sourceType === 'payrollPayment')).toEqual([]);

  // 登记一笔付款要走财务组「公司费用付款管理」的「工资登记付款」页签，登记后记录才变「未付清」，
  // 此时资金核实列表出现一条待核实证据。弹窗是三段式：明细表 + 默认收起的表单。
  await openSub(page, '财务管理', '公司费用付款管理');
  await page.getByRole('tab', { name: '工资登记付款', exact: true }).click();
  const boardPanel = page.locator('.company-expense-analysis-panel');
  const collapseHead = boardPanel.locator('.panel-collapse-head');
  if ((await collapseHead.getAttribute('aria-expanded')) !== 'true') await collapseHead.click();
  const boardRow = boardPanel.locator('.profit-analysis-row').filter({ hasText: '仓管' });
  await boardRow.getByRole('button', { name: '登记付款', exact: true }).click();
  const payment = paymentDialog(page);
  await payment.locator('.payroll-payment-add').click();
  await expect(payment.getByLabel('工资付款金额', { exact: true })).toHaveValue('3500.00');
  await payment.getByLabel('工资付款方式', { exact: true }).selectOption({ label: '工资付款账户' });
  await payment.getByLabel('上传工资付款凭证', { exact: true }).setInputFiles({ name: '工资付款凭证.txt', mimeType: 'text/plain', buffer: Buffer.from('payroll proof') });
  await payment.locator('form').getByRole('button', { name: '登记付款', exact: true }).click();
  // 保存后表单收起、弹窗留着，明细表里出现这一笔；这一笔把 3500 全额登记完，
  // 剩余为 0，入口按钮随之消失。关掉弹窗才回到列表。
  await expect(payment.locator('.payroll-payment-list tbody tr')).toHaveCount(1);
  await expect(payment.locator('.payroll-payment-add')).toHaveCount(0);
  // 弹窗里有两个「关闭」（头部 X 图标 + 底栏按钮），按类名 + 文本定位底栏那个。
  await payment.locator('.small-btn').filter({ hasText: '关闭' }).click();
  await expect(payment).toHaveCount(0);
  await expect(boardRow.locator('[data-label="状态"]')).toHaveText('未付清');
  const history = await api.request('/api/funds/history');
  expect(history.status, JSON.stringify(history.body)).toBe(200);
  expect(history.body.pending).toEqual(expect.arrayContaining([expect.objectContaining({ sourceType: 'payrollPayment', amountMinor: 350000, status: 'pending' })]));

  // 核实这一笔之后才变「已发放」。
  await openSub(page, '财务管理', '资金账户管理');
  await page.getByRole('tab', { name: '资金核实', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: '资金核实', exact: true });
  const evidence = panel.locator('.funds-history-table tbody tr').filter({ hasText: '工资发放' });
  await expect(evidence.locator('td').first()).toHaveText('仓管');
  await evidence.getByRole('button', { name: '核实归属', exact: true }).click();
  const review = reviewDialog(page);
  await review.getByLabel('核实依据 / 驳回原因').fill('工资已从工资账户发放');
  await review.getByLabel('上传核实凭证', { exact: true }).setInputFiles({ name: 'verification.txt', mimeType: 'text/plain', buffer: Buffer.from('verified payroll') });
  await review.getByRole('button', { name: '确认核实', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(evidence).toContainText('已核实');

  await openSub(page, '公司台账管理', '公司费用管理');
  await page.getByRole('tab', { name: '工资管理', exact: true }).click();
  await expect(row.locator('.payroll-status')).toHaveText('已发放');
  // 已发放也只是状态变了：发放日期与笔数依然只在工资条详情里，不在列表里。
  await expect(row.locator('.payroll-paid-date')).toHaveCount(0);
  expect((await api.request('/api/payroll')).body.records.find((item: { employeeName: string }) => item.employeeName === '仓管').status).toBe('paid');
});
