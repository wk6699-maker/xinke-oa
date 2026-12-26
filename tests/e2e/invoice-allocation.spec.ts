import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { reloadAndWaitForApp } from './support/app-ready';

async function openSidebarGroup(page: Page, name: string) {
  // 父级按钮是 toggle：已展开时再点会收起子菜单，所以按 aria-expanded 判一次再点。
  const button = page.locator('.app-sidebar').getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let receiptAccountId: string;

/** 票 40：历史发票记录只能「查看」，详情弹窗纯只读——无输入控件、无修改 / 作废 / 删除按钮，窄屏不横向溢出。 */
async function expectReadOnlyInvoiceDetail(page: Page, testInfo: TestInfo, expected: string[]) {
  const modal = page.locator('.modal.invoice-detail-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('heading', { name: '发票详情', exact: true })).toBeVisible();
  for (const text of expected) await expect(modal).toContainText(text);
  await expect(modal.locator('input, select, textarea')).toHaveCount(0);
  await expect(modal.getByRole('button', { name: /修改|作废|删除/ })).toHaveCount(0);
  for (const width of [1280, 320, 390, 430]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    if (width === 320) await page.screenshot({ path: testInfo.outputPath('invoice-detail-320.png') });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}
test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120000);
  api = await inventoryFixture(18879);
  const accounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'invoice-receipt-account', version: accounts.version, data: { name: 'Invoice receipt cash', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 0, enabled: true, grants: [] } });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  receiptAccountId = (await api.request('/api/funds/accounts')).body.accounts.find(item => item.name === 'Invoice receipt cash').id;
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5219', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    let ready = false;
    try { ready = (await fetch('http://127.0.0.1:5219')).ok; } catch { /* startup */ }
      if (ready) {
        const warmup = await browser.newPage();
        try {
          await warmup.goto('http://127.0.0.1:5219');
          await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 90000 });
        } finally { await warmup.close(); }
        return;
      }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('business invoice pagination preserves selections and amounts across searches', async ({ page }) => {
  test.setTimeout(90000);
  const product = (await api.command({ type: 'product.save', data: { name: 'Pagination server', unit: '台' } })).body.result;
  const supplier = (await api.command({ type: 'supplier.save', data: { name: 'Pagination supplier' } })).body.result;
  const documents: { id: string; lineId: string }[] = [];
  for (let index = 0; index < 6; index++) {
    const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, invoiceStatus: 'vat13Special', supplierPaymentStatus: 'onAccount' }] } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    documents.push({ id: draft.body.result.id, lineId: draft.body.result.lines[0].id });
  }
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await page.locator('.invoice-document-table').getByRole('row').filter({ hasText: documents[0].id }).getByRole('button', { name: '登记', exact: true }).click();
  const dialog = page.locator('.invoice-allocation-form');
  const pagination = dialog.getByRole('navigation', { name: '业务来源分页' });
  const sourceTable = dialog.locator('table.invoice-source-table');
  await expect(sourceTable.locator('tbody tr')).toHaveCount(5);
  await expect(dialog.getByRole('checkbox', { name: `选择 ${documents[0].id} ${documents[0].lineId}`, exact: true })).toBeChecked();
  await dialog.getByLabel(`分配金额 ${documents[0].lineId}`, { exact: true }).fill('80');
  await pagination.getByRole('button', { name: '下一页' }).click();
  await expect(sourceTable.locator('tbody tr')).toHaveCount(1);
  await dialog.getByRole('checkbox', { name: `选择 ${documents[5].id} ${documents[5].lineId}`, exact: true }).check();
  await dialog.getByPlaceholder('搜索单据、商品、型号或费用记录').fill(documents[0].id);
  await expect(pagination).toContainText('已选择 2 笔业务');
  await expect(dialog.getByLabel(`分配金额 ${documents[0].lineId}`, { exact: true })).toHaveValue('80');
  await dialog.getByPlaceholder('搜索单据、商品、型号或费用记录').fill('no matching business');
  await expect(dialog).toContainText('暂无可登记业务');
  await expect(pagination).toContainText('已选择 2 笔业务');
  await dialog.getByLabel('发票号码', { exact: true }).fill('pagination-preserved-invoice');
  await dialog.getByLabel('发票总金额', { exact: true }).fill('180');
  await dialog.getByLabel('备注（必填）', { exact: true }).fill('Pagination test');
  await dialog.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await api.request('/api/inventory')).body;
  const invoice = saved.invoiceModel.invoices.find(item => item.number === 'pagination-preserved-invoice');
  expect(invoice).toBeTruthy();
  const allocations = saved.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id);
  expect(allocations).toHaveLength(2);
  expect(allocations.map(item => item.amountMinor).sort((a, b) => a - b)).toEqual([8000, 10000]);
});

test('purchase invoice status reads the intake product line without a ledger editor', async ({ page }) => {
  test.setTimeout(90000);
  const product = (await api.command({ type: 'product.save', data: { name: 'Invoice status source product', unit: '台' } })).body.result;
  const supplier = (await api.command({ type: 'supplier.save', data: { name: 'Invoice status source supplier' } })).body.result;
  const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, invoiceStatus: 'vat13Special', supplierPaymentStatus: 'onAccount' }] } });
  expect(draft.status, JSON.stringify(draft.body)).toBe(200);
  const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  const table = page.locator('.invoice-document-table');
  await expect(table.getByRole('columnheader', { name: '上下游', exact: true })).toBeVisible();
  const row = table.getByRole('row').filter({ hasText: draft.body.result.id });
  // 采购收票的列序是 单据/日期/上下游/商品/型号/数量/发票状态/…，按表头定位，
  // 不再用固定下标，避免再加列时错位。
  const invoiceStatus = (await table.getByRole('columnheader').allTextContents()).findIndex(header => header.trim() === '发票状态');
  expect(invoiceStatus).toBeGreaterThan(0);
  await expect(row.getByRole('cell').nth(invoiceStatus)).toHaveText('13%专票');
  await expect(row.getByRole('cell').nth(invoiceStatus).locator('select')).toHaveCount(0);
  // 票 27：采购收票页签每行都有「查看」与「登记」两个按钮。
  await expect(row.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '登记', exact: true })).toBeVisible();
  await reloadAndWaitForApp(page);
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: draft.body.result.id }).getByRole('cell').nth(invoiceStatus)).toHaveText('13%专票');
  const editable = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, invoiceStatus: 'vat13Special', supplierPaymentStatus: 'onAccount' }] } });
  expect(editable.status, JSON.stringify(editable.body)).toBe(200);
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).click();
  const purchaseRow = page.locator('.inventory-purchase-table').getByRole('row').filter({ hasText: editable.body.result.id });
  await expect(page.locator('.inventory-purchase-table').getByRole('columnheader', { name: '发票状态', exact: true })).toBeVisible();
  await expect(purchaseRow).toContainText('13%专票');
  await purchaseRow.getByRole('button', { name: '编辑', exact: true }).click();
  const picker = page.getByRole('combobox', { name: '上下游', exact: true });
  await expect(picker).toHaveValue(supplier.name);
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('listbox', { name: '上下游选择列表', exact: true })).toHaveCount(0);
  await picker.click();
  await expect(page.getByRole('listbox', { name: '上下游选择列表', exact: true })).toBeVisible();
  const requirement = page.getByLabel('采购发票', { exact: true });
  await expect(requirement.locator('option[value="unknown"]')).toHaveCount(0);
  expect(await requirement.locator('option').allTextContents()).not.toContain('未确定');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  const unselected = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, supplierPaymentStatus: 'onAccount' }] } });
  expect(unselected.status, JSON.stringify(unselected.body)).toBe(200);
  await reloadAndWaitForApp(page);
  await page.locator('.inventory-purchase-table').getByRole('row').filter({ hasText: unselected.body.result.id }).getByRole('button', { name: '编辑', exact: true }).click();
  await expect(requirement).toHaveValue('unknown');
  await expect(requirement.locator('option[value="unknown"]')).toHaveText('请选择');
  await requirement.selectOption('excluded');
  await expect(requirement.locator('option[value="unknown"]')).toHaveCount(0);
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  const unknownDraft = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, invoiceStatus: 'unknown', supplierPaymentStatus: 'onAccount' }] } });
  expect(unknownDraft.status, JSON.stringify(unknownDraft.body)).toBe(200);
  const confirmedUnknown = await api.command({ type: 'document.confirm', data: { id: unknownDraft.body.result.id, version: unknownDraft.body.result.version } });
  expect(confirmedUnknown.status, JSON.stringify(confirmedUnknown.body)).toBe(200);
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: draft.body.result.id })).toBeVisible();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: unknownDraft.body.result.id })).toHaveCount(0);
  await expect(page.locator('.invoice-document-table').getByText('请选择', { exact: true })).toHaveCount(0);
  if (!await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).isVisible()) await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).click();
  await reloadAndWaitForApp(page);
  const unknownRow = page.locator('.inventory-purchase-table').getByRole('row').filter({ hasText: unknownDraft.body.result.id });
  await unknownRow.getByRole('button', { name: '请选择', exact: true }).click();
  const statusDialog = page.getByRole('dialog', { name: '采购发票状态', exact: true });
  await statusDialog.getByLabel('采购发票状态 1', { exact: true }).selectOption('vat3Special');
  await expect(statusDialog.getByLabel('采购发票状态 1', { exact: true })).toHaveValue('vat3Special');
  await expect(statusDialog.locator('option[value="unknown"]')).toHaveCount(0);
  await expect(unknownRow.getByRole('button', { name: '请选择', exact: true })).toBeVisible();
  await statusDialog.getByRole('button', { name: '确定', exact: true }).click();
  await expect(statusDialog).toHaveCount(0);
  await expect(unknownRow.getByRole('button', { name: '3%专票', exact: true })).toBeVisible();
  await reloadAndWaitForApp(page);
  await expect(unknownRow.getByRole('button', { name: '3%专票', exact: true })).toBeVisible();
});

