import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 48：发票台账四个页签的列序调整、单据编号可点击跳转，以及日期列表头点击切换正序 / 倒序（默认由近到远）。
 * 造数：三张不同日期的采购单、三张不同日期的销售出库单、三条采购独立登记、三条客户独立登记，
 * 外加一条需要开票的客户费用（落在客户开票页签，日期 2026-10-12），四个页签都有多行可验证排序。
 */
const APP = 'http://127.0.0.1:5403';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19468, {
    strictPort: true,
    setupPayload(payload: { records: Array<{ invoiceRequirement?: unknown; invoiceSourceVersion?: number }> }) {
      payload.records[0].invoiceRequirement = 'required';
      payload.records[0].invoiceSourceVersion = 1;
    },
  });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5403', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function openSidebarGroup(page: Page, name: string) {
  const button = page.locator('.app-sidebar').getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

const ledgerTable = (page: Page) => page.locator('.invoice-ledger table').first();
const headerTexts = (page: Page) => page.locator('.invoice-ledger table thead th').evaluateAll(ths => ths.map(th => (th.textContent || '').trim()));
const dateCells = (page: Page) => page.locator('.invoice-ledger table tbody tr').evaluateAll(rows => rows.map(row => (row.querySelector('td:nth-child(2)')?.textContent || '').trim()));
const dateHeader = (page: Page) => page.locator('.invoice-ledger table thead th').filter({ has: page.locator('.table-sort-button') });

async function openLedger(page: Page) {
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await expect(page.getByRole('tab', { name: '采购收票', exact: true })).toBeVisible();
}

