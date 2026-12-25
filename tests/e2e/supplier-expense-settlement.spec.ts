import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 01：手工成本并入上下游付款管理。
 *
 * 覆盖：
 * - 老数据（无 sourceId、无 recordNumber）读路径补发「供应商费用单据」编号，和采购单号区分；
 * - 手工成本进上下游付款管理同列表，采购单行「费用类型」—、原「采购单据」列已改名「费用单据」；
 * - 供应商文本匹配同名档案就挂档案，匹配不上标「未匹配供应商」且不新建档案；
 * - 进销存自动生成的成本（有 sourceId）不进结算列表；
 * - 客户详情新增的手工成本（无 sourceId）立刻出现在结算列表并可点开成本详情；
 * - 供应商筛选、日期筛选、汇总金额、退货冲抵 0、CSV 导出带两类行。
 */

const APP = 'http://127.0.0.1:5282';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

type Cost = {
  id: string; docId: string; clientId: string; supplier?: string; reimburser?: string; costType?: string;
  amount: number; paymentStatus?: string; note?: string; createdAt: string; attachments?: unknown[];
  sourceId?: string; recordNumber?: string;
};
type ExpenseDto = { id: string; supplier: string; costType: string; amount: number; recordNumber: string };

const legacyMatched: Cost = {
  id: 'legacy-matched', docId: 'fee', clientId: 'client', supplier: '旧供应商', reimburser: '陈思远',
  costType: '硬件成本', amount: 66, paymentStatus: 'unpaid', note: '存量手工成本', createdAt: '2026-09-20T02:00:00.000Z', attachments: [],
};
const legacyUnmatched: Cost = {
  id: 'legacy-unmatched', docId: 'fee', clientId: 'client', supplier: '散装施工队', reimburser: '陈思远',
  costType: '施工费用', amount: 20, paymentStatus: 'unpaid', note: '未匹配供应商的手工成本', createdAt: '2026-09-21T02:00:00.000Z', attachments: [],
};
const autoExpense: Cost = {
  id: 'auto-expense', docId: 'fee', clientId: 'client', sourceId: 'auto-doc',
  costType: '商品出库', amount: 5, note: '进销存自动成本', createdAt: '2026-09-22T02:00:00.000Z', attachments: [],
};

let purchaseId = '';
let purchaseNumber = '';
const legacyNumbers: Record<string, string> = {};

async function login(page: import('@playwright/test').Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}

/** 打开上下游付款管理：财务管理分组可能已展开（从结算页跳走再回来时），此时再点会把分组收起。 */
async function openSettlement(sidebar: import('@playwright/test').Locator) {
  const entry = sidebar.getByRole('button', { name: '上下游付款管理', exact: true });
  const financial = sidebar.getByRole('button', { name: '财务管理', exact: true });
  if ((await financial.getAttribute('aria-expanded')) !== 'true') await financial.click();
  await entry.click();
}

