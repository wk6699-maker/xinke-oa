/**
 * 工资付款笔级模型的浏览器端到端用例：登记付款弹窗的上下文、校验与幂等，
 * 以及「两笔登记 → 核实第一笔 → 撤销 → 全部核实」的完整链路。
 * 记录级状态只由笔级明细重算，所以这里断言的都是新模型的三态。
 */
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId = '';
const VITE = 'http://127.0.0.1:5308';
// 工资面板默认按当前月份筛选，种子记录必须落在同一个月才看得见。
const MONTH = new Date().toLocaleDateString('sv-SE').slice(0, 7);
test.describe.configure({ mode: 'serial' });
const salary = (patch: Record<string, number> = {}) => ({ ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), ...patch });
const money = (minor: number) => (minor / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

test.beforeAll(async () => {
  api = await inventoryFixture(18981);
  for (const name of ['张三', '仓管']) await api.request('/api/payroll/commands', { type: 'employeeCreate', name });
  const funds = await api.request('/api/funds/accounts');
  const saved = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'payroll-payments-account', version: funds.body.version, data: { name: '工资付款账户', kind: 'bank', ownership: 'corporate', custodian: 'Fixture', institution: 'Bank', last4: '0000', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [{ userId: 'admin', rights: ['view', 'post', 'reconcile', 'export'] }] } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  accountId = (await api.request('/api/funds/accounts')).body.accounts.find((account: { name: string }) => account.name === '工资付款账户').id;
  expect(accountId).toBeTruthy();
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5308', '--strictPort'], { windowsHide: true, env: { ...process.env, VITE_API_TARGET: api.baseURL }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(VITE)).ok) return; } catch { /* Wait for Vite. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Vite未启动');
});
test.afterAll(async () => { if (vite && vite.exitCode === null) { vite.kill(); await new Promise(resolve => vite.once('exit', resolve)); } await api?.close(); });

async function signIn(page: Page) {
  await page.goto(VITE);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}
