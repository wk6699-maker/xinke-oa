import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test('供应商结算逐笔付款并保留明细', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const product = (await api.command({ type: 'product.save', data: { name: '付款验收商品', unit: '台' } })).body.result;
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '付款验收供应商' } })).body.result;
  async function confirm(data: unknown) {
    const draft = await api.command({ type: 'document.save', data });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const result = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return result.body.result;
  }
  const purchase = await confirm({ kind: 'purchase', supplierId: supplier.id, date: '2026-10-16', lines: [{ productId: product.id, quantity: '1', unitPrice: '5000', supplierPaymentStatus: 'onAccount' }] });
  const accounts = (await api.request('/api/funds/accounts')).body;
  const created = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'supplier-settlement-cash', version: accounts.version, data: { name: 'Supplier settlement cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, enabled: true, grants: [] } });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const accountId = created.body.result.account.id;
  await page.goto('http://127.0.0.1:5186');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  const openGroup = async (name: string) => { const button = sidebar.getByRole('button', { name, exact: true }); if (await button.getAttribute('aria-expanded') !== 'true') await button.click(); };
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '上下游付款管理', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: purchase.id });
  const inventory = (await api.request('/api/inventory')).body;
  const operatorName = inventory.operators.find(item => item.id === purchase.confirmedBy).name;
  await row.getByRole('button', { name: '采购单详情', exact: true }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByText(`操作员：${operatorName}`, { exact: true })).toBeVisible();
  await detail.getByText('操作信息', { exact: true }).click();
  await expect(detail.getByText(`版本：${purchase.version}`, { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: '关闭', exact: true }).click();
  const receipt = { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAccAAAAASUVORK5CYII=', 'base64') };
  for (const [amount, name, total] of [[1200, 'receipt.png', 1200], [800, 'receipt-second.png', 2000]] as const) {
    await row.getByRole('button', { name: '付款明细', exact: true }).click();
    await page.getByRole('dialog', { name: '付款明细', exact: true }).getByRole('button', { name: '登记付款', exact: true }).click();
    const payment = page.getByRole('dialog', { name: '登记采购付款', exact: true });
    await payment.getByLabel('本次付款金额', { exact: true }).fill(String(amount));
    await payment.getByLabel('付款日期', { exact: true }).fill('2026-10-16');
    await payment.getByLabel('付款方式', { exact: true }).selectOption(accountId);
    await payment.getByLabel('付款附件', { exact: true }).setInputFiles({ ...receipt, name });
    await expect(payment.getByRole('link', { name, exact: true })).toBeVisible();
    await payment.getByRole('button', { name: '登记付款', exact: true }).click();
    await expect(payment).toHaveCount(0);
    // 采购结算列：供应商 | 费用类型 | 费用单据 | 应付 | 已付款 | 退货冲抵 | 未付款（票 01 起多了「费用类型」列）。
    await expect(row.getByRole('cell').nth(4)).toHaveText(total.toFixed(2));
    await expect(row.getByRole('cell').nth(6)).toHaveText((5000 - total).toFixed(2));
  }
  await page.reload();
  await row.getByRole('button', { name: '付款明细', exact: true }).click();
  const payments = page.getByRole('dialog', { name: '付款明细', exact: true });
  for (const name of ['receipt.png', 'receipt-second.png']) {
    const link = payments.getByRole('link', { name, exact: true });
    await expect(link).toBeVisible();
    expect((await page.request.get(new URL((await link.getAttribute('href'))!, page.url()).href)).status()).toBe(200);
  }
  await expect(payments.getByRole('cell', { name: operatorName, exact: true })).toHaveCount(2);
  await payments.getByRole('button', { name: '关闭', exact: true }).click();
  const stored = (await api.request('/api/inventory')).body.documents.find(item => item.id === purchase.id);
  expect(stored.supplierPayments.map(item => item.amount)).toEqual([1200, 800]);
  // 票 06：已入账的供应商付款可以删除，删除时作废原资金分录；再按原金额登记回来，后续口径不变。
  const second = stored.supplierPayments[1];
  const deletion = await api.command({ type: 'supplierPayment.delete', data: { id: stored.id, version: stored.version, paymentId: second.id } });
  expect(deletion.status, JSON.stringify(deletion.body)).toBe(200);
  const afterDeletion = (await api.request('/api/inventory')).body.documents.find(item => item.id === stored.id);
  expect(afterDeletion.supplierPayments.map(item => item.amount)).toEqual([1200]);
  expect(afterDeletion.supplierPaidAmount).toBe(1200);
  const ledgerAfterDeletion = (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;
  expect(ledgerAfterDeletion.entries).toHaveLength(1);
  expect(ledgerAfterDeletion.closingMinor).toBe(880000);
  const restoredProof = await api.request('/api/uploads', { name: 'restored.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cmVzdG9yZWQ=' });
  const restored = await api.command({ type: 'supplierPayment.add', operationId: 'restore-second', data: { id: afterDeletion.id, version: afterDeletion.version, amount: '800', date: second.date, method: second.method, attachments: [restoredProof.body.attachment] }, funds: { version: (await api.request('/api/funds/accounts')).body.version, splits: [{ accountId, amountMinor: 80000 }] } });
  expect(restored.status, JSON.stringify(restored.body)).toBe(200);
  const restoredDoc = (await api.request('/api/inventory')).body.documents.find(item => item.id === stored.id);
  expect(restoredDoc.supplierPayments.map(item => item.amount)).toEqual([1200, 800]);
  expect(restoredDoc.supplierPaidAmount).toBe(2000);
  const returned = await confirm({ kind: 'supplierReturn', supplierId: supplier.id, date: '2026-10-17', lines: [{ productId: product.id, quantity: '1', unitPrice: '5000' }] });
  await page.reload();
  await openGroup('财务管理');
  await sidebar.getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '供应商退款管理', exact: true }).click();
  const returnRow = page.getByRole('row').filter({ hasText: returned.id });
  // 两笔付款都已入账、仍为已付款 2000，退货 5000 因此能冲抵 3000，只剩 2000 待退。
  // 财务视图退货行：供应商 | 退货单据 | 应退 | 退款已到账 | 已冲抵 | 供应商待退款 | 操作。
  await expect(returnRow.getByRole('cell').nth(2)).toHaveText('5000.00');
  await expect(returnRow.getByRole('cell').nth(4)).toHaveText('3000.00');
  await expect(returnRow.getByRole('cell').nth(5)).toHaveText('2000.00');
  await returnRow.getByRole('button', { name: '登记供应商退款到账', exact: true }).click();
  const refund = page.getByRole('dialog', { name: '登记供应商退款到账', exact: true });
  await refund.getByLabel('金额', { exact: true }).fill('2000');
  await refund.getByLabel('日期', { exact: true }).fill('2026-10-17');
  await refund.getByLabel('退款方式', { exact: true }).selectOption(accountId);
  await refund.getByLabel('备注', { exact: true }).fill('退款凭证');
  await refund.getByLabel('退款附件', { exact: true }).setInputFiles({ ...receipt, name: 'refund.png' });
  await expect(refund.getByRole('link', { name: 'refund.png', exact: true })).toBeVisible();
  await refund.getByRole('button', { name: '登记', exact: true }).click();
  await expect(refund).toHaveCount(0);
  await expect(returnRow.getByRole('cell').nth(3)).toHaveText('2000.00');
  await expect(returnRow.getByRole('cell').nth(4)).toHaveText('3000.00');
  await expect(returnRow.getByRole('cell').nth(5)).toHaveText('0.00');
  await returnRow.getByRole('button', { name: '退款明细', exact: true }).click();
  await expect(refund.getByRole('cell', { name: '退款凭证', exact: true })).toBeVisible();
  const refundLink = refund.getByRole('link', { name: 'refund.png', exact: true });
  expect((await page.request.get(new URL((await refundLink.getAttribute('href'))!, page.url()).href)).status()).toBe(200);
  await refund.getByRole('button', { name: '关闭', exact: true }).click();
  const ledger = (await api.request(`/api/funds/ledger?accountId=${accountId}`)).body;
  // 票 03：两笔付款登记即入账（-2000），退款登记即入账（+2000），账本三笔分录、余额回到期初。
  expect(ledger.entries).toHaveLength(3);
  expect(ledger.closingMinor).toBe(1000000);
  // 供应商往来统计挂在总览组下，是二级项：先展开总览才点得到。
  const openSupplierAccounting = async () => {
    const overview = sidebar.getByRole('button', { name: '总览', exact: true });
    if (await overview.getAttribute('aria-expanded') !== 'true') await overview.click();
    await sidebar.getByRole('button', { name: '供应商往来统计', exact: true }).click();
  };
  await openSupplierAccounting();
  const accounting = page.getByRole('region', { name: '供应商往来统计', exact: true });
  const stat = (label: string) => accounting.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd');
  for (const [label, value] of Object.entries({ '采购应付': '5000.00', '已付款': '2000.00', '退货冲抵': '3000.00', '未付款': '0.00', '退货应退': '5000.00', '退款已到账': '2000.00', '已冲抵': '3000.00', '供应商待退款': '0.00' })) await expect(stat(label)).toHaveText(value);
  await accounting.getByLabel('搜索统计供应商').fill('不存在的供应商');
  await expect(stat('采购应付')).toHaveText('0.00');
  await accounting.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(stat('采购应付')).toHaveText('5000.00');
  await page.screenshot({ path: testInfo.outputPath('supplier-accounting-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(accounting.getByLabel('搜索统计供应商')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('supplier-accounting-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await accounting.getByRole('button', { name: `${supplier.name}的采购单，1笔`, exact: true }).click();
  await expect(row).toBeVisible();
  await expect(page.getByRole('region', { name: '上下游付款管理', exact: true })).toBeVisible();
  // 供应商往来统计挂在总览组下，是二级项：先展开总览才点得到。
  await openSupplierAccounting();
  await accounting.getByRole('button', { name: `${supplier.name}的退货单，1笔`, exact: true }).click();
  await expect(returnRow).toBeVisible();
  await expect(page.getByRole('region', { name: '供应商退款管理', exact: true })).toBeVisible();
});
test('期初盘点维修报废按业务筛选并组合搜索状态日期', async ({ page }) => {
  await page.route('**/api/inventory', async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.documents = ['opening', 'count', 'repair', 'scrap'].map(kind => ({
      id: `manage-filter-${kind}`, kind, status: 'confirmed', date: '2026-10-16',
      version: 1, lines: [], employee: '', note: '',
    }));
    await route.fulfill({ response, json: body });
  });
  await page.goto('http://127.0.0.1:5186');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '期初与盘点', exact: true }).click();
  const filter = page.getByLabel('期初与盘点业务筛选', { exact: true });
  await expect(page.locator('.inventory-table-wrap tbody tr')).toHaveCount(4);
  for (const kind of ['opening', 'count', 'repair', 'scrap']) {
    await filter.selectOption(kind);
    await expect(page.locator('.inventory-table-wrap tbody tr')).toHaveCount(1);
    await expect(page.getByRole('cell', { name: `manage-filter-${kind}`, exact: true })).toBeVisible();
  }
  await page.getByLabel('状态筛选', { exact: true }).selectOption('confirmed');
  await page.getByLabel('搜索进销存', { exact: true }).fill('manage-filter-scrap');
  await expect(page.getByRole('cell', { name: 'manage-filter-scrap', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('期初盘点开始日期', { exact: true }).fill('2026-10-17');
  await expect(page.getByText('暂无记录', { exact: true })).toBeVisible();
  await page.getByLabel('期初盘点开始日期', { exact: true }).fill('');
  await page.getByLabel('搜索进销存', { exact: true }).fill('');
  await filter.selectOption('');
  await expect(page.locator('.inventory-table-wrap tbody tr')).toHaveCount(4);
});

test('采购入库筛选和汇总仅统计当前供应商及付款状态', async ({ page }) => {
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '采购验证供应商' } })).body.result;
  const otherSupplier = (await api.command({ type: 'supplier.save', data: { name: '采购验证其他供应商' } })).body.result;
  const product = (await api.command({ type: 'product.save', data: { name: '采购验证设备', specification: 'PV-1', unit: '台', serialized: false } })).body.result;
  const create = async (supplierId: string, supplierPaymentStatus: 'onAccount' | 'paid') => {
    const draft = (await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId, date: '2026-11-14', lines: [{ productId: product.id, quantity: '2', unitPrice: '125', supplierPaymentStatus }] } })).body.result;
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.id, version: draft.version } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    return draft.id;
  };
  const unpaidId = await create(supplier.id, 'onAccount');
  const paidId = await create(otherSupplier.id, 'paid');
  await page.goto('http://127.0.0.1:5186');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '采购入库', exact: true }).click();
  // 票 33：采购入库列顺序改为 供应商、日期、单号、业务类型，其余列不变。
  const purchaseTable = page.locator('.inventory-purchase-table');
  await expect(purchaseTable.getByRole('columnheader')).toHaveText(['供应商', '日期', '单号', '业务类型', '商品数量', '状态', '采购金额', '付款状态', '发票状态', '版本', '操作员', '操作']);
  await page.getByLabel('采购供应商筛选').selectOption(supplier.id);
  await page.getByLabel('采购付款状态筛选').selectOption('未付款');
  const summary = page.getByRole('region', { name: '采购入库汇总' });
  await expect(summary).toContainText('1');
  await expect(summary).toContainText('250.00');
  await expect(page.getByRole('row').filter({ hasText: unpaidId })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: paidId })).toHaveCount(0);
  await page.getByRole('row').filter({ hasText: unpaidId }).getByRole('button', { name: '详情', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '单据详情' });
  await expect(dialog).toContainText('125.00');
  await expect(dialog).toContainText('250.00');
  await expect(dialog).toContainText('未付款');
  await expect(dialog).toContainText('PV-1');
});

