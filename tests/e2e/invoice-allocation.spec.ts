import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let receiptAccountId: string;

async function checkCorrectionRecoveryLayout(page: Page, testInfo: TestInfo) {
  const retry = page.getByRole('button', { name: '重试原更正请求', exact: true });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await retry.scrollIntoViewIfNeeded();
    await expect(retry).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const banner = await retry.locator('..').boundingBox();
    expect(banner).not.toBeNull();
    expect(banner!.x).toBeGreaterThanOrEqual(0);
    expect(banner!.x + banner!.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({ path: testInfo.outputPath(`correction-recovery-${width}.png`) });
  }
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
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await page.locator('.invoice-document-table').getByRole('row').filter({ hasText: documents[0].id }).getByRole('button', { name: '登记收票', exact: true }).click();
  const dialog = page.locator('.invoice-allocation-form');
  const pagination = dialog.getByRole('navigation', { name: '业务来源分页' });
  await expect(dialog.locator('tbody tr')).toHaveCount(5);
  await expect(dialog.getByRole('checkbox', { name: `选择 ${documents[0].id} ${documents[0].lineId}`, exact: true })).toBeChecked();
  await dialog.getByLabel(`分配金额 ${documents[0].lineId}`, { exact: true }).fill('80');
  await pagination.getByRole('button', { name: '下一页' }).click();
  await expect(dialog.locator('tbody tr')).toHaveCount(1);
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
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  const table = page.locator('.invoice-document-table');
  await expect(table.getByRole('columnheader', { name: '供应商', exact: true })).toBeVisible();
  const row = table.getByRole('row').filter({ hasText: draft.body.result.id });
  await expect(row.getByRole('cell').nth(7)).toHaveText('13%专票');
  await expect(row.getByRole('cell').nth(7).locator('select')).toHaveCount(0);
  await expect(row.getByRole('button', { name: '登记收票', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: draft.body.result.id }).getByRole('cell').nth(7)).toHaveText('13%专票');
  const editable = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, invoiceStatus: 'vat13Special', supplierPaymentStatus: 'onAccount' }] } });
  expect(editable.status, JSON.stringify(editable.body)).toBe(200);
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).click();
  const purchaseRow = page.locator('.inventory-purchase-table').getByRole('row').filter({ hasText: editable.body.result.id });
  await expect(page.locator('.inventory-purchase-table').getByRole('columnheader', { name: '发票状态', exact: true })).toBeVisible();
  await expect(purchaseRow).toContainText('13%专票');
  await purchaseRow.getByRole('button', { name: '编辑', exact: true }).click();
  const picker = page.getByRole('combobox', { name: '供应商', exact: true });
  await expect(picker).toHaveValue(supplier.name);
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('listbox', { name: '供应商选择列表', exact: true })).toHaveCount(0);
  await picker.click();
  await expect(page.getByRole('listbox', { name: '供应商选择列表', exact: true })).toBeVisible();
  const requirement = page.getByLabel('采购发票', { exact: true });
  await expect(requirement.locator('option[value="unknown"]')).toHaveCount(0);
  expect(await requirement.locator('option').allTextContents()).not.toContain('未确定');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  const unselected = await api.command({ type: 'document.save', data: { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100, supplierPaymentStatus: 'onAccount' }] } });
  expect(unselected.status, JSON.stringify(unselected.body)).toBe(200);
  await page.reload();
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
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: draft.body.result.id })).toBeVisible();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: unknownDraft.body.result.id })).toHaveCount(0);
  await expect(page.locator('.invoice-document-table').getByText('请选择', { exact: true })).toHaveCount(0);
  if (!await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).isVisible()) await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).click();
  await page.reload();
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
  await page.reload();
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
  await sidebar.getByRole('button', { name: '客户出库', exact: true }).click();
  const row = page.locator('.inventory-dispatch-table').getByRole('row').filter({ hasText: dispatch.id });
  await row.getByRole('button', { name: '未确定', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '客户发票状态', exact: true });
  await dialog.getByLabel('客户发票状态 1', { exact: true }).selectOption('vat3Special');
  await dialog.getByRole('button', { name: '确定', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole('button', { name: '待开票', exact: true })).toBeVisible();
  const colors = await row.locator('td').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).backgroundColor));
  expect(colors.at(-1)).toBe(colors.at(-2));
  await page.reload();
  await expect(row.getByRole('button', { name: '待开票', exact: true })).toBeVisible();
  const after = (await api.request('/api/state')).body.payload.records.find(item => item.sourceId === dispatch.id);
  expect(after.invoiceRequirement).toEqual(before.invoiceRequirement);
  const extraPurchase = await command('document.save', { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [{ productId: product.id, quantity: 1, unitPrice: 100 }] });
  await command('document.confirm', { id: extraPurchase.id, version: extraPurchase.version });
  const unknownDraft = await command('document.save', { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: 'Fixture', date: '2026-11-23', lines: [{ productId: product.id, quantity: 1, unitPrice: 150 }] });
  await command('document.confirm', { id: unknownDraft.id, version: unknownDraft.version });
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
  const ledgerRow = page.locator('.invoice-document-table').getByRole('row').filter({ hasText: dispatch.id });
  await expect(ledgerRow.getByRole('cell').nth(7)).toHaveText('3%专票');
  await expect(ledgerRow.getByRole('cell').nth(7).locator('select')).toHaveCount(0);
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: unknownDraft.id })).toHaveCount(0);
  await expect(page.locator('.invoice-document-table').getByText('请选择', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(ledgerRow).toBeVisible();
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: unknownDraft.id })).toHaveCount(0);
});