test('dispatch invoice status is editable at source and read only in ledger', async ({ page }) => {
  test.setTimeout(120000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Dispatch status product', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Dispatch status supplier' });
  const purchase = await command('document.save', { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }] });
  await command('document.confirm', { id: purchase.id, version: purchase.version });
  const draft = await command('document.save', { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Fixture', date: '2026-11-23', lines: [{ productId: product.id, quantity: 1, unitPrice: 150, invoiceStatus: 'unknown' }] });
  const dispatch = await command('document.confirm', { id: draft.id, version: draft.version });
  const before = (await api.request('/api/state')).body.payload.records.find(item => item.sourceId === dispatch.id);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '商品出库', exact: true }).click();
  const row = page.locator('.inventory-dispatch-table').getByRole('row').filter({ hasText: dispatch.id });
  await row.getByRole('button', { name: '未确定', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '客户发票状态', exact: true });
  await dialog.getByLabel('客户发票状态 1', { exact: true }).selectOption('vat3Special');
  await dialog.getByRole('button', { name: '确定', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole('button', { name: '待开票', exact: true })).toBeVisible();
  const colors = await row.locator('td').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).backgroundColor));
  expect(colors.at(-1)).toBe(colors.at(-2));
  await reloadAndWaitForApp(page);
  await expect(row.getByRole('button', { name: '待开票', exact: true })).toBeVisible();
  const after = (await api.request('/api/state')).body.payload.records.find(item => item.sourceId === dispatch.id);
  expect(after.invoiceRequirement).toEqual(before.invoiceRequirement);
  const extraPurchase = await command('document.save', { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }] });
  await command('document.confirm', { id: extraPurchase.id, version: extraPurchase.version });
  const unknownDraft = await command('document.save', { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Fixture', date: '2026-11-23', lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }] });
  await command('document.confirm', { id: unknownDraft.id, version: unknownDraft.version });
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await sidebar.getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
  const ledgerRow = page.locator('.invoice-document-table').getByRole('row').filter({ hasText: dispatch.id });
  await expect(ledgerRow.getByRole('cell').nth(7)).toHaveText('3%专票');
  await expect(ledgerRow.getByRole('cell').nth(7).locator('select')).toHaveCount(0);
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: unknownDraft.id })).toHaveCount(0);
  await expect(page.locator('.invoice-document-table').getByText('请选择', { exact: true })).toHaveCount(0);
  await reloadAndWaitForApp(page);
  await expect(ledgerRow).toBeVisible();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: unknownDraft.id })).toHaveCount(0);
});

