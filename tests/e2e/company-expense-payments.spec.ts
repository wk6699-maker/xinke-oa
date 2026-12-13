/**
 * 票 04「公司费用付款管理」板块的浏览器端到端用例：
 * 财务管理下多出的这个二级板块有两个页签——日常费用页签是日常费用列表的完整搬迁
 * （付款三列与登记付款弹窗都在），工资记录页签保留六列汇总并就地登记工资付款，
 * 保存后表单收起、弹窗留着。原「费用统计」入口不再出现在侧栏。
 */
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';
let dailyDocId = '';
const VITE = 'http://127.0.0.1:5311';
// 工资面板按月份筛选，种子记录必须落在当前月才看得见。
const MONTH = new Date().toLocaleDateString('sv-SE').slice(0, 7);

test.beforeAll(async () => {
  api = await inventoryFixture(18982);
  const funds = await api.request('/api/funds/accounts');
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'board-account', version: funds.body.version, data: { name: '工资付款账户', kind: 'bank', ownership: 'corporate', custodian: 'Fixture', institution: 'Bank', last4: '0000', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  accountId = (await api.request('/api/funds/accounts')).body.accounts.find((item: { name: string }) => item.name === '工资付款账户').id;
  expect(accountId).toBeTruthy();

  await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '张三' });
  const employee = (await api.request('/api/payroll')).body.employees.find((item: { name: string }) => item.name === '张三');
  const salary = { ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 1000 };
  const saved = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: employee.id, month: MONTH, ...salary, note: '板块用例' } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);

  // 费用凭证是必填项，没有附件服务端直接 400「请上传费用凭证附件」。
  const proof = await api.request('/api/uploads', { name: '板块凭证.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,Ym9hcmQ=' });
  // 上传成功是 201。
  expect([200, 201], JSON.stringify(proof.body)).toContain(proof.status);
  const expense = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'board-daily', data: { amount: '100', recordDate: '2026-11-20', expenseType: '办公费', reimburser: '日常报销', note: '板块日常费用', attachments: [proof.body.attachment], accountId, method: '银行转账' } });
  expect(expense.status, JSON.stringify(expense.body)).toBe(200);
  // 按备注取回这一条，不假定它是列表里的第一条。
  dailyDocId = (await api.request('/api/state')).body.payload.dailyExpenses.find((item: { note: string }) => item.note === '板块日常费用').docId;
  expect(dailyDocId).toBeTruthy();

  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5311', '--strictPort'], { windowsHide: true, env: { ...process.env, VITE_API_TARGET: api.baseURL }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(VITE)).ok) return; } catch { /* 等 vite 起来 */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite未启动');
});
test.afterAll(async () => {
  if (vite && vite.exitCode === null) { vite.kill(); await new Promise(resolve => vite.once('exit', resolve)); }
  await api?.close();
});

async function signIn(page: Page) {
  await page.goto(VITE);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}
// 财务管理与公司台账管理的父级都是 toggle，按 aria-expanded 判一次再点，避免来回切换时把子项折掉。
async function openSub(page: Page, parent: string, child: string) {
  const sidebar = page.locator('.app-sidebar');
  const parentButton = sidebar.getByRole('button', { name: parent, exact: true });
  if ((await parentButton.getAttribute('aria-expanded')) !== 'true') await parentButton.click();
  await sidebar.getByRole('button', { name: child, exact: true }).click();
}
async function openBoard(page: Page) {
  await openSub(page, '财务管理', '公司费用付款管理');
}