test('voided invoice deletion persists and invoice history actions use icons', async ({ page }) => {
  const supplier = (await api.command({ type: 'supplier.save', data: { name: 'Delete invoice supplier' } })).body.result;
  const saved = await api.command({ type: 'invoice.add', data: { standalone: true, kind: 'purchase', supplierId: supplier.id, partyName: supplier.name, productName: 'Delete test', invoiceType: 'vat13Special', quantity: 1, amount: 10, date: '2026-11-23', number: 'DELETE-VOID-TEST', note: 'Fixture' } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: '开票公司', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('开票公司筛选', { exact: true })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'DELETE-VOID-TEST' });
  await expect(row.getByRole('cell')).toHaveCount(14);
  for (const name of ['修改', '作废']) {
    const button = row.getByRole('button', { name, exact: true });
    await expect(button).toHaveText('');
    await expect(button.locator('svg')).toHaveCount(1);
    await expect(button).toHaveAttribute('title', name);
  }
  await expect(row.getByRole('button', { name: '删除', exact: true })).toHaveCount(0);
  expect((await api.command({ type: 'invoice.void', data: { entryId: saved.body.result.id, reason: 'Fixture deletion' } })).status).toBe(200);
  await page.reload();
  page.once('dialog', dialog => dialog.accept());
  await row.getByRole('button', { name: '删除', exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tab', { name: '采购收票记录', exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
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
    await expect(modal.getByLabel('往来单位')).toHaveValue(record.clientId);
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
  await expect(requirement.locator('option')).toHaveText(['需要发票', '不需要发票']);
  await requirement.selectOption('required');
  await expect(requirement).toHaveValue('required');
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  expect((await api.request('/api/state')).body.payload.records).toEqual(before);
  await page.getByRole('button', { name: '编辑费用明细', exact: true }).click();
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
  await expect(method.locator('option')).toHaveText(['请选择', 'Invoice receipt cash', '来往顶账']);
  await expect(modal).not.toContainText('收款账户分配');
  await expect(modal.getByLabel('收款账户1', { exact: true })).toHaveCount(0);
  await expect(modal.getByLabel('收款分配金额1', { exact: true })).toHaveCount(0);
  await method.selectOption('来往顶账');
  await method.selectOption(receiptAccountId);
  await modal.getByLabel('收款金额（元）').fill('25');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`receipt-account-${width}.png`) });
  }
});