// 侧栏父级按钮是 toggle：用例会在同一条链路里来回切换工资页与资金核实页，
// 直接点父级会把已展开的子项折叠掉，所以按 aria-expanded 判一次再点，做成幂等。
async function openSub(page: Page, parent: string, child: string) {
  const sidebar = page.locator('.app-sidebar');
  const parentButton = sidebar.getByRole('button', { name: parent, exact: true });
  if ((await parentButton.getAttribute('aria-expanded')) !== 'true') await parentButton.click();
  await sidebar.getByRole('button', { name: child, exact: true }).click();
}
// 票 06：「工资管理」不再是侧栏一级项，改走台账组的「公司费用管理」→「工资管理」页签。
async function openPayroll(page: Page) {
  await openSub(page, '公司台账管理', '公司费用管理');
  await page.getByRole('tab', { name: '工资管理', exact: true }).click();
}
// 票 05 起付款入口只在「公司费用付款管理」的工资记录页签：切到那个页签并展开折叠面板。
async function openBoardPayroll(page: Page) {
  // 票 06：板块的侧栏路径是公司台账管理 → 公司费用管理。
  await openSub(page, '公司台账管理', '公司费用管理');
  await page.getByRole('tab', { name: '工资记录', exact: true }).click();
  const panel = page.locator('.company-expense-analysis-panel');
  const collapseHead = panel.locator('.panel-collapse-head');
  if ((await collapseHead.getAttribute('aria-expanded')) !== 'true') await collapseHead.click();
  return panel;
}
async function openHistory(page: Page) {
  await openSub(page, '财务管理', '资金账户管理');
  await page.getByRole('tab', { name: '资金核实', exact: true }).click();
}
// Modal 组件没有 role="dialog"，只能按标题过滤 .modal。
const paymentDialog = (page: Page) => page.locator('.modal').filter({ has: page.getByRole('heading', { name: '登记工资付款', exact: true }) });
const reviewDialog = (page: Page) => page.locator('.modal').filter({ has: page.getByRole('heading', { name: '核实归属', exact: true }) });
const revokeDialog = (page: Page) => page.locator('.modal').filter({ has: page.getByRole('heading', { name: '撤销核实', exact: true }) });
const historyPanel = (page: Page) => page.getByRole('tabpanel', { name: '资金核实', exact: true });
const historyRow = (page: Page, amount: string) => historyPanel(page).locator('.funds-history-table tbody tr').filter({ hasText: amount });
const payrollRow = (page: Page, employee: string) => page.locator('.payroll-table tbody tr').filter({ hasText: employee });
// 公司费用付款管理工资记录页签的行（表头复用 .profit-analysis-row，排除掉才是数据行）。
const boardRow = (page: Page, employee: string) => page.locator('.company-expense-analysis-panel .profit-analysis-row:not(.profit-analysis-head)').filter({ hasText: employee });
const ledgerMinor = async () => (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body.closingMinor;
const payrollRecord = async (employeeName: string) => (await api.request('/api/payroll')).body.records.find((item: { employeeName: string }) => item.employeeName === employeeName);
async function saveSalary(employee: string, note: string) {
  const id = (await api.request('/api/payroll')).body.employees.find((item: { name: string }) => item.name === employee).id;
  const saved = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: id, month: MONTH, ...salary({ base: 1000 }), note } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  return saved.body.result;
}
async function uploadProof(dialog: ReturnType<typeof paymentDialog>, label: string, name: string) {
  await dialog.getByLabel(label, { exact: true }).setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('e2e proof') });
}
// 弹窗与日常费用付款弹窗同形：汇总、明细表、内嵌表单三段，表单默认收起，
// 所以要登记一笔得先在明细表下方点开「登记付款」入口。表单内的提交按钮同名，
// 只能按所在容器区分：入口是 .payroll-payment-add，提交在 form 里。
const openPaymentForm = async (dialog: ReturnType<typeof paymentDialog>) => {
  await dialog.locator('.payroll-payment-add').click();
  await expect(dialog.getByLabel('工资付款金额', { exact: true })).toBeVisible();
};
const submitButton = (dialog: ReturnType<typeof paymentDialog>) => dialog.locator('form').getByRole('button', { name: '登记付款', exact: true });
// 弹窗里有两个「关闭」：头部 X 图标的 aria-label 也是「关闭」，按名字找会撞上两个元素。
// 底栏那个是 .small-btn，按类名 + 文本定位才唯一。
const closeButton = (dialog: ReturnType<typeof paymentDialog>) => dialog.locator('.small-btn').filter({ hasText: '关闭' });
async function registerPayment(page: Page, employee: string, expectedDefault: string, amount: string, expectedRows: number) {
  await boardRow(page, employee).getByRole('button', { name: '登记付款', exact: true }).click();
  const dialog = paymentDialog(page);
  await openPaymentForm(dialog);
  await expect(dialog.getByLabel('工资付款金额', { exact: true })).toHaveValue(expectedDefault);
  await dialog.getByLabel('工资付款金额', { exact: true }).fill(amount);
  await dialog.getByLabel('工资付款方式', { exact: true }).selectOption(accountId);
  await uploadProof(dialog, '上传工资付款凭证', '工资付款凭证.txt');
  await submitButton(dialog).click();
  // 保存后表单收起、弹窗留着：刚登记的那一笔立刻出现在明细表里。
  await expect(dialog.locator('.payroll-payment-list tbody tr')).toHaveCount(expectedRows);
  // 本用例每笔都把剩余额度登记完，剩余为 0 时入口按钮就该消失；还有余额时才在。
  await expect(dialog.locator('.payroll-payment-add')).toHaveCount(0);
  await closeButton(dialog).click();
  await expect(dialog).toHaveCount(0);
}