test('invoice history rows open a read-only detail and voided invoices stay listed', async ({ page }, testInfo) => {
  // 本用例两次 reload；232 全量长跑时 Chromium 会跨 test 累积资源耗尽，
  // helper 会卸载重载重试，需要比默认 30s 更宽的预算（单跑 15.6s）。
  test.setTimeout(90_000);
  const supplier = (await api.command({ type: 'supplier.save', data: { name: 'Delete invoice supplier' } })).body.result;
  const saved = await api.command({ type: 'invoice.add', data: { standalone: true, kind: 'purchase', supplierId: supplier.id, partyName: supplier.name, productName: 'Delete test', invoiceType: 'vat13Special', quantity: 1, amount: 10, date: '2026-11-23', number: 'DELETE-VOID-TEST', note: 'Fixture' } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  // 台账工具栏按 InvoiceLedger.tsx:264 只有「发票分类」下拉与时间筛选，没有「开票公司」列或筛选；
  // 开票公司信息落在行内的往来单位与发票号码里。
  await expect(page.getByRole('columnheader', { name: '开票公司', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('开票公司筛选', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('发票分类', { exact: true })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'DELETE-VOID-TEST' });
  // 采购收票记录没有「客户费用单据」「商品出库单据」两列（InvoiceLedger.tsx:179），
  // 12 个数据列加 1 个操作列共 13 个单元格。
  await expect(row.getByRole('cell')).toHaveCount(13);
  // 票 40：操作列只剩「查看」一个图标按钮，修改 / 作废 / 删除入口全部移除。
  await expect(row.getByRole('button', { name: /修改|作废|删除/ })).toHaveCount(0);
  const view = row.getByRole('button', { name: '查看', exact: true });
  await expect(view).toHaveText('');
  await expect(view.locator('svg')).toHaveCount(1);
  await expect(view).toHaveAttribute('title', '查看');
  await view.click();
  await expectReadOnlyInvoiceDetail(page, testInfo, ['DELETE-VOID-TEST', '有效', 'Fixture']);
  await page.locator('.modal.invoice-detail-modal').getByRole('button', { name: '关闭发票详情', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  expect((await api.command({ type: 'invoice.void', data: { entryId: saved.body.result.id, reason: 'Fixture deletion' } })).status).toBe(200);
  await reloadAndWaitForApp(page);
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('已作废');
  await row.getByRole('button', { name: '查看', exact: true }).click();
  await expectReadOnlyInvoiceDetail(page, testInfo, ['DELETE-VOID-TEST', '已作废', '作废原因：Fixture deletion']);
  await page.locator('.modal.invoice-detail-modal').getByRole('button', { name: '关闭发票详情', exact: true }).click();
  await reloadAndWaitForApp(page);
  await expect(page.getByRole('tab', { name: '采购收票记录', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button', { name: '删除', exact: true })).toHaveCount(0);
});

test('required customer fee appears in customer invoicing tab and opens selected registration', async ({ page }) => {
  const snapshot = (await api.request('/api/state')).body;
  const record = snapshot.payload.records[0];
  expect((await api.request('/api/state/records', { items: snapshot.payload.records.map(item => item.id === record.id ? { ...item, invoiceRequirement: { status: 'required' } } : item) }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
  try {
    await page.goto('http://127.0.0.1:5219');
    await page.getByLabel(/用户名|账号/).fill('admin');
    await page.locator('input[autocomplete="current-password"]').fill(api.password);
    await page.getByRole('button', { name: '进入工作台' }).click();
    await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
    await openSidebarGroup(page, '公司台账管理');
    await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
    await page.getByRole('tab', { name: '客户开票', exact: true }).click();
    const row = page.locator(`tr[data-fee-source="${record.id}"]`);
    await expect(row).toContainText(record.docId);
    await expect(row).toContainText('需要发票');
    await expect(page.locator('.invoice-document-table').getByRole('button', { name: '登记开票', exact: true }).locator('svg')).toHaveCount(0);
    expect(await row.evaluate(element => {
      const cells = element.querySelectorAll('td');
      return getComputedStyle(cells[cells.length - 1]).backgroundColor === getComputedStyle(cells[cells.length - 2]).backgroundColor;
    })).toBe(true);
    await row.getByRole('button', { name: '登记开票', exact: true }).click();
    const modal = page.locator('.modal');
    // 往来单位是客户名称输入框（combobox），回填的是客户公司名，不是 clientId。
    await expect(modal.getByLabel('往来单位')).toHaveValue('测试公司');
    await expect(modal.getByRole('checkbox', { name: `选择 ${record.docId} ${record.id}`, exact: true })).toBeChecked();
    await modal.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('NO-MATCH-FEE');
    await expect(row).toHaveCount(0);
    await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill(record.docId);
    await expect(row).toBeVisible();
  } finally {
    const state = (await api.request('/api/state')).body;
    expect((await api.request('/api/state/records', { items: snapshot.payload.records }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  }
});

test('new fee invoice requirement excludes unknown without changing historical fees', async ({ page }) => {
  const before = (await api.request('/api/state')).body.payload.records;
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  await page.getByRole('button', { name: '增加费用', exact: true }).click();
  const modal = page.locator('.record-modal');
  const requirement = modal.getByLabel('客户发票要求');
  await expect(requirement).toHaveValue('notRequired');
  // 下拉直接列票种（RecordModal.tsx:196-199 用 invoiceTypes 渲染），不再有「需要发票」这一档占位；
  // 「请选择」「需要发票（请选择票种）」只在存量 unknown/required 记录上才额外出现。
  await expect(requirement.locator('option')).toHaveText(['1%普票', '1%专票', '3%普票', '3%专票', '6%专票', '9%专票', '13%专票', '不需要发票']);
  await requirement.selectOption('vat13Special');
  await expect(requirement).toHaveValue('vat13Special');
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  expect((await api.request('/api/state')).body.payload.records).toEqual(before);
  // 票 43 起费用明细按开始时间倒序：来源生成的销售费用排在 fixture 的 fee 行之前，且它们的编辑按钮禁用。
  // 按费用类型定位 fixture 自带的「服务费」行（fee），不再取整页第一个同名按钮。
  const fixtureFeeRow = page.locator('.fee-record-grid').filter({ hasText: '服务费' });
  await expect(fixtureFeeRow).toHaveCount(1);
  await fixtureFeeRow.getByRole('button', { name: '编辑费用明细', exact: true }).click();
  await expect(modal.getByLabel('客户发票要求')).toHaveValue('unknown');
});

test('receipt method selects named funds accounts without allocation fields', async ({ page }, testInfo) => {
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  await page.getByRole('button', { name: '添加回款', exact: true }).click();
  const modal = page.locator('.modal');
  const method = modal.getByLabel('收款方式');
  await expect(method.locator('option', { hasText: 'Invoice receipt cash' })).toHaveAttribute('value', receiptAccountId);
  // 收款方式由 PaymentAccountSelect 渲染（PaymentAccountSelect.tsx:41-46）：首项是「请选择账户」，
  // 其后只列具备 receipt 权限的启用账户，没有「来往顶账」这种手填方式。
  await expect(method.locator('option')).toHaveText(['请选择账户', 'Invoice receipt cash']);
  await expect(modal).not.toContainText('收款账户分配');
  await expect(modal.getByLabel('收款账户1', { exact: true })).toHaveCount(0);
  await expect(modal.getByLabel('收款分配金额1', { exact: true })).toHaveCount(0);
  await method.selectOption(receiptAccountId);
  await modal.getByLabel('收款金额（元）').fill('25');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`receipt-account-${width}.png`) });
  }
});

test('legacy standalone invoice opens a read-only detail instead of a correction form', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const added = await api.request('/api/inventory/commands', { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'purchase', invoiceType: 'vat3Special', partyName: 'Correction supplier', productName: 'Legacy item', quantity: '1', amount: '100', number: 'LEGACY-CORRECTION', date: '2026-11-23', note: 'Original evidence' } });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  const legacyRow = page.getByRole('row').filter({ hasText: 'LEGACY-CORRECTION' });
  // 票 40：旧独立登记的更正表单已下线，历史行只提供「查看」，弹窗纯只读。
  await expect(legacyRow.getByRole('button', { name: /修改|作废|删除/ })).toHaveCount(0);
  await legacyRow.getByRole('button', { name: '查看', exact: true }).click();
  await expectReadOnlyInvoiceDetail(page, testInfo, ['LEGACY-CORRECTION', '100.00', '有效', '登记类型', '独立登记', 'Original evidence', '独立登记发票，无业务来源分配']);
  const modal = page.locator('.modal.invoice-detail-modal');
  await expect(modal.getByRole('button', { name: '保存更正', exact: true })).toHaveCount(0);
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  // 查看不会改动发票数据。
  const saved = (await api.request('/api/inventory')).body;
  const entry = saved.invoiceEntries.find(item => item.id === added.body.result.id);
  expect(saved.invoiceEntries.filter(item => item.id === added.body.result.id)).toHaveLength(1);
  expect(entry.amount).toBe(100);
  expect(entry.voidedAt).toBeUndefined();
  // 只有新增登记这一条历史，没有更正（invoice.correctLegacy）记录。
  const legacyHistory = (saved.invoiceHistory || []).filter(event => event.snapshot.invoice.id === added.body.result.id);
  expect(legacyHistory.map(event => event.type)).toEqual(['invoice.add']);
});

test('manual fee invoice allocates amounts without product quantities', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const snapshot = (await api.request('/api/state')).body;
  // 前面的用例会往 records 里加条目，PUT 是全量替换，所以按 id 取目标记录、其余原样带回，
  // 否则会把这些条目当成删除，服务端回 400「库存关联账目不能直接删除」。
  const record = snapshot.payload.records.find(item => item.id === 'fee');
  const updated = { ...record, invoiceRequirement: { status: 'required' } };
  const items = snapshot.payload.records.map(item => (item.id === 'fee' ? updated : item));
  const saved = await api.request('/api/state/records', { items }, 'PUT', { 'if-match': String(snapshot.version) });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  // 前面的用例已经给这个客户加了费用明细，这里只针对 fixture 的 fee 这一行操作（每行一个同名按钮）。
  const feeRow = page.locator('.fee-record-grid').filter({ hasText: 'fee' }).first();
  await feeRow.getByRole('button', { name: '编辑费用明细', exact: true }).click();
  const feeModal = page.locator('.record-modal');
  await expect(feeModal.getByLabel('客户发票要求')).toHaveValue('required');
  await feeModal.getByLabel('客户发票要求').selectOption('notRequired');
  await feeModal.getByLabel('业务经理').selectOption({ index: 1 });
  await feeModal.getByRole('button', { name: '保存费用明细' }).click();
  await expect(feeModal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.records[0].invoiceRequirement.status).toBe('notRequired');
  await feeRow.getByRole('button', { name: '编辑费用明细', exact: true }).click();
  // 「需要发票」这一档是 disabled 的占位项（RecordModal.tsx:197），要选具体票种才置为 required。
  await feeModal.getByLabel('客户发票要求').selectOption('vat13Special');
  await feeModal.getByRole('button', { name: '保存费用明细' }).click();
  await expect(feeModal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.records[0].invoiceRequirement.status).toBe('required');
  // 按钮的 aria-label 固定是「查看费用发票」（ModulePages.tsx:359），不带记录号。
  await feeRow.getByRole('button', { name: '查看费用发票', exact: true }).click();
  await page.getByRole('button', { name: '登记客户开票', exact: true }).click();
  await expect(page.locator('.modal').getByLabel('往来单位')).toHaveValue('测试公司');
  await expect(page.locator('.modal').getByRole('checkbox', { name: `选择 ${record.docId} ${record.id}`, exact: true })).toBeChecked();
  const modal = page.locator('.modal');
  await modal.getByLabel('发票号码').fill('MANUAL-BROWSER');
  await modal.getByLabel('发票总金额').fill('100');
  await modal.getByLabel('备注（必填）').fill('Manual fee invoice');
  await modal.getByRole('checkbox', { name: `选择 ${record.docId} ${record.id}`, exact: true }).check();
  await modal.getByLabel(`分配金额 ${record.id}`, { exact: true }).fill('100');
  await expect(modal.getByLabel(`登记数量 ${record.id}`, { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  // 390 宽下弹窗自身是滚动容器（实测 clientH 820 / scrollH 875，按钮在 y=844），
  // 保存按钮要滚一下才进视口，先滚到位再断言。
  await modal.getByRole('button', { name: '保存登记' }).scrollIntoViewIfNeeded();
  await expect(modal.getByRole('button', { name: '保存登记' })).toBeInViewport();
  const registrationRequests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.allocate') { await route.continue(); return; }
    registrationRequests.push(input);
    if (registrationRequests.length === 1) {
      const first = await route.fetch();
      console.log('ALLOCATE_FIRST', first.status(), JSON.stringify(await first.text()));
      expect(first.ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await expect(modal.getByRole('button', { name: '保存登记' })).toBeEnabled();
  await modal.getByRole('button', { name: '保存登记' }).click();
  // 文案是「已登记金额¥100.00」（金额由 money() 带货币符号渲染），中间没有冒号。
  await expect(modal).toContainText('已登记金额¥100.00');
  await expect(modal).toContainText('MANUAL-BROWSER');
  expect(registrationRequests).toHaveLength(2);
  expect(registrationRequests[0]).toEqual(registrationRequests[1]);
  await page.unroute('**/api/inventory/commands');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户开票记录', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('MANUAL-BROWSER');
  await expect(page.locator('.invoice-ledger tbody tr')).toHaveCount(1);
  await expect(page.locator('.invoice-ledger tbody')).toContainText('100.00');
  const state = (await api.request('/api/inventory')).body;
  const invoice = state.invoiceModel.invoices.find(item => item.number === 'MANUAL-BROWSER');
  expect(state.invoiceModel.invoices.filter(item => item.number === 'MANUAL-BROWSER')).toHaveLength(1);
  expect(invoice.partyId).toBe(record.clientId);
  const allocation = state.invoiceModel.allocations.find(item => item.invoiceId === invoice.id);
  expect(allocation.sourceType).toBe('fee');
  expect(allocation).not.toHaveProperty('quantityUnits');
  // 票 40：客户开票记录操作列不再提供修改 / 作废 / 删除，只保留只读「查看」。
  const historyRow = page.getByRole('row').filter({ hasText: 'MANUAL-BROWSER' });
  await expect(historyRow.getByRole('button', { name: /修改|作废|删除/ })).toHaveCount(0);
  await historyRow.getByRole('button', { name: '查看', exact: true }).click();
  await expectReadOnlyInvoiceDetail(page, testInfo, ['MANUAL-BROWSER', '100.00', '有效', '客户开票', '业务来源分配', record.id, '100.00', 'Manual fee invoice']);
  await page.locator('.modal.invoice-detail-modal').getByRole('button', { name: '关闭发票详情', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  // 查看不会改动发票：版本、金额与业务来源分配原样保留。
  const viewed = (await api.request('/api/inventory')).body;
  const viewedInvoice = viewed.invoiceModel.invoices.find(item => item.id === invoice.id);
  expect(viewedInvoice.version).toBe(invoice.version);
  expect(viewedInvoice.amountMinor).toBe(10000);
  expect(viewed.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'fee', sourceId: record.id, documentId: record.docId, amountMinor: 10000 }),
  ]);
  expect((await api.request('/api/state')).body.payload.records.find(item => item.id === record.id).amount).toBe(updated.amount);
});

test('payment invoice entry opens its fee source without changing receipt amounts', async ({ page }) => {
  test.setTimeout(90000);
  const snapshot = (await api.request('/api/state')).body;
  const payment = { id: 'invoice-payment', clientId: 'client', docId: 'fee', paymentDate: '2026-11-21', method: '现金', amount: 50, note: 'Invoice entry fixture' };
  expect((await api.request('/api/state/payments', { items: [...snapshot.payload.payments, payment] }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
  // 「查看回款关联发票」只在来源单据需要发票时出现（CustomerPaymentTab.tsx 的 invoiceDetailsDisabled），
  // fixture 的 fee 记录没有发票要求，这里按产品语义补上，否则按钮不可点。
  const withPayment = (await api.request('/api/state')).body;
  expect((await api.request('/api/state/records', { items: withPayment.payload.records.map(item => item.id === 'fee' ? { ...item, invoiceRequirement: { status: 'required' } } : item) }, 'PUT', { 'if-match': String(withPayment.version) })).status).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  await page.getByRole('button', { name: '查看回款关联发票 invoice-payment', exact: true }).click();
  const modal = page.locator('.modal');
  await expect(modal).toContainText('客户开票明细');
  // 关联单据现在渲染成「关联单据<单号>」+「记录编号：<编号>」两段，不再是「fee · fee」。
  await expect(modal).toContainText('关联单据');
  await expect(modal).toContainText('记录编号：fee');
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('button', { name: '查看回款关联发票 invoice-payment', exact: true })).toBeVisible();
  expect((await api.request('/api/state')).body.payload.payments.find(item => item.id === payment.id).amount).toBe(50);

  const current = (await api.request('/api/state')).body;
  const original = current.payload.records.find(item => item.id === 'fee');
  const second = { ...original, id: 'fee-second', feeType: 'Second invoice source' };
  const savedSources = await api.request('/api/state/records', { items: [...current.payload.records, second] }, 'PUT', { 'if-match': String(current.version) });
  expect(savedSources.status, JSON.stringify(savedSources.body)).toBe(200);
  await reloadAndWaitForApp(page);
  await page.getByRole('button', { name: '查看回款关联发票 invoice-payment', exact: true }).click();
  await expect(modal).toContainText('选择回款关联费用');
  await expect(modal.getByRole('button', { name: /fee · fee-second ·/ })).toBeVisible();
  await modal.getByRole('button', { name: /fee · fee-second ·/ }).click();
  await expect(modal).toContainText('客户开票明细');
  // 单号里的日期段是运行当天（服务端按 Asia/Shanghai 当日生成），不能写死成采集那天的日期。
  await expect(modal).toContainText(/记录编号：FY-\d{8}-\d{5}/);
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  const persisted = (await api.request('/api/state')).body.payload;
  expect(persisted.payments.filter(item => item.id === payment.id)).toHaveLength(1);
  expect(persisted.payments.find(item => item.id === payment.id).amount).toBe(50);
});

test('payment save waits for confirmation and survives a lost response without duplicate receipts', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  await page.getByRole('button', { name: '添加回款', exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByLabel('收款方式').selectOption(receiptAccountId);
  await modal.getByLabel('收款金额（元）').fill('25');
  await modal.getByLabel('剩余尾款支付时间').fill('2026-12-01');
  await modal.getByLabel('备注信息').fill('Lost response payment fixture');
  await modal.locator('input[type=file]').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('Receipt evidence') });
  await expect(modal.getByRole('button', { name: '添加回款', exact: true })).toBeEnabled();
  const submittedIds: string[] = [];
  let releaseResponse!: () => void;
  const responseGate = new Promise<void>(resolve => { releaseResponse = resolve; });
  await page.route('**/api/customer-receipts', async route => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    const input = route.request().postDataJSON();
    const receipt = input.payment?.note === 'Lost response payment fixture' ? input.payment : null;
    if (!receipt) { await route.continue(); return; }
    expect(input.funds.splits).toEqual([{ accountId: receiptAccountId, amountMinor: 2500 }]);
    expect(receipt.method).toBe('现金');
    submittedIds.push(receipt.id);
    if (submittedIds.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      await responseGate;
      await route.abort('failed');
    } else await route.continue();
  });
  try {
    await modal.getByRole('button', { name: '添加回款', exact: true }).click();
    await expect.poll(() => submittedIds.length).toBe(1);
    await expect(modal.getByRole('button', { name: '正在同步', exact: true })).toBeDisabled();
    await expect(modal.getByLabel('收款金额（元）')).toBeDisabled();
    await expect(modal.getByRole('button', { name: '取消', exact: true })).toBeVisible();
    await expect(modal).not.toContainText('客户开票明细');
  } finally {
    releaseResponse();
  }
  await expect(modal.getByRole('button', { name: '添加回款', exact: true })).toBeEnabled();
  await modal.getByRole('button', { name: '添加回款', exact: true }).click();
  // 重试是原请求重放：成功后弹窗直接关闭。savePayment 的 openInvoices 分支没有任何
  // 调用方（按钮固定 onClick={() => void onSave()}），所以不会出现「选择回款关联费用」。
  await expect(modal).toBeHidden({ timeout: 20000 });
  expect(submittedIds.length).toBeGreaterThan(1);
  expect(new Set(submittedIds).size).toBe(1);
  const persisted = (await api.request('/api/state')).body.payload;
  expect(persisted.payments.filter(item => item.note === 'Lost response payment fixture')).toHaveLength(1);
  expect(persisted.payments.find(item => item.note === 'Lost response payment fixture').amount).toBe(25);
});

test('unconfirmed payment cannot be dismissed and retries the original receipt', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  await page.getByRole('button', { name: '添加回款', exact: true }).click();
  const modal = page.locator('.payment-editor');
  await modal.getByLabel('收款方式').selectOption(receiptAccountId);
  await modal.getByLabel('收款金额（元）').fill('25');
  await modal.getByLabel('剩余尾款支付时间').fill('2026-12-01');
  await modal.getByLabel('备注信息').fill('Unconfirmed receipt fixture');
  await modal.locator('input[type=file]').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('Receipt evidence') });
  await expect(modal.getByRole('link', { name: 'receipt.txt' })).toBeVisible();
  const submittedIds: string[] = [];
  await page.route('**/api/customer-receipts', async route => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    const input = route.request().postDataJSON();
    const receipt = input.payment?.note === 'Unconfirmed receipt fixture' ? input.payment : null;
    if (!receipt) { await route.continue(); return; }
    submittedIds.push(receipt.id);
    if (submittedIds.length === 1) expect((await route.fetch()).ok()).toBe(true);
    await route.abort('failed');
  });
  await modal.getByRole('button', { name: '添加回款', exact: true }).click();
  await expect(modal.getByRole('button', { name: '添加回款', exact: true })).toBeEnabled({ timeout: 30000 });
  expect(submittedIds).toHaveLength(1);
  // 未确认时「取消」只隐藏窗口并保留待确认请求（closePaymentModal 的保留分支），
  // 重新打开「添加回款」会回到同一窗口，不会新建草稿。
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.getByRole('button', { name: '添加回款', exact: true }).click();
  await expect(modal).toBeVisible();
  await expect(modal.getByLabel('备注信息')).toHaveValue('Unconfirmed receipt fixture');
  await expect(modal.getByRole('button', { name: '添加回款', exact: true })).toBeEnabled();
  await page.unroute('**/api/customer-receipts');
  await modal.getByRole('button', { name: '添加回款', exact: true }).click();
  await expect(modal).toHaveCount(0, { timeout: 30000 });
  const receipts = (await api.request('/api/state')).body.payload.payments.filter(item => item.note === 'Unconfirmed receipt fixture');
  expect(receipts).toHaveLength(1);
  expect(receipts[0].id).toBe(submittedIds[0]);
  expect(new Set(submittedIds).size).toBe(1);
});

test('unsubmitted payment recovers its original identity after refresh', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  await page.getByRole('button', { name: '添加回款', exact: true }).click();
  const modal = page.locator('.payment-editor');
  await modal.getByLabel('收款方式').selectOption(receiptAccountId);
  await modal.getByLabel('收款金额（元）').fill('25');
  await modal.getByLabel('剩余尾款支付时间').fill('2026-12-01');
  await modal.getByLabel('备注信息').fill('Refresh receipt fixture');
  await modal.locator('input[type=file]').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('Receipt evidence') });
  await expect(modal.getByRole('link', { name: 'receipt.txt' })).toBeVisible();
  const submittedIds: string[] = [];
  await page.route('**/api/customer-receipts', async route => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    const input = route.request().postDataJSON();
    const receipt = input.payment?.note === 'Refresh receipt fixture' ? input.payment : null;
    if (!receipt) { await route.continue(); return; }
    submittedIds.push(receipt.id);
    await route.abort('failed');
  });
  await modal.getByRole('button', { name: '添加回款', exact: true }).click();
  await expect.poll(() => submittedIds.length, { timeout: 30000 }).toBe(1);
  await expect(modal.getByRole('button', { name: '添加回款', exact: true })).toBeEnabled({ timeout: 30000 });
  await reloadAndWaitForApp(page);
  // 刷新后不自动弹窗：回款页签出现「处理未确认回款」入口，点开回到原窗口。
  await page.getByRole('button', { name: '处理未确认回款', exact: true }).click({ timeout: 30000 });
  await expect(modal).toBeVisible();
  await expect(modal.getByLabel('备注信息')).toHaveValue('Refresh receipt fixture');
  await expect(modal.getByLabel('收款金额（元）')).toHaveValue('25');
  await page.unroute('**/api/customer-receipts');
  await modal.getByRole('button', { name: '添加回款', exact: true }).click();
  await expect(modal).toHaveCount(0, { timeout: 30000 });
  const receipts = (await api.request('/api/state')).body.payload.payments.filter(item => item.note === 'Refresh receipt fixture');
  expect(receipts).toHaveLength(1);
  expect(receipts[0].id).toBe(submittedIds[0]);
  expect(new Set(submittedIds).size).toBe(1);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('yunqiao-unconfirmed-payment:')))).toEqual([]);
});

test('manual cost requires a stable supplier and registers a purchase invoice', async ({ page }) => {
  test.setTimeout(90000);
  const saved = await api.command({ type: 'supplier.save', data: { name: 'Manual cost supplier' } });
  expect(saved.status).toBe(200);
  const supplier = saved.body.result;
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.locator('.record-grid.cost-grid').filter({ has: page.getByText('服务费', { exact: true }) }).getByRole('button', { name: '为fee添加成本费用', exact: true }).click();
  const modal = page.locator('.modal');
  // 上下游是 select，收票上下游保存时按名称在未归档上下游里唯一匹配出 invoiceSupplierId。
  const supplierPicker = modal.getByRole('combobox', { name: '上下游', exact: true });
  await supplierPicker.selectOption('Manual cost supplier');
  await expect(supplierPicker).toHaveValue('Manual cost supplier');
  await modal.getByLabel('报销人', { exact: true }).selectOption({ index: 1 });
  await modal.getByLabel('费用类型', { exact: true }).selectOption({ index: 1 });
  await modal.getByLabel('成本费用（元）').fill('80');
  await modal.getByLabel('备注', { exact: true }).fill('Manual invoice cost');
  await modal.getByLabel('上下游发票要求').selectOption('vat13Special');
  await modal.getByRole('button', { name: /保存成本/ }).click();
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.costs.find(item => item.note === 'Manual invoice cost')?.invoiceSupplierId).toBe(supplier.id);
  const cost = (await api.request('/api/state')).body.payload.costs.find(item => item.note === 'Manual invoice cost');
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  // 票 40：工具栏「多业务登记发票」已删除，登记从成本行的行内「登记」入口进入，并预选该行来源。
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await expect(page.getByRole('button', { name: '多业务登记发票', exact: true })).toHaveCount(0);
  const costRow = page.locator(`tr[data-cost-source="${cost.id}"]`);
  await expect(costRow).toHaveCount(1);
  await costRow.getByRole('button', { name: '登记', exact: true }).click();
  await expect(modal).toContainText('多业务登记发票');
  await expect(modal.getByLabel('登记类型', { exact: true })).toHaveValue('purchase');
  await expect(modal.getByRole('combobox', { name: '往来单位', exact: true })).toHaveValue('Manual cost supplier');
  await modal.getByLabel('发票号码').fill('MANUAL-COST-BROWSER');
  await modal.getByLabel('发票总金额').fill('80');
  await modal.getByLabel('备注（必填）').fill('Manual cost purchase invoice');
  const costCheckbox = modal.getByRole('checkbox', { name: `选择 ${cost.docId} ${cost.id}`, exact: true });
  await expect(costCheckbox).toBeChecked();
  await expect(modal.getByLabel(`分配金额 ${cost.id}`, { exact: true })).toHaveValue('80.00');
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal).toHaveCount(0);
  const inventory = (await api.request('/api/inventory')).body;
  const invoice = inventory.invoiceModel.invoices.find(item => item.number === 'MANUAL-COST-BROWSER');
  expect(invoice.partyId).toBe(supplier.id);
  expect(inventory.invoiceModel.allocations.find(item => item.invoiceId === invoice.id)).toMatchObject({ sourceType: 'cost', sourceId: cost.id, amountMinor: 8000 });
});

