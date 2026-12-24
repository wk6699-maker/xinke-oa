/**
 * 公司费用付款管理板块（financial + expensePayments）的浏览器端到端用例（票 03 起）：
 * 财务组下的二级板块有两个页签——日常费用登记付款只留筛选/搜索/导出与行内登记付款，
 * 工资登记付款是原台账组「工资记录」页签的整体搬迁（两张卡 + 六列汇总，就地登记工资付款，
 * 保存后表单收起、弹窗留着）。台账组「公司费用管理」只剩日常费用与工资管理两个页签，
 * 不再有登记付款入口；资金核实点的两类来源编号都落到新板块的对应页签并定位到那一条。
 */
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';
let dailyDocId = '';
/** 票 06 定位用例要用的业务记录 id：来源编号里的 id 就是它，不是明细 id。 */
let payrollRecordId = '';
let dailyExpenseId = '';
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
  payrollRecordId = saved.body.result.id;
  // 对照记录：定位到上面那一条时，它不该出现在工资登记付款页签里。
  await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '李四' });
  const otherEmployee = (await api.request('/api/payroll')).body.employees.find((item: { name: string }) => item.name === '李四');
  const otherSaved = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: otherEmployee.id, month: MONTH, ...salary, note: '板块对照' } });
  expect(otherSaved.status, JSON.stringify(otherSaved.body)).toBe(200);

  // 费用凭证是必填项，没有附件服务端直接 400「请上传费用凭证附件」。
  const proof = await api.request('/api/uploads', { name: '板块凭证.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,Ym9hcmQ=' });
  // 上传成功是 201。
  expect([200, 201], JSON.stringify(proof.body)).toContain(proof.status);
  // 票 04：保存日常费用带账户即登记首笔付款并当场入账；本用例只验页签与入口，种子数据用 payment:null 落成未付款费用。
  const expense = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'board-daily', data: { amount: '100', recordDate: '2026-11-20', expenseType: '办公费', reimburser: '日常报销', note: '板块日常费用', attachments: [proof.body.attachment], payment: null } });
  expect(expense.status, JSON.stringify(expense.body)).toBe(200);
  // 对照记录：定位到上面那一条时，它不该出现在日常费用登记付款页签里。
  const otherExpense = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'board-daily-other', data: { amount: '200', recordDate: '2026-11-21', expenseType: '差旅费', reimburser: '日常报销', note: '板块日常费用对照', attachments: [proof.body.attachment], payment: null } });
  expect(otherExpense.status, JSON.stringify(otherExpense.body)).toBe(200);
  // 按备注取回这一条，不假定它是列表里的第一条。业务记录 id 与 docId 是两回事。
  const expenses = (await api.request('/api/state')).body.payload.dailyExpenses;
  const focusedExpense = expenses.find((item: { note: string }) => item.note === '板块日常费用');
  dailyDocId = focusedExpense.docId;
  dailyExpenseId = focusedExpense.id;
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
// 票 03：新板块挂在财务组下。
async function openBoard(page: Page) {
  await openSub(page, '财务管理', '公司费用付款管理');
}