test('登记付款弹窗拉上下文、拒绝超限金额并在网络失败后复用操作 ID', async ({ page }) => {
  test.setTimeout(120000);
  await saveSalary('张三', '弹窗交互用例');

  await signIn(page);
  await openPayroll(page);
  const row = payrollRow(page, '张三');
  // 票 05：工资管理页没有行内登记付款入口，付款统一走公司费用付款管理的工资记录页签。
  await expect(row.getByRole('button', { name: '登记付款', exact: true })).toHaveCount(0);
  await openBoardPayroll(page);
  await boardRow(page, '张三').getByRole('button', { name: '登记付款', exact: true }).click();
  const dialog = paymentDialog(page);
  // 上下文：应发 / 已登记 / 未登记三段金额来自只读上下文接口，而不是列表数据。
  await expect(dialog.locator('.payroll-payment-target')).toHaveText(`张三 · ${MONTH} 工资`);
  await expect(dialog.locator('.payroll-payment-figures')).toContainText(`应发¥${money(100000)}`);
  await expect(dialog.locator('.payroll-payment-figures')).toContainText(`已登记¥${money(0)}`);
  await expect(dialog.locator('.payroll-payment-figures')).toContainText(`未登记¥${money(100000)}`);
  // 明细表先给出现状，表单默认收起，点开才出现金额输入。
  await expect(dialog.locator('.payroll-payment-list')).toContainText('暂无付款记录');
  await expect(dialog.getByLabel('工资付款金额', { exact: true })).toHaveCount(0);
  await openPaymentForm(dialog);
  const amount = dialog.getByLabel('工资付款金额', { exact: true });
  await expect(amount).toHaveValue('1000.00');

  // 金额超限：输入框上限就是未登记金额，超额时提交按钮不可用。
  await expect(amount).toHaveAttribute('max', '1000');
  await amount.fill('1000.01');
  await expect(submitButton(dialog)).toBeDisabled();
  // 服务端同样拒绝：绕过浏览器直接发一条超额命令，返回中文校验文案且不落库。
  const context = (await api.request(`/api/payroll/payment?id=${(await payrollRecord('张三')).id}`)).body;
  const rejected = await api.request('/api/payroll/commands', { type: 'payroll.payment.register', operationId: 'over-limit', data: { id: context.id, fingerprint: context.fingerprint, amount: 1000.01, date: '2026-12-09', method: '银行转账', accountId, note: '', attachments: [] } });
  expect(rejected.status).toBe(400);
  expect(rejected.body.error).toBe('付款金额不得超过未付金额');
  expect((await payrollRecord('张三')).paymentRecords).toHaveLength(0);

  await amount.fill('400');
  await dialog.getByLabel('工资付款方式', { exact: true }).selectOption(accountId);
  await uploadProof(dialog, '上传工资付款凭证', '工资付款凭证.txt');
  await expect(submitButton(dialog)).toBeEnabled();

  // 网络失败（请求根本没到服务端）：重试必须复用同一个操作 ID，否则会重复登记。
  const sent: { operationId: string }[] = [];
  await page.route('**/api/payroll/commands', async route => {
    const body = route.request().postDataJSON();
    if (body?.type !== 'payroll.payment.register') return route.continue();
    sent.push(body);
    if (sent.length === 1) return route.abort('failed');
    return route.continue();
  });
  await submitButton(dialog).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).toBeVisible();
  await submitButton(dialog).click();
  // 成功后表单收起、弹窗留着，明细表里立刻有这一笔；关掉弹窗才回到列表。
  await expect(dialog.locator('.payroll-payment-list tbody tr')).toHaveCount(1);
  await expect(dialog.locator('.payroll-payment-list')).toContainText('400.00');
  await expect(dialog.locator('.payroll-payment-add')).toBeVisible();
  await closeButton(dialog).click();
  await expect(dialog).toHaveCount(0);
  await page.unroute('**/api/payroll/commands');
  expect(sent).toHaveLength(2);
  expect(sent[1].operationId).toBe(sent[0].operationId);
  const record = await payrollRecord('张三');
  expect(record.paymentRecords).toHaveLength(1);
  expect(record.paymentRecords[0].amount).toBe(400);
  expect(record.status).toBe('unpaid');
  await expect(boardRow(page, '张三').locator('[data-label="状态"]')).toHaveText('未付清');

  // 响应丢失但服务端已落库：再点一次必须提示刷新，而不是拿旧指纹重复登记。
  await boardRow(page, '张三').getByRole('button', { name: '登记付款', exact: true }).click();
  const next = paymentDialog(page);
  // 上一笔 400 已登记，明细表里已经有一行。
  await expect(next.locator('.payroll-payment-list tbody tr')).toHaveCount(1);
  await openPaymentForm(next);
  // 未登记余额只剩 600，默认金额随上下文更新。
  await expect(next.getByLabel('工资付款金额', { exact: true })).toHaveValue('600.00');
  await next.getByLabel('工资付款方式', { exact: true }).selectOption(accountId);
  await uploadProof(next, '上传工资付款凭证', '工资付款凭证.txt');
  const retried: unknown[] = [];
  await page.route('**/api/payroll/commands', async route => {
    const body = route.request().postDataJSON();
    if (body?.type !== 'payroll.payment.register') return route.continue();
    retried.push(body);
    // 服务端已经受理并落库，但响应在回程丢失：浏览器只能看到失败。
    const response = await route.fetch();
    expect(response.ok(), await response.text()).toBe(true);
    await route.abort('failed');
  });
  await submitButton(next).click();
  await expect(next.getByRole('alert')).toBeVisible();
  await submitButton(next).click();
  await expect(next.getByRole('alert')).toContainText('数据已变化，请刷新后重试');
  await page.unroute('**/api/payroll/commands');
  expect(retried).toHaveLength(1);
  const after = await payrollRecord('张三');
  expect(after.paymentRecords.map((payment: { amount: number }) => payment.amount).sort()).toEqual([400, 600]);
  expect(after.status).toBe('unpaid');
});

