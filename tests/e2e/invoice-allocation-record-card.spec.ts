import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19460, {
    setupPayload(payload: { records: Array<{ invoiceRequirement?: string; invoiceSourceVersion?: number }> }) {
      payload.records[0].invoiceRequirement = 'required';
      payload.records[0].invoiceSourceVersion = 1;
    },
  });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5395', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5395')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

const openLedger = async (page: import('@playwright/test').Page) => {
  await page.goto('http://127.0.0.1:5395');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const group = page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true });
  if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
};

test('registered customer invoice appears in the allocation dialog record card', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '登记开票', exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByLabel('发票号码').fill('MANUAL-CARD');
  await modal.getByLabel('发票票种').selectOption('vat3General');
  await modal.getByLabel('发票总金额').fill('500');
  await modal.getByLabel('分配金额 fee').fill('500');
  await modal.getByLabel('备注（必填）').fill('卡片验证');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  const [invoice] = (await api.request('/api/inventory')).body.invoiceModel.invoices;
  expect(invoice.number).toBe('MANUAL-CARD');

  await row.getByRole('button', { name: '登记开票', exact: true }).click();
  const card = page.locator('.modal').locator('.invoice-record-card');
  await expect(card).toBeVisible();
  await expect(card.locator('.invoice-record-head strong')).toHaveText('已开票记录');
  await expect(card.locator('.invoice-record-head span')).toHaveText('已开票 ¥500.00 · 应开 ¥1,000.00 · 待开 ¥500.00');
  await expect(card.locator('tbody tr').filter({ hasText: 'MANUAL-CARD' })).toHaveCount(1);
  await expect(card.getByRole('button', { name: '修改发票 MANUAL-CARD', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: '删除发票 MANUAL-CARD', exact: true })).toBeVisible();

  await card.getByRole('button', { name: '修改发票 MANUAL-CARD', exact: true }).click();
  const editModal = page.locator('.modal');
  await expect(editModal.locator('h3')).toHaveText('更正发票登记');
  // 票 38：更正弹窗与登记弹窗同布局（六字段三列、记录卡片置顶），金额可改、业务来源表保留，更正原因不出现。
  await expect(editModal.getByLabel('更正原因')).toHaveCount(0);
  await expect(editModal.getByPlaceholder('搜索单据、商品、型号或费用记录')).toBeVisible();
  await expect(editModal.getByLabel('发票总金额')).not.toHaveAttribute('readonly', '');
  const gridColumns = await editModal.locator('.invoice-form-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  expect(gridColumns).toBe(3);
  const fieldTops = await editModal.locator('.invoice-form-grid > label').evaluateAll(elements => elements.map(element => Math.round(element.getBoundingClientRect().top)));
  expect(new Set(fieldTops).size).toBe(2);
  // 已开票记录卡片置于弹窗最上面（表单字段之前）。
  const cardBeforeFields = await editModal.evaluate(element => {
    const record = element.querySelector('.invoice-record-card');
    const grid = element.querySelector('.invoice-form-grid');
    return Boolean(record && grid && (record.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(cardBeforeFields).toBe(true);
  await editModal.getByLabel('备注（必填）').fill('卡片验证改');
  await editModal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await row.getByRole('button', { name: '登记开票', exact: true }).click();
  await expect(page.locator('.modal').locator('.invoice-record-card tbody tr').filter({ hasText: 'MANUAL-CARD' })).toContainText('卡片验证改');
  // 更正沿用原业务分配：金额与来源不变。
  const edited = (await api.request('/api/inventory')).body;
  const editedInvoice = edited.invoiceModel.invoices.find((item: { number?: string }) => item.number === 'MANUAL-CARD');
  expect(editedInvoice.amountMinor).toBe(50000);
  expect(edited.invoiceModel.allocations.filter((item: { invoiceId: string }) => item.invoiceId === editedInvoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'fee', sourceId: 'fee', documentId: 'fee', amountMinor: 50000 }),
  ]);
});

test('voiding and deleting an invoice from the record card leaves the empty state', async ({ page }) => {
  test.setTimeout(90000);
  let state = (await api.request('/api/inventory')).body;
  for (const invoice of state.invoiceModel.invoices.filter((item: { direction: string }) => item.direction === 'customer')) {
    const voided = await api.command({ type: 'invoice.voidAllocated', data: { invoiceId: invoice.id, invoiceVersion: invoice.version, registryVersion: state.invoiceRegistryVersion, reason: '用例清理' } });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    state = (await api.request('/api/inventory')).body;
    const entry = state.invoiceEntries.find((item: { registryInvoiceId: string; voidedAt?: string }) => item.registryInvoiceId === invoice.id && item.voidedAt);
    const deleted = await api.command({ type: 'invoice.deleteVoided', data: { entryId: entry.id, registryInvoiceId: invoice.id, registryVersion: state.invoiceRegistryVersion } });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    state = (await api.request('/api/inventory')).body;
  }
  const allocation = await api.command({
    type: 'invoice.allocate',
    data: {
      date: '2026-12-01', number: 'MANUAL-CARD2', invoiceType: 'vat3General', amountMinor: 50000,
      direction: 'customer', note: '卡片作废验证',
      allocations: [{ sourceType: 'fee', sourceId: 'fee', documentId: 'fee', amountMinor: 50000, version: 1 }],
      attachments: [], registryVersion: state.invoiceRegistryVersion,
    },
  });
  expect(allocation.status, JSON.stringify(allocation.body)).toBe(200);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await row.getByRole('button', { name: '登记开票', exact: true }).click();
  const card = page.locator('.modal').locator('.invoice-record-card');
  await card.getByRole('button', { name: '删除发票 MANUAL-CARD2', exact: true }).click();
  // 票 27：点删除只弹一次简单确认，确认后一步完成作废并删除，保留作废审计记录。
  const deleteModal = page.locator('.modal-backdrop').last();
  await expect(deleteModal.locator('h3')).toHaveText('删除发票');
  await expect(deleteModal).toContainText('确认删除这张发票？');
  await expect(deleteModal.getByLabel('作废原因')).toHaveCount(0);
  await deleteModal.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(card.locator('tbody tr')).toHaveCount(1);
  await expect(card.getByText('暂无已开票记录')).toBeVisible();
  await expect(card.locator('.invoice-record-head span')).toHaveText('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');

  const body = (await api.request('/api/inventory')).body;
  expect(body.invoiceModel.invoices.filter((item: { number?: string }) => item.number === 'MANUAL-CARD2')).toHaveLength(0);
  const persisted = await api.readPersistedPayload();
  const audit = persisted.inventory.invoiceRegistry.audit.find((event: { type: string }) => event.type === 'invoice.deleteAllocated');
  expect(audit).toBeTruthy();
  expect(audit.reason).toBe('删除发票');
  expect(audit.snapshot.invoice).toMatchObject({ status: 'voided', voidedBy: audit.actorId });
});