test('legacy standalone invoice correction preserves history and exact retry', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const added = await api.request('/api/inventory/commands', { type: 'invoice.add', operationId: crypto.randomUUID(), data: { standalone: true, kind: 'purchase', invoiceType: 'vat3Special', partyName: 'Correction supplier', productName: 'Legacy item', quantity: '1', amount: '100', number: 'LEGACY-CORRECTION', date: '2026-11-23', note: 'Original evidence' } });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByLabel('选择更正旧登记或独立发票').selectOption({ label: 'LEGACY-CORRECTION · 100.00' });
  const modal = page.locator('.modal');
  await modal.getByLabel('发票金额', { exact: true }).fill('120');
  await modal.getByLabel('更正原因', { exact: true }).fill('Verified invoice amount');
  for (const width of [1280, 320, 390, 430]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(modal.getByRole('button', { name: '保存更正' })).toBeInViewport();
    if (width === 320) await page.screenshot({ path: testInfo.outputPath('legacy-correction-320.png') });
  }
  const requests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.correctLegacy') return route.continue();
    requests.push(input);
    if (requests.length === 1) { expect((await route.fetch()).ok()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  await modal.getByRole('button', { name: '保存更正' }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await page.reload();
  await checkCorrectionRecoveryLayout(page, testInfo);
  await page.getByRole('button', { name: '重试原更正请求', exact: true }).click();
  await expect(page.getByRole('button', { name: '重试原更正请求', exact: true })).toHaveCount(0);
  await expect(modal).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  await page.getByLabel('查看旧登记或独立发票变更记录').selectOption({ label: 'LEGACY-CORRECTION · 120.00' });
  await expect(modal).toContainText('Verified invoice amount');
  await expect(modal).toContainText('100.00');
  await expect(modal).toContainText('120.00');
  const saved = (await api.request('/api/inventory')).body;
  expect(saved.invoiceEntries.filter(item => item.id === added.body.result.id)).toHaveLength(1);
  expect(saved.invoiceEntries.find(item => item.id === added.body.result.id).version).toBe(2);
});

test('manual fee invoice allocates amounts without product quantities', async ({ page }) => {
  test.setTimeout(90000);
  const snapshot = (await api.request('/api/state')).body;
  const record = snapshot.payload.records[0];
  const updated = { ...record, invoiceRequirement: { status: 'required' } };
  const saved = await api.request('/api/state/records', { items: [updated] }, 'PUT', { 'if-match': String(snapshot.version) });
  expect(saved.status).toBe(200);
  await page.goto('http://127.0.0.1:5219');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  await page.getByRole('button', { name: '编辑费用明细', exact: true }).click();
  const feeModal = page.locator('.record-modal');
  await expect(feeModal.getByLabel('客户发票要求')).toHaveValue('required');
  await feeModal.getByLabel('客户发票要求').selectOption('notRequired');
  await feeModal.getByLabel('业务经理').selectOption({ index: 1 });
  await feeModal.getByRole('button', { name: '保存费用明细' }).click();
  await expect(feeModal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.records[0].invoiceRequirement.status).toBe('notRequired');
  await page.getByRole('button', { name: '编辑费用明细', exact: true }).click();
  await feeModal.getByLabel('客户发票要求').selectOption('required');
  await feeModal.getByRole('button', { name: '保存费用明细' }).click();
  await expect(feeModal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.records[0].invoiceRequirement.status).toBe('required');
  await page.getByRole('button', { name: `查看费用发票 ${record.id}`, exact: true }).click();
  await page.getByRole('button', { name: '登记客户开票', exact: true }).click();
  await expect(page.locator('.modal').getByLabel('往来单位')).toHaveValue(record.clientId);
  await expect(page.locator('.modal').getByRole('checkbox', { name: `选择 ${record.docId} ${record.id}`, exact: true })).toBeChecked();
  const modal = page.locator('.modal');
  await modal.getByLabel('发票号码').fill('MANUAL-BROWSER');
  await modal.getByLabel('发票总金额').fill('100');
  await modal.getByLabel('备注（必填）').fill('Manual fee invoice');
  await modal.getByRole('checkbox', { name: `选择 ${record.docId} ${record.id}`, exact: true }).check();
  await modal.getByLabel(`分配金额 ${record.id}`, { exact: true }).fill('100');
  await expect(modal.getByLabel(`登记数量 ${record.id}`, { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(modal.getByRole('button', { name: '保存登记' })).toBeInViewport();
  const registrationRequests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.allocate') { await route.continue(); return; }
    registrationRequests.push(input);
    if (registrationRequests.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await expect(modal.getByRole('button', { name: '保存登记' })).toBeEnabled();
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal).toContainText('已登记金额：100.00');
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
  await page.getByLabel('选择更正发票').selectOption({ label: 'MANUAL-BROWSER · 100.00' });
  await expect(modal).toContainText('更正发票登记');
  await modal.getByLabel('备注（必填）').fill('Verified manual fee invoice');
  await modal.getByLabel('更正原因', { exact: true }).fill('Correct manual fee evidence');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.getByLabel('查看发票变更记录').selectOption({ label: 'MANUAL-BROWSER · 100.00' });
  await expect(modal).toContainText('Correct manual fee evidence');
  await expect(modal).toContainText('Verified manual fee invoice');
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  const corrected = (await api.request('/api/inventory')).body;
  expect(corrected.invoiceModel.invoices.find(item => item.id === invoice.id).version).toBe(invoice.version + 1);
  expect((await api.request('/api/state')).body.payload.records.find(item => item.id === record.id).amount).toBe(updated.amount);
});

test('payment invoice entry opens its fee source without changing receipt amounts', async ({ page }) => {
  test.setTimeout(90000);
  const snapshot = (await api.request('/api/state')).body;
  const payment = { id: 'invoice-payment', clientId: 'client', docId: 'fee', paymentDate: '2026-11-21', method: '现金', amount: 50, note: 'Invoice entry fixture' };
  expect((await api.request('/api/state/payments', { items: [...snapshot.payload.payments, payment] }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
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
  await expect(modal).toContainText('fee · fee');
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('button', { name: '查看回款关联发票 invoice-payment', exact: true })).toBeVisible();
  expect((await api.request('/api/state')).body.payload.payments.find(item => item.id === payment.id).amount).toBe(50);

  const current = (await api.request('/api/state')).body;
  const original = current.payload.records.find(item => item.id === 'fee');
  const second = { ...original, id: 'fee-second', feeType: 'Second invoice source' };
  const savedSources = await api.request('/api/state/records', { items: [...current.payload.records, second] }, 'PUT', { 'if-match': String(current.version) });
  expect(savedSources.status, JSON.stringify(savedSources.body)).toBe(200);
  await page.reload();
  await page.getByRole('button', { name: '查看回款关联发票 invoice-payment', exact: true }).click();
  await expect(modal).toContainText('选择回款关联费用');
  await expect(modal.getByRole('button', { name: /fee · fee-second ·/ })).toBeVisible();
  await modal.getByRole('button', { name: /fee · fee-second ·/ }).click();
  await expect(modal).toContainText('客户开票明细');
  await expect(modal).toContainText('fee · fee-second');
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
  await expect(modal.getByRole('button', { name: '保存并查看发票', exact: true })).toBeEnabled();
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
    await modal.getByRole('button', { name: '保存并查看发票', exact: true }).click();
    await expect.poll(() => submittedIds.length).toBe(1);
    await expect(modal.getByRole('button', { name: '正在保存', exact: true })).toBeDisabled();
    await expect(modal.getByLabel('收款金额（元）')).toBeDisabled();
    await expect(modal.getByRole('button', { name: '取消', exact: true })).toBeVisible();
    await expect(modal).not.toContainText('客户开票明细');
  } finally {
    releaseResponse();
  }
  await expect(modal.getByRole('button', { name: '保存并查看发票', exact: true })).toBeEnabled();
  await modal.getByRole('button', { name: '保存并查看发票', exact: true }).click();
  await expect(modal).toContainText('选择回款关联费用', { timeout: 20000 });
  await modal.getByRole('button', { name: /fee · fee · 服务费/ }).click();
  await expect(modal).toContainText('客户开票明细');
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
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(modal).toBeVisible();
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
  await page.reload();
  await expect(modal).toBeVisible({ timeout: 30000 });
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
  await modal.getByLabel('供应商', { exact: true }).selectOption('旧供应商');
  await modal.getByLabel('报销人', { exact: true }).selectOption({ index: 1 });
  await modal.getByLabel('费用类型', { exact: true }).selectOption({ index: 1 });
  await modal.getByLabel('成本费用（元）').fill('80');
  await modal.getByLabel('备注', { exact: true }).fill('Manual invoice cost');
  await modal.getByLabel('供应商发票要求').selectOption('required');
  await expect(modal.getByLabel('收票供应商')).toHaveValue('');
  await modal.getByLabel('收票供应商').selectOption(supplier.id);
  await modal.getByRole('button', { name: /保存成本/ }).click();
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.costs.find(item => item.note === 'Manual invoice cost')?.invoiceSupplierId).toBe(supplier.id);
  const cost = (await api.request('/api/state')).body.payload.costs.find(item => item.note === 'Manual invoice cost');
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('button', { name: '多业务登记发票', exact: true }).click();
  await modal.getByLabel('登记类型', { exact: true }).selectOption('purchase');
  await modal.getByLabel('往来单位').selectOption(supplier.id);
  await modal.getByLabel('发票号码').fill('MANUAL-COST-BROWSER');
  await modal.getByLabel('发票总金额').fill('80');
  await modal.getByLabel('备注（必填）').fill('Manual cost purchase invoice');
  await modal.getByRole('checkbox', { name: `选择 fee ${cost.id}`, exact: true }).check();
  await modal.getByLabel(`分配金额 ${cost.id}`, { exact: true }).fill('80');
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
  await page.getByRole('button', { name: `查看商品行发票 ${purchase.id} ${purchase.lines[0].id}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: '单据详情', exact: true })).toHaveCount(0);
  const modal = page.locator('.modal');
  await modal.getByRole('button', { name: '登记供应商收票', exact: true }).click();
  await expect(modal.getByLabel('往来单位')).toHaveValue(supplier.id);
  await expect(modal.getByLabel(`登记数量 ${purchase.lines[0].id}`, { exact: true })).toHaveValue('2');
  await expect(modal.getByLabel(`分配金额 ${purchase.lines[0].id}`, { exact: true })).toHaveValue('200.00');
  await modal.getByLabel('发票号码').fill('LINE-PURCHASE-INVOICE');
  await modal.getByLabel('备注（必填）').fill('Purchase line invoice');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toContainText('LINE-PURCHASE-INVOICE');
  await expect(modal.getByRole('button', { name: '登记供应商收票', exact: true })).toHaveCount(0);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await modal.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '单据详情', exact: true })).toBeVisible();
  const inventory = (await api.request('/api/inventory')).body;
  const invoice = inventory.invoiceModel.invoices.find(item => item.number === 'LINE-PURCHASE-INVOICE');
  expect(inventory.invoiceModel.allocations.filter(item => item.invoiceId === invoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'purchaseLine', documentId: purchase.id, sourceId: purchase.lines[0].id, amountMinor: 20000, quantityUnits: 2 }),
  ]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('dialog', { name: '单据详情', exact: true }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索发票台账管理', exact: true }).fill('LINE-PURCHASE-INVOICE');
  const entry = inventory.invoiceEntries.find(item => item.registryInvoiceId === invoice.id);
  await page.getByRole('button', { name: `查看发票业务来源 ${entry.id}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: '单据详情', exact: true })).toContainText(purchase.id);
  await page.getByRole('dialog', { name: '单据详情', exact: true }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '返回上一页', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '搜索发票台账管理', exact: true })).toHaveValue('LINE-PURCHASE-INVOICE');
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
  await page.getByRole('button', { name: `查看费用发票 ${fee.id}`, exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByRole('button', { name: `查看关联商品行发票 ${dispatch.lines[0].id}`, exact: true }).click();
  await modal.getByRole('button', { name: '登记客户开票', exact: true }).click();
  await expect(modal.getByLabel('往来单位')).toHaveValue('client');
  await expect(modal.getByLabel(`登记数量 ${dispatch.lines[0].id}`, { exact: true })).toHaveValue('2');
  await expect(modal.getByLabel(`分配金额 ${dispatch.lines[0].id}`, { exact: true })).toHaveValue('300.00');
  await modal.getByLabel('发票号码').fill('GENERATED-SALE-INVOICE');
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
  await expect(modal.locator('dt').filter({ hasText: '开票日期' })).toBeVisible();
  await expect(modal.locator('.business-invoice-note')).toContainText('Sale line invoice');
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
  await modal.getByRole('button', { name: '登记供应商收票', exact: true }).click();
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
    expect.objectContaining({ sourceType: 'purchaseLine', sourceId: purchase.lines[0].id, documentId: purchase.id, amountMinor: 20000, quantityUnits: 2 }),
  ]);
  expect((await api.request('/api/state')).body.payload.costs.find(item => item.id === cost.id)).toEqual(cost);
});

test('allocated invoice keeps retries exact, shares attachments and voids all allocations', async ({ page }, testInfo) => {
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
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('button', { name: '多业务登记发票', exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByLabel('往来单位').selectOption(supplier.id);
  await modal.getByLabel('发票号码').fill('ALLOC-2026');
  await modal.getByLabel('发票总金额').fill('500');
  await modal.getByLabel('备注（必填）').fill('Allocation evidence');
  for (const line of draft.lines) await modal.getByRole('checkbox', { name: `选择 ${draft.id} ${line.id}`, exact: true }).check();
  await modal.locator('input[type=file]').setInputFiles({ name: 'allocation.txt', mimeType: 'text/plain', buffer: Buffer.from('allocation evidence') });
  await expect(modal.getByRole('link', { name: 'allocation.txt' })).toBeVisible();
  for (const width of [320, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await modal.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await expect(modal.getByRole('button', { name: '保存登记' })).toBeInViewport();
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
  await page.getByLabel('选择更正发票').selectOption({ label: 'ALLOC-2026 · 500.00' });
  await expect(modal).toContainText('更正发票登记');
  await modal.getByLabel('发票总金额').fill('450');
  await modal.getByLabel(`分配金额 ${draft.lines[0].id}`, { exact: true }).fill('180');
  await modal.getByLabel(`分配金额 ${draft.lines[1].id}`, { exact: true }).fill('270');
  await modal.getByLabel('更正原因', { exact: true }).fill('Correct recorded amount');
  const editRequests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.updateAllocated') { await route.continue(); return; }
    editRequests.push(input);
    if (editRequests.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await expect(modal.getByRole('button', { name: '保存登记', exact: true })).toBeEnabled();
  await page.reload();
  await checkCorrectionRecoveryLayout(page, testInfo);
  await page.getByRole('button', { name: '重试原更正请求', exact: true }).click();
  await expect(page.getByRole('button', { name: '重试原更正请求', exact: true })).toHaveCount(0);
  await expect(modal).toHaveCount(0);
  expect(editRequests).toHaveLength(2);
  expect(editRequests[0]).toEqual(editRequests[1]);
  await page.unroute('**/api/inventory/commands');
  await expect(page.locator('.invoice-statistics strong').nth(0)).toHaveText('450.00');
  await page.getByLabel('查看发票变更记录').selectOption({ label: 'ALLOC-2026 · 450.00' });
  await expect(modal).toContainText('更正前');
  await expect(modal).toContainText('500.00');
  await expect(modal).toContainText('450.00');
  await expect(modal).toContainText('Correct recorded amount');
  const historyAttachment = modal.getByRole('link', { name: 'allocation.txt' }).first();
  expect((await page.request.get(new URL((await historyAttachment.getAttribute('href'))!, page.url()).href)).ok()).toBe(true);
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await page.getByRole('button', { name: '作废', exact: true }).first().click();
  await expect(modal).toContainText('作废整张发票及所有分配');
  await modal.getByLabel('作废原因').fill('Correction');
  const voidRequests: unknown[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.voidAllocated') { await route.continue(); return; }
    voidRequests.push(input);
    if (voidRequests.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '确认作废', exact: true }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await expect(modal.getByRole('button', { name: '确认作废', exact: true })).toBeEnabled();
  await modal.getByRole('button', { name: '确认作废', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(voidRequests).toHaveLength(2);
  expect(voidRequests[0]).toEqual(voidRequests[1]);
  await expect(page.getByRole('button', { name: '作废', exact: true })).toHaveCount(0);
  await page.reload();
  const state = await api.request('/api/inventory');
  const rows = state.body.invoiceEntries.filter(entry => entry.number === 'ALLOC-2026');
  expect(rows).toHaveLength(2);
  expect(rows.every(entry => entry.voidedAt)).toBe(true);
  expect(errors).toEqual([]);
});