test.beforeAll(async () => {
  api = await inventoryFixture(18790, { setupPayload(payload) { payload.employees = ['测试业务员']; } });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5186', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5186')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Isolated preview did not start');
});
test.afterAll(async () => { vite?.kill(); if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve)); await api?.close(); });

test('从价格默认字符拖到遮罩释放鼠标不关闭弹窗', async ({ page }) => {
  await page.goto('http://127.0.0.1:5186');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '商品管理', exact: true }).click();
  await page.getByRole('button', { name: '新增商品' }).click();
  const dialog = page.getByRole('dialog', { name: '新增商品' });
  for (const label of ['采购价', '销售价', '预警值']) {
    const input = dialog.getByLabel(label, { exact: true });
    const box = await input.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 20, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(4, box!.y + box!.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await expect(input).toHaveValue('0');
  }
  await page.mouse.click(4, 4);
  await expect(dialog).toHaveCount(0);
});

test('逐字输入采购价并等待刷新时保留新增商品弹窗', async ({ page }) => {
  test.setTimeout(45000);
  await page.goto('http://127.0.0.1:5186');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '商品管理', exact: true }).click();
  await page.getByRole('button', { name: '新增商品' }).click();
  const dialog = page.getByRole('dialog', { name: '新增商品' });
  const productCode = await dialog.getByLabel('商品编号').inputValue();
  await expect(dialog.getByLabel('商品编号')).toHaveAttribute('readonly', '');
  await dialog.getByLabel('分类', { exact: true }).selectOption({ label: '未分类' });
  await dialog.getByLabel('商品名称').fill('输入测试');
  const price = dialog.getByLabel('采购价', { exact: true });
  await price.fill('');
  await price.pressSequentially('123.45');
  await expect(dialog).toBeVisible();
  await expect(price).toHaveValue('123.45');
  await price.press('Enter');
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(16000);
  await expect(dialog).toBeVisible();
  await expect(price).toHaveValue('123.45');
  expect((await api.request('/api/inventory')).body.products.some(item => item.code === productCode)).toBe(false);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect((await api.request('/api/inventory')).body.products.find(item => item.code === productCode).purchasePrice).toBe(123.45);
});