test('inventory line invoice entry preselects exact quantities and returns to its document', async ({ page }) => {
  test.setTimeout(90000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Line invoice product', specification: 'LINE-01', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Line invoice supplier' });
  const purchase = await command('document.save', { kind: 'purchase', date: '2026-11-21', supplierId: supplier.id, lines: [
    { productId: product.id, quantity: '2', unitPrice: '100', invoiceStatus: 'vat13Special' },
  ] });
  await command('document.confirm', { id: purchase.id, version: purchase.version });
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: purchase.id });
  await row.getByRole('button', { name: '详情', exact: true }).click();
  // 采购详情每行的发票入口是「发票明细」（PurchaseDocumentDetails 的 aria-label）。
  await page.getByRole('button', { name: '发票明细', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '单据详情', exact: true })).toHaveCount(0);
  const modal = page.locator('.modal');
  await modal.getByRole('button', { name: '登记上下游收票', exact: true }).click();
  await expect(modal.getByRole('combobox', { name: '往来单位', exact: true })).toHaveValue('Line invoice supplier');
  await expect(modal.getByLabel(`登记数量 ${purchase.lines[0].id}`, { exact: true })).toHaveValue('2');
  await expect(modal.getByLabel(`分配金额 ${purchase.lines[0].id}`, { exact: true })).toHaveValue('200.00');
  await modal.getByLabel('发票号码').fill('LINE-PURCHASE-INVOICE');
  await modal.getByLabel('备注（必填）').fill('Purchase line invoice');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toContainText('LINE-PURCHASE-INVOICE');
  await expect(modal.getByRole('button', { name: '登记上下游收票', exact: true })).toHaveCount(0);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '单据详情', exact: true })).toBeVisible();
  const inventory = (await api.request('/api/inventory')).body;
  const invoice = inventory.invoiceModel.invoices.find(item => item.number === 'LINE-PURCHASE-INVOICE');
  expect(inventory.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'purchaseLine', documentId: purchase.id, sourceId: purchase.lines[0].id, amountMinor: 20000, quantityUnits: 2000, quantityPrecision: 3 }),
  ]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('dialog', { name: '单据详情', exact: true }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('LINE-PURCHASE-INVOICE');
  const entry = inventory.invoiceEntries.find(item => item.registryInvoiceId === invoice.id);
  await page.getByRole('button', { name: `查看发票业务来源 ${entry.id}`, exact: true }).click();
  // 来源跳转的落点是「所在列表 + 定位到该单」，不是弹单据详情：
  // createInvoiceHandlers.onOpenSource 对 purchaseLine 设 sourceAsList=true，
  // InventoryPanel 的 sourceAsList 分支把单号填进搜索框而不打开详情。
  await expect(page.getByRole('textbox', { name: '搜索进销存', exact: true })).toHaveValue(purchase.id);
  await expect(page.getByRole('row').filter({ hasText: purchase.id })).toHaveCount(1);
  // 侧栏分组是折叠开关，财务组此时本就展开，直接点二级项（再点一次「财务管理」会收起）。
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('LINE-PURCHASE-INVOICE');
  await expect(page.locator('.invoice-ledger tbody tr')).toHaveCount(1);
});