test.beforeAll(async () => {
  api = await inventoryFixture(18985);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5282', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  // 模拟升级前的老数据：只含原始字段，没有 recordNumber，且直接写库绕过服务端归一化。
  await api.updatePersistedPayload(payload => {
    payload.costs = [structuredClone(legacyMatched), structuredClone(legacyUnmatched), structuredClone(autoExpense)];
    payload.costTypes = ['硬件成本', '施工费用'];
    payload.reimbursers = ['陈思远'];
  });

  const product = await api.command({ type: 'product.save', data: { name: '费用单据并入商品', unit: '台' } });
  expect(product.status).toBe(200);
  const suppliersView = await api.request('/api/inventory');
  const oldSupplier = suppliersView.body.suppliers.find((item: { name: string }) => item.name === '旧供应商');
  expect(oldSupplier).toBeTruthy();
  const saved = await api.command({
    type: 'document.save',
    data: { kind: 'purchase', supplierId: oldSupplier.id, date: '2026-10-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] },
  });
  expect(saved.status).toBe(200);
  purchaseId = saved.body.result.id;
  expect((await api.command({ type: 'document.confirm', data: { id: purchaseId, version: saved.body.result.version } })).status).toBe(200);

  // 读路径已补发编号：采购单号与手工成本「供应商费用单据」号都存在且互不相同。
  const inventory = await api.request('/api/inventory');
  purchaseNumber = inventory.body.documents.find((doc: { id: string }) => doc.id === purchaseId).recordNumber;
  const expenses: ExpenseDto[] = inventory.body.supplierExpenses;
  expect(expenses.map(expense => expense.id).sort()).toEqual(['legacy-matched', 'legacy-unmatched']);
  for (const expense of expenses) {
    expect(expense.recordNumber).toBeTruthy();
    expect(expense.recordNumber).not.toBe(purchaseNumber);
    legacyNumbers[expense.id] = expense.recordNumber;
  }
  expect(new Set([...Object.values(legacyNumbers), purchaseNumber]).size).toBe(3);
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('手工成本从客户详情新增后立即并入上下游付款管理', async ({ page }) => {
  test.setTimeout(120000);
  await login(page);
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.getByRole('button', { name: '添加成本', exact: true }).click();
  const modal = page.locator('.modal').filter({ has: page.getByRole('heading', { name: /添加成本费用/ }) });
  await expect(modal).toBeVisible();
  await modal.getByLabel('供应商', { exact: true }).selectOption('旧供应商');
  await modal.getByLabel('报销人', { exact: true }).selectOption('陈思远');
  await modal.getByLabel('费用类型', { exact: true }).selectOption('硬件成本');
  await modal.getByLabel('时间选择', { exact: true }).fill('2026-11-20');
  await modal.getByLabel('成本费用（元）', { exact: true }).fill('88');
  await modal.getByLabel('付款状态', { exact: true }).selectOption('unpaid');
  await modal.getByPlaceholder('填写成本费用说明').fill('e2e手工成本');
  await modal.getByRole('button', { name: '保存成本费用', exact: true }).click();
  await expect(modal).toHaveCount(0);

  // 前端保存是异步同步到服务端的，轮询等服务端落盘。
  let created: Cost | undefined;
  await expect.poll(async () => {
    const state = await api.request('/api/state');
    created = state.body.payload.costs.find((cost: Cost) => cost.note === 'e2e手工成本');
    return Boolean(created);
  }).toBe(true);
  const state = await api.request('/api/state');
  expect(created!.sourceId ?? '').toBe('');
  expect(created!.supplier).toBe('旧供应商');
  expect(created!.costType).toBe('硬件成本');
  expect(created!.amount).toBe(88);
  // 服务端已补发「供应商费用单据」编号（非采购单号 CB- 前缀），不是前端临时拼的。
  expect(created!.recordNumber).toMatch(/^(?!CB-)[A-Z]{2}-20261120-\d{5}$/);
  const newNumber = created!.recordNumber as string;

  const inventory = await api.request('/api/inventory');
  const newExpense: ExpenseDto = inventory.body.supplierExpenses.find((expense: ExpenseDto) => expense.id === created!.id);
  expect(newExpense.recordNumber).toBe(newNumber);
  // 匹配不上同名档案的手工成本没有自动新建供应商档案。
  expect(inventory.body.suppliers.some((supplier: { name: string }) => supplier.name === '散装施工队')).toBe(false);
  expect(state.body.payload.suppliers).toEqual(['旧供应商']);
  // 进销存自动生成的成本不迁移到结算列表。
  expect(inventory.body.supplierExpenses.map((expense: ExpenseDto) => expense.id)).not.toContain('auto-expense');

  await openSettlement(sidebar);
  const settlement = page.getByRole('region', { name: '上下游付款管理', exact: true });
  await expect(settlement).toBeVisible();
  // 票 27：上下游付款管理页首列表头改名「上下游」（只改表头文字，列内数据仍为往来单位名称）。
  await expect(settlement.locator('thead th')).toHaveText(['上下游', '费用类型', '费用单据', '应付', '已付款', '退货冲抵', '未付款', '操作']);
  await expect(settlement.locator('tbody tr')).toHaveCount(4);
  await expect(settlement).not.toContainText(autoExpense.note as string);

  // 采购单行：费用类型「—」，采购单号在「费用单据」列。
  const purchaseRow = settlement.locator('tbody tr').filter({ hasText: purchaseNumber });
  await expect(purchaseRow).toHaveCount(1);
  await expect(purchaseRow.locator('td').nth(0)).toHaveText('旧供应商');
  await expect(purchaseRow.locator('td').nth(1)).toHaveText('—');
  await expect(purchaseRow.locator('td').nth(2)).toHaveText(purchaseNumber);
  await expect(purchaseRow.locator('td').nth(3)).toHaveText('100.00');
  await expect(purchaseRow.locator('td').nth(4)).toHaveText('0.00');
  await expect(purchaseRow.locator('td').nth(5)).toHaveText('0.00');
  await expect(purchaseRow.locator('td').nth(6)).toHaveText('100.00');

  // 新增的手工成本行：供应商档案名、费用类型、供应商费用单据号、金额。
  const newRow = settlement.locator('tbody tr').filter({ hasText: newNumber });
  await expect(newRow).toHaveCount(1);
  await expect(newRow.locator('td').nth(0)).toHaveText('旧供应商');
  await expect(newRow.locator('td').nth(1)).toHaveText('硬件成本');
  await expect(newRow.locator('td').nth(2)).toHaveText(newNumber);
  await expect(newRow.locator('td').nth(3)).toHaveText('88.00');
  await expect(newRow.locator('td').nth(4)).toHaveText('0.00');
  await expect(newRow.locator('td').nth(5)).toHaveText('0.00');
  await expect(newRow.locator('td').nth(6)).toHaveText('88.00');

  // 票 32：点单据编号带筛选条件跳回客户成本明细，而不是打开费用单据详情弹窗。
  await newRow.getByRole('button', { name: newNumber }).click();
  await expect(page.getByRole('dialog', { name: '费用单据详情', exact: true })).toHaveCount(0);
  await expect(page.locator('.cost-record-select')).toHaveValue('fee');
  // 前端本地新增的成本还没被服务端补发编号（等下一次轮询才带回 recordNumber），按成本 id 定位行。
  const jumpedCostRow = page.locator('#cost-record-' + created!.id);
  await expect(jumpedCostRow).toBeVisible();
  await expect(jumpedCostRow).toContainText('e2e手工成本');
  await expect(jumpedCostRow).toHaveClass(/cost-record-target/);
  // 回到上下游付款管理，继续下面的断言。
  await openSettlement(sidebar);
  await expect(settlement).toBeVisible();

  // 票 32：点采购单行的单据编号带筛选条件跳到采购入库列表（sourceAsList），不打开详情弹窗。
  await purchaseRow.getByRole('button', { name: purchaseNumber }).click();
  await expect(page.getByRole('dialog', { name: '单据详情', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '搜索进销存', exact: true })).toHaveValue(purchaseId);
  await expect(page.locator('.inventory-purchase-table tbody tr')).toHaveCount(1);
  await expect(page.locator('.inventory-purchase-table tbody tr')).toContainText(purchaseNumber);
  await openSettlement(sidebar);
  await expect(settlement).toBeVisible();

  // 老数据手工成本行：已补发供应商费用单据号；文本匹配不上档案的标「未匹配供应商」。
  const legacyRow = settlement.locator('tbody tr').filter({ hasText: legacyNumbers['legacy-matched'] });
  await expect(legacyRow).toHaveCount(1);
  await expect(legacyRow.locator('td').nth(0)).toHaveText('旧供应商');
  await expect(legacyRow.locator('td').nth(1)).toHaveText('硬件成本');
  await expect(legacyRow.locator('td').nth(2)).toHaveText(legacyNumbers['legacy-matched']);
  await expect(legacyRow.locator('td').nth(3)).toHaveText('66.00');
  const unmatchedRow = settlement.locator('tbody tr').filter({ hasText: '未匹配供应商' });
  await expect(unmatchedRow).toHaveCount(1);
  await expect(unmatchedRow.locator('td').nth(0)).toContainText('未匹配供应商');
  await expect(unmatchedRow.locator('td').nth(1)).toHaveText('施工费用');
  await expect(unmatchedRow.locator('td').nth(2)).toHaveText(legacyNumbers['legacy-unmatched']);
  await expect(unmatchedRow.locator('td').nth(3)).toHaveText('20.00');
  // 手工成本退货冲抵为 0。
  await expect(unmatchedRow.locator('td').nth(5)).toHaveText('0.00');

  // 金额合计含两类行：100 + 88 + 66 + 20 = 274。
  const summary = settlement.getByLabel('上下游付款管理金额统计');
  await expect(summary.locator('strong').nth(0)).toHaveText('¥274.00');
  await expect(summary.locator('strong').nth(1)).toHaveText('¥0.00');
  await expect(summary.locator('strong').nth(2)).toHaveText('¥0.00');
  await expect(summary.locator('strong').nth(3)).toHaveText('¥274.00');

  // 搜索（含费用类型列）；按供应商筛选同时命中采购单与手工成本。
  const search = settlement.locator('input[aria-label="搜索进销存"]');
  await search.fill('施工费用');
  await expect(settlement.locator('tbody tr')).toHaveCount(1);
  await search.fill('');
  await expect(settlement.locator('tbody tr')).toHaveCount(4);

  // 供应商筛选：旧供应商同时命中采购单、新手工成本与老手工成本；未匹配供应商的手工成本被排除。
  await settlement.locator('select[aria-label="结算供应商筛选"]').selectOption({ label: '旧供应商' });
  await expect(settlement.locator('tbody tr')).toHaveCount(3);
  await expect(settlement.locator('tbody')).toContainText(purchaseNumber);
  await expect(settlement.locator('tbody')).toContainText(newNumber);
  await expect(settlement.locator('tbody')).toContainText(legacyNumbers['legacy-matched']);
  await expect(settlement.locator('tbody')).not.toContainText(legacyNumbers['legacy-unmatched']);
  await expect(settlement.getByLabel('上下游付款管理金额统计').locator('strong').nth(0)).toHaveText('¥254.00');
  // 清除筛选同时清掉供应商条件，恢复全部四行。
  await settlement.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(settlement.locator('tbody tr')).toHaveCount(4);
  await expect(settlement.locator('select[aria-label="结算供应商筛选"]')).toHaveValue('');

  // 日期筛选：只保留手工成本（2026-09-20 ~ 2026-09-21），采购单（2026-10-02）与新增手工成本（2026-11-20）被排除。
  await settlement.getByRole('button', { name: '筛选', exact: true }).click();
  await settlement.getByLabel('开始日期').fill('2026-09-20');
  await settlement.getByLabel('结束日期').fill('2026-09-21');
  await settlement.getByRole('button', { name: '确定', exact: true }).click();
  await expect(settlement.locator('tbody tr')).toHaveCount(2);
  await expect(settlement.locator('tbody')).toContainText(legacyNumbers['legacy-matched']);
  await expect(settlement.locator('tbody')).toContainText(legacyNumbers['legacy-unmatched']);
  await expect(settlement.getByLabel('上下游付款管理金额统计').locator('strong').nth(0)).toHaveText('¥86.00');
  await settlement.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(settlement.locator('tbody tr')).toHaveCount(4);

  // 导出的 CSV 同时带采购单与手工成本行（含新列头与费用类型）。
  const downloadPromise = page.waitForEvent('download');
  await settlement.getByRole('button', { name: '导出' }).click();
  const download = await downloadPromise;
  const fs = await import('node:fs/promises');
  const csv = await fs.readFile(await download.path(), 'utf8');
  expect(csv).toContain('"上下游","费用类型","费用单据"');
  expect(csv).toContain(purchaseNumber);
  expect(csv).toContain(newNumber);
  expect(csv).toContain(legacyNumbers['legacy-matched']);
  expect(csv).toContain(legacyNumbers['legacy-unmatched']);
  expect(csv).toContain('"硬件成本"');
  expect(csv).toContain('"施工费用"');
  expect(csv).not.toContain('商品出库');
});
