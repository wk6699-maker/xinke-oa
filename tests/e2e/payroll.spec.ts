import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { reloadAndWaitForApp } from './support/app-ready';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let payrollAccountId = '';
test.beforeAll(async () => {
  api = await inventoryFixture(18895);
  await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' });
  const funds = await api.request('/api/funds/accounts');
  const saved = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'payroll-account', version: funds.body.version, data: { name: '工资发放账户', kind: 'bank', ownership: 'corporate', custodian: 'Fixture', institution: 'Bank', last4: '0000', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(saved.status).toBe(200);
  payrollAccountId = (await api.request('/api/funds/accounts')).body.accounts.find((account: { name: string }) => account.name === '工资发放账户').id;
  expect(payrollAccountId).toBeTruthy();
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5196', '--strictPort'], { windowsHide: true, env: { ...process.env, VITE_API_TARGET: api.baseURL }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch('http://127.0.0.1:5196')).ok) return; } catch { /* Wait for Vite. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite未启动');
});
test.afterAll(async () => { if (vite && vite.exitCode === null) { vite.kill(); await new Promise(resolve => vite.once('exit', resolve)); } await api?.close(); });

// 侧栏父级按钮是 toggle：这条链路里来回切换台账页与付款页，直接点父级会把已展开的子项折叠掉，
// 所以按 aria-expanded 判一次再点，写成幂等的 openSub（与 payroll-payments.spec.ts 同口径）。
async function openSub(page: Page, parent: string, child: string) {
  const sidebar = page.locator('.app-sidebar');
  const parentButton = sidebar.getByRole('button', { name: parent, exact: true });
  if ((await parentButton.getAttribute('aria-expanded')) !== 'true') await parentButton.click();
  await sidebar.getByRole('button', { name: child, exact: true }).click();
}

// 票 06：「工资管理」不再是侧栏一级项，改走台账组的「公司费用管理」→「工资管理」页签。
async function openPayrollTab(page: Page) {
  await openSub(page, '公司台账管理', '公司费用管理');
  await page.getByRole('tab', { name: '工资管理', exact: true }).click();
}

// 票 03：工资登记付款搬到财务组「公司费用付款管理」的「工资登记付款」页签。
async function openCompanyExpenseBoard(page: Page) {
  await openSub(page, '财务管理', '公司费用付款管理');
}

// 记录级只有三态：草稿不计费用，未付清与已发放都按「应发减缺勤」计入。
// 这条用例同时锁住票 05 的费用口径：已登记付款但未核实（未付清）不能漏计。
test('总览公司费用把未付清工资也计入并随月份筛选', async ({ page }, testInfo) => {
  await page.route('**/api/payroll', route => route.fulfill({ json: { records: [
    { month: '2026-11', status: 'unpaid', gross: 1000, absence: 100, net: 900 },
    { month: '2026-11', status: 'paid', gross: 2000, absence: 0, net: 2000 },
    { month: '2026-11', status: 'draft', gross: 9000, absence: 0, net: 9000 },
  ] } }));
  await page.goto('http://127.0.0.1:5196');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const summary = page.getByRole('region', { name: '经营收支统计', exact: true });
  const expenses = summary.locator('.kpi').filter({ has: page.locator('span', { hasText: /^公司费用统计$/ }) });
  await expect(expenses).toContainText('工资费用：¥2,900.00');
  const daily = await expenses.locator('small').first().innerText();
  const dailyAmount = Number(daily.replace(/[^\d.]/g, ''));
  await expect(expenses.locator('strong')).toHaveText(`¥${(dailyAmount + 2900).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(expenses).toBeVisible();
    expect(await expenses.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expenses.screenshot({ path: testInfo.outputPath(`company-expenses-${width}.png`) });
  }
  await page.locator('.dashboard-filter-btn').click();
  const dates = page.locator('.dashboard-filter-dropdown input[type="date"]');
  await dates.first().fill('2026-12-01');
  await dates.last().fill('2026-12-31');
  await page.locator('.dashboard-filter-dropdown').getByRole('button', { name: '确定', exact: true }).click();
  await expect(expenses).toContainText('工资费用：¥0.00');
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(expenses).toContainText('工资费用：¥2,900.00');
});

test('工资登记筛选导出刷新及移动端滑动', async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5196');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const header = page.locator('.topbar');
    await expect(header.getByRole('heading', { name: '业务总览', exact: true })).toBeVisible();
    await expect(header.locator('.eyebrow')).toBeHidden();
    const menuBox = await header.getByRole('button', { name: '打开菜单' }).boundingBox();
    const titleBox = await header.locator('h2').boundingBox();
    const historyBox = await header.locator('.page-history-controls').boundingBox();
    const avatarBox = await header.getByRole('button', { name: '账户菜单' }).boundingBox();
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(titleBox!.x);
    expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(historyBox!.x);
    expect(historyBox!.x + historyBox!.width).toBeLessThanOrEqual(avatarBox!.x);
    expect((await header.boundingBox())!.height).toBeLessThanOrEqual(60);
    await expect(page.locator('.dashboard-filter-btn')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`mobile-navigation-${width}.png`), fullPage: true });
    await header.getByRole('button', { name: '打开菜单' }).click();
    await expect(page.locator('.app-shell')).toHaveClass(/mobile-nav-open/);
    await page.locator('.mobile-nav-backdrop').click({ position: { x: width - 5, y: 300 } });
    await expect(page.locator('.app-shell')).not.toHaveClass(/mobile-nav-open/);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await openPayrollTab(page);
  await page.getByRole('button', { name: '登记工资', exact: true }).click();
  const modal = page.locator('.payroll-modal');
  const employee = modal.getByRole('combobox', { name: '员工', exact: true });
  await expect(employee).toHaveCount(1);
  await employee.focus();
  await expect(modal.getByRole('listbox')).toHaveCount(0);
  await expect(modal.getByRole('button', { name: '新增员工', exact: true })).toHaveCount(0);
  await employee.fill('不存在');
  await expect(modal.getByRole('button', { name: '新增员工', exact: true })).toBeVisible();
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeDisabled();
  await employee.fill('仓管');
  await expect(modal.getByRole('button', { name: '新增员工', exact: true })).toHaveCount(0);
  await modal.getByRole('option', { name: '仓管', exact: true }).click();
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeEnabled();
  await employee.fill('不存在');
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeDisabled();
  await employee.fill('仓管');
  await employee.press('Enter');
  await modal.getByLabel('个人社保', { exact: true }).fill('500');
  await expect(modal.getByRole('alert').filter({ hasText: '扣款合计不能超过应发合计' })).toBeVisible();
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeDisabled();
  await modal.getByLabel('基本工资', { exact: true }).fill('8000');
  await modal.getByLabel('个人社保', { exact: true }).fill('500');
  await modal.getByLabel('个人公积金', { exact: true }).fill('300');
  await modal.getByLabel('个人所得税', { exact: true }).fill('100');
  await modal.getByLabel('备注', { exact: true }).fill('本月工资');
  await page.screenshot({ path: testInfo.outputPath('payroll-editor-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeInViewport();
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('payroll-editor-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  // 编辑弹窗只承载工资数据：付款一律走登记付款弹窗，这里不再有「付款账户」字段。
  await modal.getByRole('button', { name: '确定提交', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.payroll-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.payroll-table tbody')).toContainText('7,100.00');
  await expect(page.locator('.payroll-summary')).toContainText('7,100.00');
  // 刚保存的记录一笔付款都没有，状态必须是草稿。
  await expect(page.locator('.payroll-table tbody .payroll-status')).toHaveText('草稿');
  // 票 05 起工资管理页只管工资：表头没有发放日期列，行内也没有「登记付款」。
  await expect(page.locator('.payroll-table thead')).not.toContainText('发放日期');
  await expect(page.locator('.payroll-table tbody .payroll-paid-date')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '登记付款', exact: true })).toHaveCount(0);
  // 登记付款改走财务组「公司费用付款管理」的「工资登记付款」页签：登记一笔后转未付清，且不经过记录级审批。
  await openCompanyExpenseBoard(page);
  await page.getByRole('tab', { name: '工资登记付款', exact: true }).click();
  const boardPanel = page.locator('.company-expense-analysis-panel');
  const collapseHead = boardPanel.locator('.panel-collapse-head');
  if ((await collapseHead.getAttribute('aria-expanded')) !== 'true') await collapseHead.click();
  const boardRow = boardPanel.locator('.profit-analysis-row').filter({ hasText: '仓管' });
  await expect(boardRow).toContainText('7,100.00');
  await boardRow.getByRole('button', { name: '登记付款', exact: true }).click();
  // Modal 组件没有 role="dialog"，只能按标题过滤 .modal。
  const payment = page.locator('.modal').filter({ has: page.getByRole('heading', { name: '登记工资付款', exact: true }) });
  await expect(payment.locator('.payroll-payment-target')).toHaveText(/^仓管 · \d{4}-\d{2} 工资$/);
  await expect(payment.locator('.payroll-payment-figures')).toContainText('未登记');
  // 三段式弹窗：明细表 + 默认收起的表单，先点开入口再填。
  await payment.locator('.payroll-payment-add').click();
  await expect(payment.getByLabel('工资付款金额', { exact: true })).toHaveValue('7100.00');
  await payment.getByLabel('工资付款方式', { exact: true }).selectOption(payrollAccountId);
  await payment.getByLabel('上传工资付款凭证', { exact: true }).setInputFiles({ name: '工资付款凭证.txt', mimeType: 'text/plain', buffer: Buffer.from('proof') });
  await payment.locator('form').getByRole('button', { name: '登记付款', exact: true }).click();
  // 保存后弹窗留着、表单收起：明细表里出现这一笔，7100 全额登记完所以入口按钮消失。
  await expect(payment.locator('.payroll-payment-list tbody tr')).toHaveCount(1);
  await expect(payment.locator('.payroll-payment-add')).toHaveCount(0);
  await payment.locator('.small-btn').filter({ hasText: '关闭' }).click();
  await expect(payment).toHaveCount(0);
  await expect(boardRow.locator('[data-label="状态"]')).toHaveText('未付清');
  // 回工资管理页：状态跟着同步，列表仍然不展示发放日期与付款笔数。
  await openPayrollTab(page);
  await expect(page.locator('.payroll-table tbody .payroll-status')).toHaveText('未付清');
  await expect(page.locator('.payroll-table tbody .payroll-paid-date')).toHaveCount(0);
  await page.getByRole('button', { name: '登记工资', exact: true }).click();
  await employee.fill('仓管');
  await modal.getByRole('option', { name: '仓管', exact: true }).click();
  await expect(modal.getByRole('alert').filter({ hasText: '该员工本月已有工资记录' })).toBeVisible();
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeDisabled();
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await reloadAndWaitForApp(page);
  await expect(page.locator('.payroll-table tbody')).toContainText('本月工资');
  await page.getByLabel('搜索员工', { exact: true }).fill('不存在');
  await expect(page.locator('.payroll-summary')).toContainText('¥0.00');
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  const download = page.waitForEvent('download');
  // 工具条导出按钮的文案在 046d10b 统一成「导出」（ToolbarExport 默认 label）。
  await page.getByRole('button', { name: '导出', exact: true }).click();
  expect((await download).suggestedFilename()).toContain('工资');
  await page.screenshot({ path: testInfo.outputPath('payroll-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('.payroll-page').evaluate(el => el.getBoundingClientRect().right <= innerWidth + 1)).toBe(true);
  const scroll = page.locator('.payroll-page .records-scroll-control > :first-child');
  expect(await scroll.evaluate(el => { el.scrollLeft = 200; return el.scrollLeft; })).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath('payroll-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '登记工资', exact: true }).click();
  await employee.fill('新员工');
  await modal.getByRole('button', { name: '新增员工', exact: true }).click();
  await page.getByLabel('员工姓名', { exact: true }).fill('新员工');
  await page.getByRole('button', { name: '添加员工', exact: true }).click();
  await expect(employee).toHaveValue('新员工');
  await expect(modal.getByRole('button', { name: '确定提交', exact: true })).toBeEnabled();
  await modal.getByRole('button', { name: '确定提交', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await reloadAndWaitForApp(page);
  await expect(page.locator('.payroll-table tbody')).toContainText('新员工');
  expect((await api.request('/api/state')).body.payload.employees).toContain('新员工');
  expect(errors).toEqual([]);
});
