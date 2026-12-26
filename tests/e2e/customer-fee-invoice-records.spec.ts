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
  // 票 46：已开票记录在「备注」后多了「操作」列；空态没有行内按钮。
  await expect(dialog.getByRole('columnheader')).toHaveText(['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', '状态', '附件', '备注', '操作']);
  await expect(dialog.getByRole('button', { name: /修改发票|删除发票/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('after registering the whole amount the view button stays and shows the invoice read only', async ({ page }) => {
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
  await expect(dialog.getByRole('columnheader', { name: '操作', exact: true })).toHaveCount(1);
  // 票 46：管理员有修改 / 删除权限，记录行出现「修改发票」「删除发票」两个操作按钮。
  await expect(dialog.getByRole('button', { name: '修改发票 VIEW-CARD', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '删除发票 VIEW-CARD', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '作废', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '登记发票', exact: true })).toHaveCount(0);
});

test('the view dialog offers 修改 which opens the prefilled correction dialog and saves the change', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.locator('.modal.customer-fee-invoice-records-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '已开票记录 · fee', exact: true })).toBeVisible();
  await expect(dialog.locator('.invoice-record-table tbody tr').filter({ hasText: 'VIEW-CARD' })).toContainText('查看记录验证');
  await expect(dialog.locator('.invoice-record-table tbody tr').filter({ hasText: 'VIEW-CARD' })).toContainText('1000.00');
  // 票 46：查看弹窗内记录行提供「修改」「删除」按钮，无输入控件。
  await expect(dialog.locator('input, select, textarea')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '修改发票 VIEW-CARD', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '修改发票 VIEW-CARD', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const correction = page.locator('.modal').filter({ hasText: '更正发票登记' });
  await expect(correction).toBeVisible();
  await expect(correction.getByLabel('登记类型')).toHaveValue('客户开票');
  await expect(correction.getByLabel('登记类型')).toHaveAttribute('readonly');
  await expect(correction.getByLabel('往来单位')).toHaveValue('测试公司');
  await expect(correction.getByLabel('往来单位')).toHaveAttribute('readonly');
  await expect(correction.getByLabel('发票号码')).toHaveValue('VIEW-CARD');
  await expect(correction.getByLabel('发票票种')).toHaveValue('vat3General');
  await expect(correction.getByLabel('发票总金额')).toHaveValue('1000.00');
  await expect(correction.getByLabel('备注（必填）')).toHaveValue('查看记录验证');
  await correction.getByLabel('备注（必填）').fill('查看记录验证（已更正）');
  await correction.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  // 修改后发票号码、金额与分配保持不变，备注更新且版本递增。
  const body = (await api.request('/api/inventory')).body;
  const viewed = body.invoiceModel.invoices.find((item: { number?: string }) => item.number === 'VIEW-CARD');
  expect(viewed.amountMinor).toBe(100000);
  expect(viewed.note).toBe('查看记录验证（已更正）');
  expect(viewed.version).toBe(2);
  expect(body.invoiceModel.allocations.filter((item: { invoiceId: string }) => item.invoiceId === viewed.id)).toEqual([
    expect.objectContaining({ sourceType: 'fee', sourceId: 'fee', documentId: 'fee', amountMinor: 100000 }),
  ]);
  await openLedger(page);
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const reopened = page.locator('.modal.customer-fee-invoice-records-modal');
  await expect(reopened.locator('.invoice-record-table tbody tr').filter({ hasText: 'VIEW-CARD' })).toContainText('查看记录验证（已更正）');
  await reopened.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(reopened).toHaveCount(0);
});

test('delete from the view dialog asks for confirmation and leaves the empty state', async ({ page }) => {
  test.setTimeout(90000);
  await openLedger(page);
  const row = page.locator('tr[data-fee-source="fee"]');
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.locator('.modal.customer-fee-invoice-records-modal');
  await expect(dialog.locator('.invoice-record-head span')).toHaveText('已开票 ¥1,000.00 · 应开 ¥1,000.00 · 待开 ¥0.00');
  // 票 46：删除先出确认弹窗；「取消」不清数据。
  await dialog.getByRole('button', { name: '删除发票 VIEW-CARD', exact: true }).click();
  const confirm = page.locator('.modal.confirm-modal');
  await expect(confirm.getByRole('heading', { name: '删除发票', exact: true })).toBeVisible();
  await expect(confirm).toContainText('确认删除这张发票？');
  await expect(confirm).toContainText('发票 VIEW-CARD 将作废并删除，全部分配记录一并移除，删除后不可恢复。');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog.locator('.invoice-record-table tbody tr').filter({ hasText: 'VIEW-CARD' })).toHaveCount(1);
  // 确认删除：发票一步作废并删除，查看弹窗留在原地展示空态与恢复后的汇总。
  await dialog.getByRole('button', { name: '删除发票 VIEW-CARD', exact: true }).click();
  await page.locator('.modal.confirm-modal').getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.locator('.modal.confirm-modal')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('暂无已开票记录')).toBeVisible();
  await expect(dialog.locator('.invoice-record-head span')).toHaveText('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');
  expect((await api.request('/api/inventory')).body.invoiceModel.invoices.filter((item: { number?: string }) => item.number === 'VIEW-CARD')).toHaveLength(0);
  const audit = (await api.readPersistedPayload()).inventory.invoiceRegistry.audit.find((event: { type: string; snapshot?: { invoice?: { number?: string } } }) => event.type === 'invoice.deleteAllocated' && event.snapshot?.invoice?.number === 'VIEW-CARD');
  expect(audit).toBeTruthy();
  expect(audit.snapshot.invoice).toMatchObject({ status: 'voided', number: 'VIEW-CARD' });
  await dialog.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row.getByRole('button', { name: '登记开票', exact: true })).toBeVisible();
  await row.getByRole('button', { name: '查看', exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('暂无已开票记录')).toBeVisible();
  await dialog.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