test('新板块挂在财务组下默认停在日常费用登记付款，台账组只剩两页签且不再有登记付款入口', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page);

  // 台账组「公司费用管理」只剩日常费用与工资管理两个页签，日常费用列表保留付款三列但行内没有登记付款按钮。
  await openSub(page, '公司台账管理', '公司费用管理');
  await expect(page.locator('main h2')).toHaveText('公司费用管理');
  const ledgerTabs = page.getByRole('tablist', { name: '公司费用管理页签' });
  for (const label of ['日常费用', '工资管理']) {
    await expect(ledgerTabs.getByRole('tab', { name: label, exact: true })).toBeVisible();
  }
  await expect(ledgerTabs.getByRole('tab', { name: '工资记录', exact: true })).toHaveCount(0);
  const ledgerDaily = page.locator('.daily-expenses-page');
  const ledgerHead = ledgerDaily.locator('.daily-expense-row-head');
  await expect(ledgerHead).toContainText('已付金额（元）');
  await expect(ledgerHead).toContainText('待付金额（元）');
  await expect(ledgerHead).toContainText('付款状态');
  await expect(ledgerDaily.locator('.daily-expense-row').filter({ hasText: dailyDocId })).toContainText('办公费');
  await expect(ledgerDaily.getByRole('button', { name: `登记付款${dailyDocId}`, exact: true })).toHaveCount(0);

  // 新板块挂在财务组下，默认停在日常费用登记付款页签。
  await openBoard(page);
  await expect(page.locator('main h2')).toHaveText('公司费用付款管理');
  const tabs = page.getByRole('tablist', { name: '公司费用付款管理页面' });
  await expect(tabs.getByRole('tab', { name: '日常费用登记付款', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: '工资登记付款', exact: true })).toHaveAttribute('aria-selected', 'false');

  // 日常费用登记付款页签：只有登记付款，没有新建/编辑/删除。
  const daily = page.locator('#expense-payment-panel-daily .daily-expenses-page');
  // 票 03 UI 统一：筛选 / 搜索 / 全部类型 / 导出贴在板块标题行，照资金账户管理。
  const boardToolbar = page.locator('[aria-label="公司费用付款管理工具栏"]');
  const head = daily.locator('.daily-expense-row-head');
  await expect(head).toContainText('已付金额（元）');
  await expect(head).toContainText('待付金额（元）');
  await expect(head).toContainText('付款状态');
  await expect(daily).not.toContainText('统计费用');
  await expect(daily.locator('.daily-expense-row').filter({ hasText: dailyDocId })).toContainText('办公费');
  // paymentOnly：没有「添加日常费用」、费用类型、报销人入口，行内也没有编辑/删除按钮。
  await expect(daily.getByRole('button', { name: '添加日常费用', exact: true })).toHaveCount(0);
  await expect(daily.getByRole('button', { name: '费用类型', exact: true })).toHaveCount(0);
  await expect(daily.getByRole('button', { name: '报销人', exact: true })).toHaveCount(0);
  await expect(daily.getByRole('button', { name: `编辑${dailyDocId}`, exact: true })).toHaveCount(0);
  await expect(daily.getByRole('button', { name: `删除${dailyDocId}`, exact: true })).toHaveCount(0);
  // 筛选/搜索/导出仍在，位置搬到板块标题行；面板里不再重复一行小标题。
  await expect(boardToolbar.getByRole('button', { name: '筛选', exact: true })).toBeVisible();
  await expect(boardToolbar.locator('.daily-expense-search input')).toBeVisible();
  await expect(boardToolbar.getByRole('button', { name: '导出', exact: true })).toBeVisible();
  await expect(daily.locator('.daily-expenses-head')).toHaveCount(0);

  // 登记付款弹窗照旧从行内入口打开。
  await page.getByRole('button', { name: `登记付款${dailyDocId}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '日常费用付款明细', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(dailyDocId);
  await dialog.getByRole('button', { name: '关闭日常费用付款', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 原来的「费用统计」入口已经不存在。
  await expect(page.locator('.app-sidebar').getByRole('button', { name: '费用统计', exact: true })).toHaveCount(0);
});

test('工资登记付款页签保留六列并能登记付款，保存后表单收起、弹窗留着', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page);
  await openBoard(page);
  await page.getByRole('tab', { name: '工资登记付款', exact: true }).click();

  // 工资页签与日常费用统一：不再套折叠面板，工具条在标题行，下面直接是汇总卡与表格。
  const panel = page.locator('#expense-payment-panel-payroll');
  const boardToolbar = page.locator('[aria-label="公司费用付款管理工具栏"]');
  await expect(boardToolbar.getByRole('button', { name: '筛选', exact: true })).toBeVisible();
  await expect(boardToolbar.locator('.daily-expense-search input')).toBeVisible();
  await expect(boardToolbar.getByLabel('筛选工资状态', { exact: true })).toBeVisible();
  await expect(boardToolbar.getByRole('button', { name: '导出', exact: true })).toBeVisible();
  for (const label of ['工资费用', '记录笔数', '已发放工资']) await expect(panel).toContainText(label);
  for (const column of ['员工', '应发工资', '扣款合计', '实发工资', '已发工资', '未发工资', '状态']) await expect(panel.locator('.daily-expense-row-head')).toContainText(column);
  // 票 25：已发工资、未发工资两列紧跟在实发工资之后，顺序为 实发工资 → 已发工资 → 未发工资。
  const headText = await panel.locator('.daily-expense-row-head').innerText();
  const headOrder = ['实发工资', '已发工资', '未发工资', '状态'].map(label => headText.indexOf(label));
  expect(headOrder.every(position => position >= 0)).toBe(true);
  expect([...headOrder].sort((a, b) => a - b)).toEqual(headOrder);
  const row = panel.locator('.daily-expense-row:not(.daily-expense-row-head)').filter({ hasText: '张三' });
  await expect(row).toContainText(MONTH);
  // 登记前：实发 1000，已发 0，未发 1000。
  await expect(row.locator('[data-label="实发工资"]')).toHaveText('¥1,000.00');
  await expect(row.locator('[data-label="已发工资"]')).toHaveText('¥0.00');
  await expect(row.locator('[data-label="未发工资"]')).toHaveText('¥1,000.00');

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
  // 票 26：方式列显示真实账户名（不再是「银行转账」这类方式文字），备注列显示工资记录自己的备注（「板块用例」），
  // 弹窗加宽到 920px 以内（540px 的旧宽度会把右侧的经办人、状态、操作列挤出可视区）。
  const paymentRow = dialog.locator('.payroll-payment-list tbody tr').first();
  await expect(paymentRow.locator('td').nth(2)).toHaveText('工资付款账户');
  await expect(paymentRow.locator('td').nth(3)).toHaveText('板块用例');
  const dialogWidth = await dialog.evaluate(element => element.getBoundingClientRect().width);
  expect(dialogWidth).toBeGreaterThan(600);
  await expect(dialog.getByRole('button', { name: /修改工资付款/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /删除工资付款/ })).toBeVisible();
  await expect(dialog.locator('.payroll-payment-add')).toBeVisible();
  await expect(dialog.getByLabel('工资付款金额', { exact: true })).toHaveCount(0);
  // 弹窗里有两个「关闭」：右上角的图标按钮与底部常驻按钮，取底部那个。
  // 弹窗头部的 X 图标 aria-label 也是「关闭」，按底栏定位那个文本按钮。
  await dialog.locator('.payroll-editor-footer').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 页签后面的列表跟着刷新：登记付款即入账（票 04），已发放工资立刻计入这 300 元；
  // 1000 元只付了 300，状态按实发金额算是「未付清」，不是「已发放」。
  await expect(row.locator('[data-label="状态"]')).toHaveText('未付清');
  await expect(panel.locator('.profit-summary-grid')).toContainText('已发放工资¥300.00');
  // 票 25：登记 300 后，已发工资 300、未发工资 700（实发 1000 − 已发 300）。
  await expect(row.locator('[data-label="已发工资"]')).toHaveText('¥300.00');
  await expect(row.locator('[data-label="未发工资"]')).toHaveText('¥700.00');
});

// 票 05：资金核实页签下线后，来源编号改从账户流水点进去：落到公司费用付款管理的对应页签并定位到那一条。
function ledgerSource(sourceType: string, sourceId: string, recordId: string, documentNumber: string, label: string) {
  return {
    version: 1, from: '', to: null, openingMinor: 0, incomeMinor: 0, expenseMinor: 30000, transferInMinor: 0, transferOutMinor: 0,
    reversalMinor: 0, netMinor: -30000, closingMinor: -30000, negativeBalance: false,
    entries: [{ id: 'source-entry', eventId: 'source-event', accountId, accountName: '工资付款账户', occurredOn: '2026-11-25', amountMinor: -30000, kind: 'expense', category: null, counterpartyName: '来源对照', note: '来源跳转', source: { type: sourceType, id: sourceId, label, records: [{ id: recordId, documentId: recordId, paymentId: sourceId, sourceNumber: documentNumber }] } }],
  };
}

test('工资付款的来源编号从账户流水落到公司费用付款管理的工资登记付款页签并定位到那一条', async ({ page }) => {
  test.setTimeout(120000);
  await page.route('**/api/funds/ledger?*', route => route.fulfill({ json: ledgerSource('payrollPayment', `payroll:${payrollRecordId}:payroll-payment`, payrollRecordId, payrollRecordId, '工资发放') }));
  await signIn(page);
  await openSub(page, '财务管理', '资金账户管理');
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await page.locator('.funds-ledger-table').getByRole('button', { name: payrollRecordId, exact: true }).click();

  // 落点是公司费用付款管理，且停在工资登记付款页签，不是工资管理页。
  await expect(page.locator('main h2')).toHaveText('公司费用付款管理');
  const tabs = page.getByRole('tablist', { name: '公司费用付款管理页面' });
  await expect(tabs.getByRole('tab', { name: '工资登记付款', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: '日常费用登记付款', exact: true })).toHaveAttribute('aria-selected', 'false');

  const panel = page.locator('#expense-payment-panel-payroll');
  const boardToolbar = page.locator('[aria-label="公司费用付款管理工具栏"]');
  // 表头行复用同一个类名，排除掉才是数据行。
  const rows = panel.locator('.daily-expense-row:not(.daily-expense-row-head)');
  // 定位到记录级：只剩那一条，对照记录被挡在外面。
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('张三');
  await expect(panel).not.toContainText('李四');
  // 能接着办事：登记付款入口还在。
  await expect(rows.first().getByRole('button', { name: '登记付款', exact: true })).toBeVisible();

  // 清除来源筛选回到该页签的常规列表。
  await boardToolbar.getByRole('button', { name: '清除来源筛选', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(panel).toContainText('李四');
  await expect(boardToolbar.getByRole('button', { name: '清除来源筛选', exact: true })).toHaveCount(0);
});

test('日常费用付款的来源编号从账户流水落到公司费用付款管理的日常费用登记付款页签并定位到那一条', async ({ page }) => {
  test.setTimeout(120000);
  await page.route('**/api/funds/ledger?*', route => route.fulfill({ json: ledgerSource('dailyExpensePayment', `expense:${dailyExpenseId}:daily-payment`, dailyExpenseId, dailyDocId, '日常费用付款') }));
  await signIn(page);
  await openSub(page, '财务管理', '资金账户管理');
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await page.locator('.funds-ledger-table').getByRole('button', { name: dailyDocId, exact: true }).click();

  await expect(page.locator('main h2')).toHaveText('公司费用付款管理');
  const tabs = page.getByRole('tablist', { name: '公司费用付款管理页面' });
  await expect(tabs.getByRole('tab', { name: '日常费用登记付款', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: '工资登记付款', exact: true })).toHaveAttribute('aria-selected', 'false');

  const daily = page.locator('#expense-payment-panel-daily .daily-expenses-page');
  const boardToolbar = page.locator('[aria-label="公司费用付款管理工具栏"]');
  // 表头行复用同一个类名，排除掉才是数据行。
  const rows = daily.locator('.daily-expense-row:not(.daily-expense-row-head)');
  // 日常费用侧沿用既有过滤：定位到那一条，对照记录不出现。
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(dailyDocId);
  await expect(daily).not.toContainText('板块日常费用对照');
  await expect(rows.first().getByRole('button', { name: `登记付款${dailyDocId}`, exact: true })).toBeVisible();

  await boardToolbar.getByRole('button', { name: '清除来源筛选', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(daily).toContainText('板块日常费用对照');
  await expect(boardToolbar.getByRole('button', { name: '清除来源筛选', exact: true })).toHaveCount(0);
});

test('板块工具条紧邻标题左侧，390 宽手机两个页签都不超过两行', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page);
  await openBoard(page);

  const toolbar = page.locator('[aria-label="公司费用付款管理工具栏"]');
  const header = page.locator('.financial-record-panel .supplier-accounting-header');

  // 宽屏：工具条从标题右侧紧接着排起，不再被推到卡片最右边。
  const wideGap = await page.evaluate(() => {
    const h3 = document.querySelector('.financial-record-panel .supplier-accounting-header h3')!;
    const tb = document.querySelector('[aria-label="公司费用付款管理工具栏"]')!;
    return tb.getBoundingClientRect().left - h3.getBoundingClientRect().right;
  });
  expect(wideGap).toBeGreaterThanOrEqual(0);
  expect(wideGap).toBeLessThanOrEqual(16);

  // 390 宽：两个页签的槽位控件都只排两行，且所有控件都留在卡片内。
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ['日常费用登记付款', '工资登记付款']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(toolbar).toBeVisible();
    await page.waitForTimeout(200);
    const rows = await toolbar.evaluate(el => {
      const tops = [...el.children].map(child => {
        const box = child.getBoundingClientRect();
        return { top: Math.round(box.top), right: Math.round(box.right) };
      });
      // 同一行控件的高度不同（下拉 34px、导出按钮 40px），顶边会差几个像素，按 8px 容差归并成一行。
      const lineTops: number[] = [];
      for (const top of tops.map(item => item.top).sort((a, b) => a - b)) {
        if (lineTops.length === 0 || top - lineTops[lineTops.length - 1] > 8) lineTops.push(top);
      }
      return { lines: lineTops.length, lineTops, overflow: tops.some(item => item.right > Math.round(el.getBoundingClientRect().right) + 1) };
    });
    expect(rows.lines, `${tab} 工具条行数 ${JSON.stringify(rows.lineTops)}`).toBeLessThanOrEqual(2);
    expect(rows.overflow, `${tab} 工具条横向溢出`).toBe(false);
  }
  expect(await header.evaluate(el => el.getBoundingClientRect().height)).toBeLessThan(260);
  await page.setViewportSize({ width: 1262, height: 900 });
});
