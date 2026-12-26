import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19461, {
    setupPayload(payload: { records: Array<{ invoiceRequirement?: string; invoiceSourceVersion?: number }> }) {
      payload.records[0].invoiceRequirement = 'required';
      payload.records[0].invoiceSourceVersion = 1;
    },
  });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5396', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5396')).ok) return; } catch { /* startup */ }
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
  await page.goto('http://127.0.0.1:5396');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const group = page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true });
  if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
};

test('the customer fee row has a view button that opens its invoice records dialog even when nothing is left to invoice', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '登记开票', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '查看', exact: true })).toHaveCount(1);

  await row.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.locator('.modal.customer-fee-invoice-records-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h3')).toHaveText('已开票记录 · fee');
  await expect(dialog.locator('.invoice-record-head span')).toHaveText('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');
  await expect(dialog.locator('.invoice-record-table tbody')).toContainText('暂无已开票记录');
  await expect(dialog.getByRole('columnheader')).toHaveText(['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', '状态', '附件', '备注', '操作']);
  await expect(dialog.getByRole('button', { name: /修改发票|删除发票/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('after registering the whole amount the view button stays and shows the invoice with edit and delete actions', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await row.getByRole('button', { name: '登记开票', exact: true }).click();
  const modal = page.locator('.modal');
  await modal.getByLabel('发票号码').fill('VIEW-CARD');
  await modal.getByLabel('发票票种').selectOption('vat3General');
  await modal.getByLabel('发票总金额').fill('1000');
  await modal.getByLabel('分配金额 fee').fill('1000');
  await modal.getByLabel('备注（必填）').fill('查看记录验证');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  // 待开为 0，登记开票按钮隐藏，但查看按钮必须还在（这正是用户反馈的场景）。
  await expect(row.getByRole('button', { name: '登记开票', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.locator('.modal.customer-fee-invoice-records-modal');
  await expect(dialog.locator('.invoice-record-head span')).toHaveText('已开票 ¥1,000.00 · 应开 ¥1,000.00 · 待开 ¥0.00');
  await expect(dialog.locator('.invoice-record-table tbody tr').filter({ hasText: 'VIEW-CARD' })).toHaveCount(1);
  await expect(dialog.locator('.invoice-record-table tbody tr').filter({ hasText: '查看记录验证' })).toHaveCount(1);
  await expect(dialog.getByRole('columnheader')).toHaveCount(9);
  await expect(dialog.getByRole('button', { name: '修改发票 VIEW-CARD', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '删除发票 VIEW-CARD', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '登记发票', exact: true })).toHaveCount(0);
});

test('the view dialog opens the correction dialog from its edit button and the note change shows back in the view', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.locator('.modal.customer-fee-invoice-records-modal');
  await dialog.getByRole('button', { name: '修改发票 VIEW-CARD', exact: true }).click();
  const editModal = page.locator('.modal');
  await expect(editModal.locator('h3')).toHaveText('更正发票登记');
  await expect(editModal.getByLabel('更正原因')).toHaveCount(0);
  await expect(editModal.getByPlaceholder('搜索单据、商品、型号或费用记录')).toBeVisible();
  await expect(editModal.getByLabel('发票总金额')).not.toHaveAttribute('readonly', '');
  const gridColumns = await editModal.locator('.invoice-form-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  expect(gridColumns).toBe(3);
  await editModal.getByLabel('备注（必填）').fill('查看弹窗修改');
  await editModal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);

  await row.getByRole('button', { name: '查看', exact: true }).click();
  await expect(dialog.locator('.invoice-record-table tbody tr').filter({ hasText: 'VIEW-CARD' })).toContainText('查看弹窗修改');
  await expect(dialog.getByRole('button', { name: '修改发票 VIEW-CARD', exact: true })).toBeVisible();
  const body = (await api.request('/api/inventory')).body;
  const edited = body.invoiceModel.invoices.find((item: { number?: string }) => item.number === 'VIEW-CARD');
  expect(edited.amountMinor).toBe(100000);
  expect(body.invoiceModel.allocations.filter((item: { invoiceId: string }) => item.invoiceId === edited.id)).toEqual([
    expect.objectContaining({ sourceType: 'fee', sourceId: 'fee', documentId: 'fee', amountMinor: 100000 }),
  ]);
});

test('the delete button in the view dialog asks once, removes the invoice and refreshes the totals', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.locator('.modal.customer-fee-invoice-records-modal');
  await expect(dialog.locator('.invoice-record-head span')).toHaveText('已开票 ¥1,000.00 · 应开 ¥1,000.00 · 待开 ¥0.00');
  await dialog.getByRole('button', { name: '删除发票 VIEW-CARD', exact: true }).click();
  const deleteModal = page.locator('.modal.confirm-modal');
  await expect(deleteModal.locator('h3')).toHaveText('删除发票');
  await expect(deleteModal).toContainText('确认删除这张发票？');
  await expect(deleteModal.getByLabel('作废原因')).toHaveCount(0);
  await deleteModal.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(deleteModal).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('暂无已开票记录')).toBeVisible();
  await expect(dialog.locator('.invoice-record-head span')).toHaveText('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');
  const body = (await api.request('/api/inventory')).body;
  expect(body.invoiceModel.invoices.filter((item: { number?: string }) => item.number === 'VIEW-CARD')).toHaveLength(0);
  const audit = (await api.readPersistedPayload()).inventory.invoiceRegistry.audit.find((event: { type: string }) => event.type === 'invoice.deleteAllocated');
  expect(audit).toBeTruthy();
  expect(audit.snapshot.invoice).toMatchObject({ status: 'voided', number: 'VIEW-CARD' });
  await dialog.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole('button', { name: '登记开票', exact: true })).toBeVisible();
});