test('两笔登记后核实第一笔只减一笔余额，撤销核实回滚，全部核实后变已发放', async ({ page }) => {
  test.setTimeout(180000);
  await saveSalary('仓管', '完整链路');
  // 登记只是业务状态，未核实就不进资金余额。
  expect(await ledgerMinor()).toBe(100000);

  await signIn(page);
  await openPayroll(page);
  const row = payrollRow(page, '仓管');
  await expect(row.getByRole('button', { name: '登记付款', exact: true })).toHaveCount(0);
  // 付款入口在「公司费用付款管理」的工资记录页签；列表本身不再展示付款笔数。
  await openBoardPayroll(page);
  await registerPayment(page, '仓管', '1000.00', '800', 1);
  await expect(boardRow(page, '仓管').locator('[data-label="状态"]')).toHaveText('未付清');
  expect((await payrollRecord('仓管')).paymentRecords).toHaveLength(1);
  await registerPayment(page, '仓管', '200.00', '200', 2);
  expect((await payrollRecord('仓管')).paymentRecords).toHaveLength(2);
  expect(await ledgerMinor()).toBe(100000);

  // 资金核实页：两笔工资付款各一条待核实证据，来源 key 互不相同。
  await openHistory(page);
  await expect(historyRow(page, '800.00')).toContainText('待核实');
  await expect(historyRow(page, '200.00')).toContainText('待核实');
  await historyRow(page, '800.00').getByRole('button', { name: '核实归属', exact: true }).click();
  const review = reviewDialog(page);
  // 工资付款是单账户来源：账户锁定、金额只读，且必须上传核实凭证。
  await expect(review.getByLabel('资金账户', { exact: true })).toHaveValue(accountId);
  await expect(review.getByLabel('资金账户', { exact: true })).toBeDisabled();
  await expect(review.getByRole('button', { name: '确认核实', exact: true })).toBeDisabled();
  await review.getByLabel('核实依据 / 驳回原因').fill('第一笔已到账');
  await uploadProof(review, '上传核实凭证', '核实凭证.txt');
  await expect(review.getByRole('button', { name: '确认核实', exact: true })).toBeEnabled();
  await review.getByRole('button', { name: '确认核实', exact: true }).click();
  await expect(review).toHaveCount(0);
  // 只减第一笔的 800 元。
  expect(await ledgerMinor()).toBe(20000);
  await expect(historyRow(page, '800.00')).toContainText('已核实');
  await expect(historyRow(page, '200.00')).toContainText('待核实');

  // 核实第一笔不会把整条记录判成已发放：第二笔仍未核实。
  await openPayroll(page);
  await expect(row.locator('.payroll-status')).toHaveText('未付清');
  await openHistory(page);
  await historyRow(page, '800.00').getByRole('button', { name: '撤销核实', exact: true }).click();
  const revoke = revokeDialog(page);
  await revoke.getByLabel('撤销原因').fill('核实错了，撤销重来');
  await revoke.getByRole('button', { name: '确认撤销', exact: true }).click();
  await expect(revoke).toHaveCount(0);
  expect(await ledgerMinor()).toBe(100000);
  await expect(historyRow(page, '800.00')).toContainText('待核实');

  // 全部核实后记录级才变已发放，余额减到零。
  for (const amount of ['800.00', '200.00']) {
    await historyRow(page, amount).getByRole('button', { name: '核实归属', exact: true }).click();
    const confirm = reviewDialog(page);
    await confirm.getByLabel('核实依据 / 驳回原因').fill(`${amount} 已到账`);
    await uploadProof(confirm, '上传核实凭证', '核实凭证.txt');
    await confirm.getByRole('button', { name: '确认核实', exact: true }).click();
    await expect(confirm).toHaveCount(0);
  }
  expect(await ledgerMinor()).toBe(0);
  await openPayroll(page);
  await expect(row.locator('.payroll-status')).toHaveText('已发放');
  // 发放日期与笔数只在工资条详情里，列表不再展示。
  await expect(row.locator('.payroll-paid-date')).toHaveCount(0);
  expect((await payrollRecord('仓管')).paymentRecords).toHaveLength(2);
});