async function backToLedger(page: Page) {
  await openSidebarGroup(page, '公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await expect(page.getByRole('tab', { name: '采购收票', exact: true })).toBeVisible();
}

test('发票台账四个页签的列序、日期排序与单据编号跳转', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Sort camera', specification: 'S-01', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Sort supplier' });
  const opening = await command('document.save', { kind: 'opening', date: '2026-09-01', lines: [{ productId: product.id, quantity: '20', unitPrice: '10' }] });
  await command('document.confirm', { id: opening.id, version: opening.version });

  const purchaseIds: Record<string, string> = {};
  for (const date of ['2026-09-05', '2026-11-15', '2026-12-10']) {
    const doc = await command('document.save', { kind: 'purchase', date, supplierId: supplier.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100', invoiceStatus: 'vat13Special' }] });
    await command('document.confirm', { id: doc.id, version: doc.version });
    purchaseIds[date] = doc.id;
  }
  const dispatchIds: Record<string, string> = {};
  for (const date of ['2026-10-01', '2026-11-20', '2026-12-05']) {
    const doc = await command('document.save', { kind: 'dispatch', mode: 'sale', date, clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金', invoiceStatus: 'vat13Special' }] });
    await command('document.confirm', { id: doc.id, version: doc.version });
    dispatchIds[date] = doc.id;
  }
  for (const [index, date] of ['2026-10-20', '2026-11-05', '2026-12-01'].entries()) {
    const saved = await api.command({ type: 'invoice.add', data: { standalone: true, kind: 'purchase', supplierId: supplier.id, partyName: supplier.name, productName: 'Sort item', invoiceType: 'vat13Special', quantity: 1, amount: 10, date, number: `SORT-P-${index}`, note: 'Fixture' } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }
  for (const [index, date] of ['2026-09-15', '2026-10-25', '2026-12-12'].entries()) {
    const saved = await api.command({ type: 'invoice.add', data: { standalone: true, kind: 'dispatch', clientId: 'client', partyName: '测试公司', productName: 'Sort item', invoiceType: 'vat13Special', quantity: 1, amount: 10, date, number: `SORT-D-${index}`, note: 'Fixture' } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }

  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await openLedger(page);

  // 采购收票：上下游、日期、单据前置，其余列不变。
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await expect(ledgerTable(page).locator('tbody tr')).toHaveCount(3);
  expect(await headerTexts(page)).toEqual(['上下游', '日期', '单据', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已收票金额', '操作']);
  await expect.poll(() => dateCells(page)).toEqual(['2026-12-10', '2026-11-15', '2026-09-05']);
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'descending');
  await expect(dateHeader(page).locator('.table-sort-button')).toHaveAttribute('aria-label', '日期，当前降序，点击切换排序');
  await page.screenshot({ path: 'test-results/invoice-ledger-columns-purchase-desc.png', fullPage: true });

  // 点日期表头切换为正序，再点一次回到由近到远。
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'ascending');
  await expect(dateHeader(page).locator('.table-sort-button')).toHaveAttribute('aria-label', '日期，当前升序，点击切换排序');
  await expect.poll(() => dateCells(page)).toEqual(['2026-09-05', '2026-11-15', '2026-12-10']);
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'descending');
  await expect.poll(() => dateCells(page)).toEqual(['2026-12-10', '2026-11-15', '2026-09-05']);

  // 采购收票「单据」列的编号是按钮，点击跳到进销存采购列表并定位该单。
  const purchaseRow = ledgerTable(page).locator('tbody tr').filter({ has: page.locator(`td[title="${purchaseIds['2026-12-10']}"]`) });
  const purchaseLink = purchaseRow.locator('td.invoice-document-id button.invoice-customer-link');
  await expect(purchaseLink).toHaveAccessibleName(/^查看采购单据 /);
  await purchaseLink.click();
  await expect(page.getByRole('textbox', { name: '搜索进销存', exact: true })).toHaveValue(purchaseIds['2026-12-10']);
  await expect(page.getByRole('row').filter({ hasText: purchaseIds['2026-12-10'] })).toHaveCount(1);

  await backToLedger(page);

  // 客户开票：客户、日期、客户费用单据、商品出库单据前置，其余列不变。
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
  await expect(ledgerTable(page).locator('tbody tr')).toHaveCount(4);
  expect(await headerTexts(page)).toEqual(['客户', '日期', '客户费用单据', '商品出库单据', '商品名称', '型号', '单据数量', '发票状态', '已登记数量', '待登记数量', '已开票金额', '操作']);
  await expect.poll(() => dateCells(page)).toEqual(['2026-12-05', '2026-11-20', '2026-10-12', '2026-10-01']);
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'descending');

  // 客户开票「商品出库单据」列的编号是按钮，点击跳到进销存出库列表并定位该单。
  const dispatchRow = ledgerTable(page).locator('tbody tr').filter({ has: page.locator(`td[title="${dispatchIds['2026-12-05']}"]`) });
  const dispatchLink = dispatchRow.locator('td.invoice-document-id button.invoice-customer-link');
  await expect(dispatchLink).toHaveAccessibleName(/^查看商品出库单据 /);
  await dispatchLink.click();
  await expect(page.getByRole('textbox', { name: '搜索进销存', exact: true })).toHaveValue(dispatchIds['2026-12-05']);
  await expect(page.getByRole('row').filter({ hasText: dispatchIds['2026-12-05'] })).toHaveCount(1);

  await backToLedger(page);
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
  await expect(ledgerTable(page).locator('tbody tr')).toHaveCount(4);
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'ascending');
  await expect.poll(() => dateCells(page)).toEqual(['2026-10-01', '2026-10-12', '2026-11-20', '2026-12-05']);
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'descending');

  // 采购收票记录：往来单位、日期、类型 / 票种前置，单据随后，其余列不变。
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(ledgerTable(page).locator('tbody tr')).toHaveCount(3);
  expect(await headerTexts(page)).toEqual(['往来单位', '日期', '类型 / 票种', '单据', '商品 / 型号', '发票号码', '数量', '金额', '附件', '备注', '操作员', '状态', '操作']);
  await expect.poll(() => dateCells(page)).toEqual(['2026-12-01', '2026-11-05', '2026-10-20']);
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'descending');
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'ascending');
  await expect.poll(() => dateCells(page)).toEqual(['2026-10-20', '2026-11-05', '2026-12-01']);
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'descending');

  // 客户开票记录：往来单位、日期、类型 / 票种、客户费用单据、商品出库单据前置，其余列不变。
  await page.getByRole('tab', { name: '客户开票记录', exact: true }).click();
  await expect(ledgerTable(page).locator('tbody tr')).toHaveCount(3);
  expect(await headerTexts(page)).toEqual(['往来单位', '日期', '类型 / 票种', '客户费用单据', '商品出库单据', '商品 / 型号', '发票号码', '数量', '金额', '附件', '备注', '操作员', '状态', '操作']);
  await expect.poll(() => dateCells(page)).toEqual(['2026-12-12', '2026-10-25', '2026-09-15']);
  await dateHeader(page).locator('.table-sort-button').click();
  await expect(dateHeader(page)).toHaveAttribute('aria-sort', 'ascending');
  await expect.poll(() => dateCells(page)).toEqual(['2026-09-15', '2026-10-25', '2026-12-12']);
  await page.screenshot({ path: 'test-results/invoice-ledger-columns-dispatch-history-asc.png', fullPage: true });

  expect(errors).toEqual([]);
});