test('generated sale fee shares its exact dispatch line invoice instead of a manual allocation', async ({ page }) => {
  test.setTimeout(180000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Sale invoice product', specification: 'SALE-01', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Sale invoice supplier' });
  const purchase = await command('document.save', { kind: 'purchase', date: '2026-11-21', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '2', unitPrice: '100' }] });
  await command('document.confirm', { id: purchase.id, version: purchase.version });
  const draft = await command('document.save', { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '测试业务员', date: '2026-11-21', lines: [{ productId: product.id, quantity: '2', unitPrice: '150', invoiceStatus: 'required' }] });
  const dispatch = await command('document.confirm', { id: draft.id, version: draft.version });
  const state = (await api.request('/api/state')).body.payload;
  const fee = state.records.find(item => item.sourceId === dispatch.id);
  const snapshot = (await api.request('/api/state')).body;
  const payment = { id: 'sale-invoice-payment', clientId: 'client', docId: fee.docId, paymentDate: '2026-11-21', method: '现金', amount: 50, note: 'Sale invoice receipt' };
  expect((await api.request('/api/state/payments', { items: [...snapshot.payload.payments, payment] }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
  const projected = (await api.request('/api/inventory')).body;
  expect(projected.permissions).toContain('clients');
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  // 费用行的发票入口 aria-label 固定为「查看费用发票」（不带 id），按所在记录行定位。
  const feeRow = page.locator('.record-grid.fee-record-grid').filter({ hasText: fee.docId || fee.id }).first();
  await feeRow.getByRole('button', { name: '查看费用发票', exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByRole('button', { name: `查看关联商品行发票 ${dispatch.lines[0].id}`, exact: true }).click();
  await modal.getByRole('button', { name: '登记客户开票', exact: true }).click();
  // 往来单位是 InventorySearchPicker：显示客户名称，提交时再映射回 id。
  await expect(modal.getByLabel('往来单位')).toHaveValue('测试公司');
  await expect(modal.getByLabel(`登记数量 ${dispatch.lines[0].id}`, { exact: true })).toHaveValue('2');
  await expect(modal.getByLabel(`分配金额 ${dispatch.lines[0].id}`, { exact: true })).toHaveValue('300.00');
  await modal.getByLabel('发票号码').fill('GENERATED-SALE-INVOICE');
  // 多业务登记发票要求显式选票种：源行票种一致时 select 默认停在 disabled 的「请选择」。
  await modal.getByLabel('发票票种').selectOption('vat13Special');
  await modal.getByLabel('备注（必填）').fill('Sale line invoice');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toContainText('GENERATED-SALE-INVOICE');
  await modal.getByRole('button', { name: '返回商品行', exact: true }).click();
  await modal.getByRole('button', { name: `查看关联商品行发票 ${dispatch.lines[0].id}`, exact: true }).click();
  await expect(modal).toContainText('GENERATED-SALE-INVOICE');
  await expect(modal.getByRole('button', { name: '登记客户开票', exact: true })).toHaveCount(0);
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '回款明细', exact: true }).click();
  const invoiceDetailsButton = page.getByRole('button', { name: `查看回款关联发票 ${payment.id}`, exact: true });
  await expect(invoiceDetailsButton).toHaveClass(/business-invoice-detail-icon/);
  await invoiceDetailsButton.click();
  await modal.getByRole('button', { name: `查看关联商品行发票 ${dispatch.lines[0].id}`, exact: true }).click();
  await expect(modal).toContainText('GENERATED-SALE-INVOICE');
  await expect(modal.locator('.business-invoice-total')).toContainText('¥300.00');
  await expect(modal.locator('.business-invoice-status')).toHaveText('有效');
  // 明细改成表格渲染：开票日期是列头，备注是最后一列，不再有 dt / .business-invoice-note。
  await expect(modal.getByRole('columnheader', { name: '开票日期', exact: true })).toBeVisible();
  await expect(modal.getByRole('cell', { name: 'Sale line invoice', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('sale-invoice-desktop.png'), fullPage: true });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.screenshot({ path: test.info().outputPath('sale-invoice-mobile.png'), fullPage: true });
  const inventory = (await api.request('/api/inventory')).body;
  const invoice = inventory.invoiceModel.invoices.find(item => item.number === 'GENERATED-SALE-INVOICE');
  expect(inventory.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'dispatchLine', sourceId: dispatch.lines[0].id, documentId: dispatch.id, amountMinor: 30000, quantityUnits: 2 }),
  ]);
  expect((await api.request('/api/state')).body.payload.records.find(item => item.id === fee.id).fee).toBe(300);
  expect((await api.request('/api/state')).body.payload.payments.filter(item => item.id === payment.id)).toEqual([expect.objectContaining({ amount: 50 })]);
});

