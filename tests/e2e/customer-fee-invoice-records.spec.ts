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

test('the customer fee row has a view button that opens its read-only invoice records even when nothing is left to invoice', async ({ page }) => {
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
  await expect(dialog.getByRole('columnheader')).toHaveText(['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', '状态', '附件', '备注']);
  await expect(dialog.getByRole('button', { name: /修改发票|删除发票/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: '关闭已开票记录', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('after registering the whole amount the view button stays and shows the invoice without any edit or delete action', async ({ page }) => {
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
  await expect(dialog.getByRole('columnheader')).toHaveCount(8);
  await expect(dialog.getByRole('button', { name: /修改发票|删除发票/ })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '登记发票', exact: true })).toHaveCount(0);
});