test('新板块挂在财务管理下，两个页签默认停在日常费用且日常费用列表带付款三列', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page);
  await openBoard(page);
  await expect(page.locator('main h2')).toHaveText('公司费用付款管理');

  const tabs = page.getByRole('tablist', { name: '公司费用付款管理页签' });
  await expect(tabs.getByRole('tab', { name: '日常费用', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: '工资记录', exact: true })).toHaveAttribute('aria-selected', 'false');

  // 日常费用页签是原列表的完整搬迁：付款三列在，六列汇总表与两张卡不在。
  const daily = page.locator('.daily-expenses-page');
  const head = daily.locator('.daily-expense-row-head');
  await expect(head).toContainText('已付金额（元）');
  await expect(head).toContainText('待付金额（元）');
  await expect(head).toContainText('付款状态');
  await expect(daily).not.toContainText('统计费用');
  await expect(daily.locator('.daily-expense-row').filter({ hasText: dailyDocId })).toContainText('办公费');

  // 登记付款弹窗照旧从行内入口打开。
  await page.getByRole('button', { name: `登记付款${dailyDocId}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '日常费用付款明细', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(dailyDocId);
  await dialog.getByRole('button', { name: '关闭日常费用付款', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 原来的「费用统计」入口已经不存在：公司台账管理只展开子菜单，不再有这一项。
  await page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true }).click();
  await expect(page.locator('.app-sidebar').getByRole('button', { name: '费用统计', exact: true })).toHaveCount(0);
  await expect(page.locator('main h2')).toHaveText('公司费用付款管理');
});

test('工资记录页签保留六列并能登记付款，保存后表单收起、弹窗留着', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page);
  await openBoard(page);
  await page.getByRole('tab', { name: '工资记录', exact: true }).click();

  const panel = page.locator('.company-expense-analysis-panel');
  // 面板沿用费用统计页的折叠开关，默认收起（只剩标题条），先展开才看得到表格。
  const collapseHead = panel.locator('.panel-collapse-head');
  if ((await collapseHead.getAttribute('aria-expanded')) !== 'true') await collapseHead.click();
  for (const label of ['工资费用', '记录笔数', '已发放工资']) await expect(panel).toContainText(label);
  for (const column of ['员工', '应发工资', '扣款合计', '实发工资', '状态']) await expect(panel.locator('.profit-analysis-head')).toContainText(column);
  const row = panel.locator('.profit-analysis-row').filter({ hasText: '张三' });
  await expect(row).toContainText(MONTH);

  await row.getByRole('button', { name: '登记付款', exact: true }).click();
  const dialog = page.locator('.modal').filter({ has: page.getByRole('heading', { name: '登记工资付款', exact: true }) });
  await expect(dialog).toBeVisible();
  // 三段式：汇总、明细表（此刻为空）、默认收起的表单。
  await expect(dialog.locator('.payroll-payment-list')).toContainText('暂无付款记录');
  await expect(dialog.getByLabel('工资付款金额', { exact: true })).toHaveCount(0);
  await dialog.locator('.payroll-payment-add').click();
  await dialog.getByLabel('工资付款金额', { exact: true }).fill('300');
  await dialog.getByLabel('工资付款方式', { exact: true }).selectOption(accountId);
  await dialog.getByLabel('上传工资付款凭证', { exact: true }).setInputFiles({ name: '工资付款凭证.txt', mimeType: 'text/plain', buffer: Buffer.from('board proof') });
  await dialog.locator('form').getByRole('button', { name: '登记付款', exact: true }).click();

  // 保存后不关窗：明细表立刻有这一笔，表单收起，入口重新可用。
  await expect(dialog.locator('.payroll-payment-list tbody tr')).toHaveCount(1);
  await expect(dialog.locator('.payroll-payment-list')).toContainText('300.00');
  await expect(dialog.locator('.payroll-payment-add')).toBeVisible();
  await expect(dialog.getByLabel('工资付款金额', { exact: true })).toHaveCount(0);
  // 弹窗里有两个「关闭」：右上角的图标按钮与底部常驻按钮，取底部那个。
  // 弹窗头部的 X 图标 aria-label 也是「关闭」，按底栏定位那个文本按钮。
  await dialog.locator('.payroll-editor-footer').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 页签后面的列表跟着刷新：状态从草稿变成未付清，已发放工资仍是 0（未核实不计入）。
  await expect(row.locator('[data-label="状态"]')).toHaveText('未付清');
  await expect(panel.locator('.profit-summary-grid')).toContainText('已发放工资¥0.00');
});