test('serialized cost references its actual purchase invoice without a second cost allocation', async ({ page }) => {
  test.setTimeout(180000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Serialized invoice product', unit: '台', serialized: true });
  const supplier = await command('supplier.save', { name: 'Serialized invoice supplier' });
  const purchase = await command('document.save', { kind: 'purchase', date: '2026-11-21', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '2', unitPrice: '100', invoiceStatus: 'vat13Special', serials: [{ serial: 'INVOICE-SERIAL-A' }, { serial: 'INVOICE-SERIAL-B' }] }] });
  await command('document.confirm', { id: purchase.id, version: purchase.version });
  const devices = (await api.request('/api/inventory')).body.devices.filter(item => item.productId === product.id);
  const draft = await command('document.save', { kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', employee: '测试业务员', date: '2026-11-21', lines: [{ productId: product.id, quantity: '1', deviceIds: [devices[0].id] }] });
  const dispatch = await command('document.confirm', { id: draft.id, version: draft.version });
  const cost = (await api.request('/api/state')).body.payload.costs.find(item => item.sourceId === dispatch.id);
  expect(cost).toBeTruthy();
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.locator('.cost-record-summary').filter({ has: page.getByText('服务费', { exact: true }) }).getByRole('button', { name: `展开${cost.docId}成本明细`, exact: true }).click();
  await page.getByRole('button', { name: `查看成本发票 ${cost.id}`, exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByRole('button', { name: `查看关联商品行发票 ${purchase.lines[0].id}`, exact: true }).click();
  await modal.getByRole('button', { name: '登记上下游收票', exact: true }).click();
  await expect(modal.getByLabel(`登记数量 ${purchase.lines[0].id}`, { exact: true })).toHaveValue('2');
  await expect(modal.getByLabel(`分配金额 ${purchase.lines[0].id}`, { exact: true })).toHaveValue('200.00');
  await modal.getByLabel('发票号码').fill('SERIAL-PURCHASE-INVOICE');
  await modal.getByLabel('备注（必填）').fill('Actual procurement invoice');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toContainText('SERIAL-PURCHASE-INVOICE');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.screenshot({ path: test.info().outputPath('cost-invoice-mobile.png'), fullPage: true });
  const inventory = (await api.request('/api/inventory')).body;
  const invoice = inventory.invoiceModel.invoices.find(item => item.number === 'SERIAL-PURCHASE-INVOICE');
  expect(inventory.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'purchaseLine', sourceId: purchase.lines[0].id, documentId: purchase.id, amountMinor: 20000, quantityUnits: 2000, quantityPrecision: 3 }),
  ]);
  expect((await api.request('/api/state')).body.payload.costs.find(item => item.id === cost.id)).toEqual(cost);
});