test('隔离浏览器完成商品、期初、出库并检查移动布局', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5186');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '商品管理', exact: true }).click();
  await page.getByRole('button', { name: '新增商品' }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('商品编号')).toHaveAttribute('readonly', '');
  await dialog.getByLabel('商品名称').fill('测试交换机');
  await dialog.getByLabel('分类', { exact: true }).selectOption({ index: 1 });
  await dialog.getByLabel('采购价', { exact: true }).fill('200');
  await dialog.getByLabel('销售价', { exact: true }).fill('400');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.locator('.app-sidebar').getByRole('button', { name: '期初与盘点', exact: true }).click();
  await page.getByRole('button', { name: '期初库存', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: '商品', exact: true }).fill('测试交换机');
  await dialog.getByRole('option', { name: '测试交换机', exact: true }).click();
  await dialog.getByLabel('数量', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: '保存草稿' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '确认单据', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.app-sidebar').getByRole('button', { name: '商品出库', exact: true }).click();
  await page.getByRole('toolbar', { name: '商品出库筛选' }).getByRole('button', { name: '商品出库', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: '客户', exact: true }).fill('测试公司');
  await dialog.getByRole('option', { name: /测试公司/ }).click();
  await dialog.getByLabel('费用单据', { exact: true }).selectOption('fee');
  await dialog.getByRole('combobox', { name: '商品', exact: true }).fill('测试交换机');
  await dialog.getByRole('option', { name: '测试交换机', exact: true }).click();
  await dialog.getByLabel('数量', { exact: true }).fill('2');
  await dialog.getByRole('button', { name: '保存草稿' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '确认单据', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const state = (await api.request('/api/state')).body.payload;
  expect(state.costs[0].amount).toBe(400);
  expect(state.records[0].fee).toBe(1000);
  await page.locator('.app-sidebar').getByRole('button', { name: '库存管理', exact: true }).click();
  await page.getByRole('tab', { name: '商品库存', exact: true }).click();
  await expect(page.locator('.inventory-table-wrap')).toContainText('1600.00');
  await page.locator('.app-sidebar').getByRole('button', { name: '商品出库', exact: true }).click();
  await page.getByRole('toolbar', { name: '商品出库筛选' }).getByRole('button', { name: '商品出库', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: '客户', exact: true }).fill('测试公司');
  await dialog.getByRole('option', { name: /测试公司/ }).click();
  await dialog.getByLabel('出库模式').selectOption('sale');
  await dialog.getByLabel('业务经理', { exact: true }).selectOption('测试业务员');
  await dialog.getByRole('combobox', { name: '商品', exact: true }).fill('测试交换机');
  await dialog.getByRole('option', { name: '测试交换机', exact: true }).click();
  await dialog.getByLabel('数量', { exact: true }).fill('2');
  await dialog.getByRole('button', { name: '保存草稿' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '确认单据', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const sale = (await api.request('/api/inventory')).body.documents.find(item => item.mode === 'sale');
  const accounts = (await api.request('/api/funds/accounts')).body;
  const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'inventory-ui-refund-cash', version: accounts.version, data: { name: 'Inventory UI refund cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
  expect(account.status).toBe(200);
  const receiptVersion = (await api.request('/api/funds/accounts')).body.version;
  const receipt = await api.request('/api/customer-receipts', { operationId: 'ui-paid', payment: { id: 'ui-paid', docId: sale.feeDocId, clientId: 'client', amount: 800, paymentDate: '2026-11-23', method: '现金', note: '', attachments: [] }, funds: { version: receiptVersion, splits: [{ accountId: account.body.result.account.id, amountMinor: 80000 }] } });
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(200);
  await page.reload();
  await page.locator('.app-sidebar').getByRole('button', { name: '退货管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户退货', exact: true }).click();
  await page.getByRole('button', { name: '添加客户退货', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('原出库单').selectOption(sale.id);
  await dialog.getByLabel('数量', { exact: true }).fill('1');
  await dialog.getByRole('button', { name: '保存草稿' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '确认单据', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '退款管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户退款管理', exact: true }).click();
  await page.getByRole('button', { name: '登记客户退款', exact: true }).click();
  const refund = page.getByRole('dialog', { name: '客户退款明细' });
  await expect(refund).toContainText('待退款：400.00');
  await refund.getByLabel('退款金额', { exact: true }).fill('400');
  await refund.getByLabel('退款方式', { exact: true }).selectOption({ index: 1 });
  await refund.locator('input[type="file"]').setInputFiles({ name: 'ui-refund.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=', 'base64') });
  await refund.getByRole('button', { name: '保存退款', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '确认资金收付', exact: true })).toHaveCount(0);
  await refund.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(refund).toHaveCount(0);
  expect((await api.request('/api/state')).body.payload.payments.find(item => item.inventoryRefund).amount).toBe(-400);
  const inventoryMenu = page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true });
  if (await inventoryMenu.getAttribute('aria-expanded') !== 'true') await inventoryMenu.click();
  await page.locator('.app-sidebar').getByRole('button', { name: '库存管理', exact: true }).click();
  await page.getByRole('tab', { name: '商品库存', exact: true }).click();
  await page.screenshot({ path: '.scratch/inventory/preview-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  if (await page.locator('.app-shell.mobile-nav-open').count()) await page.locator('.topbar .mobile-menu').click();
  await expect.poll(() => page.locator('.app-sidebar').evaluate(element => element.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
  await expect(page.locator('.inventory-page')).toBeVisible();
  await page.screenshot({ path: '.scratch/inventory/preview-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});
