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
  // 首次调用要登录；同一测试内再次调用时页面已是登录态，直接进台账。
  const login = page.getByLabel(/用户名|账号/);
  await page.locator('input[autocomplete="current-password"], .app-sidebar').first().waitFor();
  if (await login.count()) {
    await login.fill('admin');
    await page.locator('input[autocomplete="current-password"]').fill(api.password);
    await page.getByRole('button', { name: '进入工作台' }).click();
  }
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
  // 票 46：记录卡片在「备注」后多出「操作」列，管理员可修改 / 删除。
  await expect(card.getByRole('columnheader')).toHaveText(['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', '状态', '附件', '备注', '操作']);
  await expect(card.getByRole('button', { name: '修改发票 MANUAL-CARD', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: '删除发票 MANUAL-CARD', exact: true })).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(2);
  // 记录卡片仍置于弹窗最上面（表单字段之前），与登记表单同布局。
  const cardBeforeFields = await page.locator('.modal').evaluate(element => {
    const record = element.querySelector('.invoice-record-card');
    const grid = element.querySelector('.invoice-form-grid');
    return Boolean(record && grid && (record.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(cardBeforeFields).toBe(true);
  const gridColumns = await page.locator('.modal .invoice-form-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  expect(gridColumns).toBe(3);
  // 票 46：从登记弹窗的记录卡片点「修改」进入更正态，原值回填；改备注并保存后原号码 / 金额 / 分配不变。
  await card.getByRole('button', { name: '修改发票 MANUAL-CARD', exact: true }).click();
  const correction = page.locator('.modal').filter({ hasText: '更正发票登记' });
  await expect(correction).toBeVisible();
  await expect(correction.getByLabel('发票号码')).toHaveValue('MANUAL-CARD');
  await expect(correction.getByLabel('发票票种')).toHaveValue('vat3General');
  await expect(correction.getByLabel('发票总金额')).toHaveValue('500.00');
  await expect(correction.getByLabel('备注（必填）')).toHaveValue('卡片验证');
  await expect(correction.getByLabel('分配金额 fee')).toHaveValue('500.00');
  await correction.getByLabel('备注（必填）').fill('卡片验证已更正');
  await correction.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  const saved = (await api.request('/api/inventory')).body;
  const savedInvoice = saved.invoiceModel.invoices.find((item: { number?: string }) => item.number === 'MANUAL-CARD');
  expect(savedInvoice.amountMinor).toBe(50000);
  expect(savedInvoice.note).toBe('卡片验证已更正');
  expect(savedInvoice.version).toBe(invoice.version + 1);
  expect(saved.invoiceModel.allocations.filter((item: { invoiceId: string }) => item.invoiceId === savedInvoice.id)).toEqual([
    expect.objectContaining({ sourceType: 'fee', sourceId: 'fee', documentId: 'fee', amountMinor: 50000 }),
  ]);
  // 重新打开登记弹窗：记录卡片读到更新后的备注。
  await row.getByRole('button', { name: '登记开票', exact: true }).click();
  const updatedCard = page.locator('.modal').locator('.invoice-record-card');
  await expect(updatedCard.locator('tbody tr').filter({ hasText: 'MANUAL-CARD' })).toContainText('卡片验证已更正');
  await page.locator('.modal').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
});

test('deleting an invoice from the registration dialog card leaves the empty state and records the audit', async ({ page }) => {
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
  // 票 46：记录卡片在「备注」后多出「操作」列，管理员可修改 / 删除。
  await expect(card.locator('tbody tr').filter({ hasText: 'MANUAL-CARD2' })).toHaveCount(1);
  await expect(card.getByRole('columnheader')).toHaveCount(9);
  await expect(card.getByRole('columnheader', { name: '操作', exact: true })).toHaveCount(1);
  await expect(card.getByRole('button', { name: '修改发票 MANUAL-CARD2', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: '删除发票 MANUAL-CARD2', exact: true })).toBeVisible();
  // 票 46：删除发票先确认；取消不动数据，确认后一步作废并删除，登记弹窗留在原地展示空态。
  await card.getByRole('button', { name: '删除发票 MANUAL-CARD2', exact: true }).click();
  const confirm = page.locator('.modal.confirm-modal');
  await expect(confirm.getByRole('heading', { name: '删除发票', exact: true })).toBeVisible();
  await expect(confirm).toContainText('确认删除这张发票？');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(card.locator('tbody tr').filter({ hasText: 'MANUAL-CARD2' })).toHaveCount(1);
  await card.getByRole('button', { name: '删除发票 MANUAL-CARD2', exact: true }).click();
  await page.locator('.modal.confirm-modal').getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.locator('.modal.confirm-modal')).toHaveCount(0);
  const emptyCard = page.locator('.modal').locator('.invoice-record-card');
  await expect(emptyCard.locator('tbody tr')).toHaveCount(1);
  await expect(emptyCard.getByText('暂无已开票记录')).toBeVisible();
  await expect(emptyCard.locator('.invoice-record-head span')).toHaveText('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');
  await page.locator('.modal').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  const body = (await api.request('/api/inventory')).body;
  expect(body.invoiceModel.invoices.filter((item: { number?: string }) => item.number === 'MANUAL-CARD2')).toHaveLength(0);
  const persisted = await api.readPersistedPayload();
  const audit = persisted.inventory.invoiceRegistry.audit.find((event: { type: string; snapshot?: { invoice?: { number?: string } } }) => event.type === 'invoice.deleteAllocated' && event.snapshot?.invoice?.number === 'MANUAL-CARD2');
  expect(audit).toBeTruthy();
  expect(audit.snapshot.invoice).toMatchObject({ status: 'voided', voidedBy: audit.actorId });
});