test('allocated invoice keeps retries exact, shares attachments and shows read-only details after void', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Allocation product', specification: 'A-01', unit: '台' });
  const secondProduct = await command('product.save', { name: 'Allocation product two', specification: 'A-02', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Allocation supplier' });
  const draft = await command('document.save', { kind: 'purchase', date: '2026-11-21', supplierId: supplier.id, lines: [
    { productId: product.id, quantity: '2', unitPrice: '100', invoiceStatus: 'vat13Special' },
    { productId: secondProduct.id, quantity: '3', unitPrice: '100', invoiceStatus: 'vat13Special' },
  ] });
  await command('document.confirm', { id: draft.id, version: draft.version });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  // 票 40：工具栏「多业务登记发票」已删除；从采购收票商品行的「登记」进入并预选该行，再勾选第二行。
  await expect(page.getByRole('button', { name: '多业务登记发票', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  const firstLine = draft.lines[0];
  await page.locator('.invoice-document-table tr').filter({ hasText: draft.id }).first().getByRole('button', { name: '登记', exact: true }).click();
  const modal = page.locator('.modal');
  await expect(modal.getByRole('combobox', { name: '往来单位', exact: true })).toHaveValue('Allocation supplier');
  await expect(modal.getByRole('checkbox', { name: `选择 ${draft.id} ${firstLine.id}`, exact: true })).toBeChecked();
  await modal.getByLabel('发票号码').fill('ALLOC-2026');
  await modal.getByLabel('发票总金额').fill('500');
  await modal.getByLabel('备注（必填）').fill('Allocation evidence');
  for (const line of draft.lines.slice(1)) await modal.getByRole('checkbox', { name: `选择 ${draft.id} ${line.id}`, exact: true }).check();
  await modal.locator('input[type=file]').setInputFiles({ name: 'allocation.txt', mimeType: 'text/plain', buffer: Buffer.from('allocation evidence') });
  await expect(modal.getByRole('link', { name: 'allocation.txt' })).toBeVisible();
  for (const width of [320, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await modal.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    // 弹窗内容是 overflow:auto 的滚动区，窄屏下保存按钮在折叠线以下属正常：
    // 先滚到按钮再断言可见，验证的是「够得着」而不是「不用滚」。
    const saveButton = modal.getByRole('button', { name: '保存登记' });
    await saveButton.scrollIntoViewIfNeeded();
    await expect(saveButton).toBeInViewport();
    await page.screenshot({ path: `test-results/invoice-allocation-${width}.png`, fullPage: true });
  }
  const requests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.allocate') { await route.continue(); return; }
    requests.push(input);
    if (requests.length === 1) {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await expect(modal.getByRole('button', { name: '保存登记' })).toBeEnabled();
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  await page.unroute('**/api/inventory/commands');
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('ALLOC-2026');
  await expect(page.locator('.invoice-ledger tbody tr')).toHaveCount(2);
  await expect(page.locator('.invoice-statistics strong').nth(0)).toHaveText('500.00');
  await expect(page.locator('.invoice-statistics strong').nth(3)).toHaveText('1');
  const attachment = page.getByRole('link', { name: 'allocation.txt' }).first();
  const response = await page.request.get(new URL((await attachment.getAttribute('href'))!, page.url()).href);
  expect(response.ok()).toBe(true);
  expect(await response.text()).toBe('allocation evidence');
  // 票 40：历史行只剩「查看」，详情弹窗只读展示两条业务来源分配、备注与附件。
  const historyRow = page.getByRole('row').filter({ hasText: 'ALLOC-2026' }).first();
  await expect(historyRow.getByRole('button', { name: /修改|作废|删除/ })).toHaveCount(0);
  await expect(historyRow).toContainText('300.00');
  await historyRow.getByRole('button', { name: '查看', exact: true }).click();
  // 历史行是每条商品行一条登记，第一条分配 200.00 的那行就是正在查看的这一行。
  await expectReadOnlyInvoiceDetail(page, testInfo, ['ALLOC-2026', '200.00', '有效', '业务来源分配', draft.id, firstLine.id, draft.lines[1].id, '300.00', 'Allocation evidence', 'allocation.txt']);
  const detailModal = page.locator('.modal.invoice-detail-modal');
  const detailAttachment = detailModal.getByRole('link', { name: 'allocation.txt' });
  expect((await page.request.get(new URL((await detailAttachment.getAttribute('href'))!, page.url()).href)).ok()).toBe(true);
  await detailModal.getByRole('button', { name: '关闭发票详情', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  // 查看只读：发票金额、两条分配与版本都不变。
  const viewed = (await api.request('/api/inventory')).body;
  const viewedInvoice = viewed.invoiceModel.invoices.find(item => item.number === 'ALLOC-2026');
  expect(viewedInvoice.amountMinor).toBe(50000);
  expect(viewed.invoiceModel.allocations.filter(item => item.invoiceId === viewedInvoice.id).map(item => item.amountMinor).sort((a, b) => a - b)).toEqual([20000, 30000]);
  expect(viewedInvoice.version).toBe(1);
  // 票 40：前端不再提供作废入口，改由接口作废整张主票及全部业务分配；界面核对只读结果。
  const voided = await api.command({ type: 'invoice.voidAllocated', data: { invoiceId: viewedInvoice.id, registryVersion: viewed.invoiceRegistryVersion, reason: 'Correction' } });
  expect(voided.status, JSON.stringify(voided.body)).toBe(200);
  await reloadAndWaitForApp(page);
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('ALLOC-2026');
  await expect(page.locator('.invoice-ledger tbody tr')).toHaveCount(2);
  await expect(page.locator('.invoice-ledger tbody')).toContainText('已作废');
  const voidedRow = page.getByRole('row').filter({ hasText: 'ALLOC-2026' }).first();
  await expect(voidedRow.getByRole('button', { name: /修改|作废|删除/ })).toHaveCount(0);
  await voidedRow.getByRole('button', { name: '查看', exact: true }).click();
  await expectReadOnlyInvoiceDetail(page, testInfo, ['ALLOC-2026', '已作废', '作废原因：Correction']);
  await page.locator('.modal.invoice-detail-modal').getByRole('button', { name: '关闭发票详情', exact: true }).click();
  const state = (await api.request('/api/inventory')).body;
  const rows = state.invoiceEntries.filter(entry => entry.number === 'ALLOC-2026');
  expect(rows).toHaveLength(2);
  expect(rows.every(entry => entry.voidedAt)).toBe(true);
  expect(errors).toEqual([]);
});

test('changing the invoice total amount makes checked allocations follow it', async ({ page }) => {
  test.setTimeout(120000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Follow amount product', unit: '台' });
  const secondProduct = await command('product.save', { name: 'Follow amount product two', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Follow amount supplier' });
  const draft = await command('document.save', { kind: 'purchase', date: '2026-11-22', supplierId: supplier.id, lines: [
    { productId: product.id, quantity: '2', unitPrice: '100', invoiceStatus: 'vat13Special' },
    { productId: secondProduct.id, quantity: '3', unitPrice: '100', invoiceStatus: 'vat13Special' },
  ] });
  await command('document.confirm', { id: draft.id, version: draft.version });
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  // 票 40 起工具栏「多业务登记发票」已删除：登记从采购收票商品行的「登记」进入并预选该行。
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  const [firstLine, secondLine] = draft.lines;
  await page.locator('.invoice-document-table tr').filter({ hasText: draft.id }).first().getByRole('button', { name: '登记', exact: true }).click();
  const modal = page.locator('.modal');
  await expect(modal.getByRole('combobox', { name: '往来单位', exact: true })).toHaveValue('Follow amount supplier');
  await modal.getByLabel('发票号码').fill('FOLLOW-2026');
  const firstAmount = modal.getByLabel(`分配金额 ${firstLine.id}`, { exact: true });
  const secondAmount = modal.getByLabel(`分配金额 ${secondLine.id}`, { exact: true });
  await expect(modal.getByRole('checkbox', { name: `选择 ${draft.id} ${firstLine.id}`, exact: true })).toBeChecked();
  await modal.getByRole('checkbox', { name: `选择 ${draft.id} ${secondLine.id}`, exact: true }).check();
  await expect(firstAmount).toHaveValue('200.00');
  await expect(secondAmount).toHaveValue('300.00');
  // 票 39：改发票总金额，已勾选的两条来源按 200:300 的比例跟着重算。
  await modal.getByLabel('发票总金额').fill('450');
  await expect(firstAmount).toHaveValue('180.00');
  await expect(secondAmount).toHaveValue('270.00');
  await modal.getByLabel('发票总金额').fill('100');
  await expect(firstAmount).toHaveValue('40.00');
  await expect(secondAmount).toHaveValue('60.00');
  // 总金额超过两条来源的可登记合计（200 + 300）时各自封顶，不会被放大到可登记金额以上。
  await modal.getByLabel('发票总金额').fill('600');
  await expect(firstAmount).toHaveValue('200.00');
  await expect(secondAmount).toHaveValue('300.00');
  await modal.getByLabel('发票总金额').fill('450');
  await expect(firstAmount).toHaveValue('180.00');
  await expect(secondAmount).toHaveValue('270.00');
  await modal.getByLabel('备注（必填）').fill('Follow amount evidence');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const saved = (await api.request('/api/inventory')).body;
  const invoice = saved.invoiceModel.invoices.find(item => item.number === 'FOLLOW-2026');
  expect(invoice.amountMinor).toBe(45000);
  expect(saved.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id).map(item => item.amountMinor).sort((a, b) => a - b)).toEqual([18000, 27000]);
});

test('purchase invoice quantity accepts three decimals and shows it in received records', async ({ page }) => {
  test.setTimeout(120000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  // 商品精度为 0（只能整件入库），票 41 后采购登记数量仍可按千分位小数登记，上限不变。
  const product = await command('product.save', { name: 'Decimal quantity product', specification: 'DEC-01', unit: '台', precision: 0 });
  const supplier = await command('supplier.save', { name: 'Decimal quantity supplier' });
  const draft = await command('document.save', { kind: 'purchase', date: '2026-11-25', supplierId: supplier.id, lines: [
    { productId: product.id, quantity: '10', unitPrice: '10', invoiceStatus: 'vat13Special' },
  ] });
  await command('document.confirm', { id: draft.id, version: draft.version });

  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill(draft.id);
  const table = page.locator('.invoice-document-table');
  const row = table.getByRole('row').filter({ hasText: draft.id });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '登记', exact: true }).click();
  const dialog = page.locator('.invoice-allocation-form');
  await expect(dialog).toBeVisible();
  const lineId = draft.lines[0].id;
  const quantityInput = dialog.getByLabel(`登记数量 ${lineId}`, { exact: true });
  await expect(quantityInput).toHaveValue('10');
  await expect(quantityInput).toHaveAttribute('min', '0.001');
  await expect(quantityInput).toHaveAttribute('step', '0.001');
  await expect(quantityInput).toHaveAttribute('max', '10');
  await quantityInput.fill('0.1');
  await dialog.getByLabel('发票总金额').fill('1');
  await expect(dialog.getByLabel(`分配金额 ${lineId}`, { exact: true })).toHaveValue('1.00');
  await dialog.getByLabel('发票号码').fill('DECIMAL-QTY-1');
  await dialog.getByLabel('备注（必填）').fill('采购数量三位小数');
  await dialog.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  const inventory = (await api.request('/api/inventory')).body;
  const invoice = inventory.invoiceModel.invoices.find((item: { number?: string }) => item.number === 'DECIMAL-QTY-1');
  expect(inventory.invoiceModel.allocations.filter((item: { invoiceId: string }) => item.invoiceId === invoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'purchaseLine', documentId: draft.id, sourceId: lineId, amountMinor: 100, quantityUnits: 100, quantityPrecision: 3 }),
  ]);

  // 采购收票行的「查看」弹窗：已收票记录多一列「登记数量」，显示 0.1。
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const records = page.locator('.modal.purchase-invoice-records-modal');
  await expect(records).toBeVisible();
  const card = records.locator('.invoice-record-card');
  await expect(card.getByRole('columnheader')).toHaveText(['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', '登记数量', '状态', '附件', '备注', '操作']);
  const recordRow = card.locator('tbody tr').filter({ hasText: 'DECIMAL-QTY-1' });
  await expect(recordRow).toHaveCount(1);
  await expect(recordRow.locator('td').nth(5)).toHaveText('0.1');
  await records.getByRole('button', { name: '关闭已收票记录', exact: true }).click();
  await expect(records).toHaveCount(0);

  // 再次登记：剩余可登记数量 = 10 - 0.1 = 9.9，预选数量也是 9.9；超过上限 10 仍被输入约束拦住。
  await row.getByRole('button', { name: '登记', exact: true }).click();
  const reopened = page.locator('.invoice-allocation-form');
  await expect(reopened).toBeVisible();
  await expect(reopened.getByRole('checkbox', { name: `选择 ${draft.id} ${lineId}`, exact: true })).toBeChecked();
  const again = reopened.getByLabel(`登记数量 ${lineId}`, { exact: true });
  await expect(again).toHaveValue('9.9');
  await expect(again).toHaveAttribute('max', '9.9');
  await again.fill('10.1');
  expect(await again.evaluate((element: HTMLInputElement) => element.validity.rangeOverflow)).toBe(true);
  await again.fill('0.2');
  expect(await again.evaluate((element: HTMLInputElement) => element.validity.valid)).toBe(true);
  await page.locator('.modal').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
});
