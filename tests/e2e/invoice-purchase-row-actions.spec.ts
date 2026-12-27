import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19463);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5398', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5398')).ok) return; } catch { /* startup */ }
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
  await page.goto('http://127.0.0.1:5398');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const group = page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true });
  if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
};

test('purchase receipt rows all offer register and view, and view opens read-only received records', async ({ page }) => {
  test.setTimeout(120000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Row action product', unit: '台' });
  const secondProduct = await command('product.save', { name: 'Row action product two', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Row action supplier' });
  const draft = await command('document.save', { kind: 'purchase', date: '2026-11-23', supplierId: supplier.id, lines: [
    { productId: product.id, quantity: '2', unitPrice: '100', invoiceStatus: 'vat13Special', supplierPaymentStatus: 'onAccount' },
    { productId: secondProduct.id, quantity: '3', unitPrice: '100', invoiceStatus: 'vat13Special', supplierPaymentStatus: 'onAccount' },
  ] });
  await command('document.confirm', { id: draft.id, version: draft.version });

  await openLedger(page);
  const table = page.locator('.invoice-document-table');
  // 同一采购单的两行共用单据号，按商品名区分第一行（数量 2 × 100 = 200）与第二行（3 × 100 = 300）。
  const rows = table.getByRole('row').filter({ has: page.locator(`td[title="${draft.id}"]`) });
  const row = rows.filter({ hasNotText: 'Row action product two' });
  const secondRow = rows.filter({ hasText: 'Row action product two' });
  await expect(row).toBeVisible();
  await expect(secondRow).toBeVisible();
  // 票 27：所有行都显示「登记」与「查看」，未收票时「查看」也能打开空的已收票记录。
  await expect(row.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '登记', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '登记收票', exact: true })).toHaveCount(0);

  // 点「查看」：弹窗展示该行已收票记录与汇总；空态没有任何行内操作按钮。
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const records = page.locator('.modal.purchase-invoice-records-modal');
  await expect(records.locator('h3')).toHaveText(`已收票记录 · ${draft.id}`);
  const card = records.locator('.invoice-record-card');
  await expect(card.locator('.invoice-record-head span')).toHaveText('已收票 ¥0.00 · 应收 ¥200.00 · 待收 ¥200.00');
  await expect(card).toContainText('暂无已收票记录');
  await expect(card.getByRole('button', { name: /修改发票|删除发票|登记发票/ })).toHaveCount(0);
  await records.getByRole('button', { name: '关闭已收票记录', exact: true }).click();
  await expect(records).toHaveCount(0);

  // 点「登记」：打开多业务登记发票弹窗并预选该行（第一次出现的是采购单第一行）。
  await row.getByRole('button', { name: '登记', exact: true }).click();
  const dialog = page.locator('.invoice-allocation-form');
  await expect(dialog).toBeVisible();
  const firstLine = draft.lines[0];
  const secondLine = draft.lines[1];
  await expect(dialog.getByRole('checkbox', { name: `选择 ${draft.id} ${firstLine.id}`, exact: true })).toBeChecked();
  await expect(dialog.getByLabel(`分配金额 ${firstLine.id}`, { exact: true })).toHaveValue('200.00');
  await dialog.getByLabel('发票号码').fill('ROW-ACTION-1');
  await dialog.getByLabel('发票总金额').fill('500');
  await dialog.getByLabel('备注（必填）').fill('收票行操作验证');
  // 第一行 2 × 100 = 200 已预选；第二行 3 × 100 = 300，勾上后合计 500。
  await dialog.getByRole('checkbox', { name: `选择 ${draft.id} ${secondLine.id}`, exact: true }).check();
  await dialog.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  // 收满后「登记」与「查看」仍然都在（所有行都显示）。
  await expect(row.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '登记', exact: true })).toBeVisible();
  await expect(secondRow.getByRole('button', { name: '登记', exact: true })).toBeVisible();

  await row.getByRole('button', { name: '查看', exact: true }).click();
  const filled = page.locator('.modal.purchase-invoice-records-modal');
  await expect(filled.locator('.invoice-record-card .invoice-record-head span')).toHaveText('已收票 ¥200.00 · 应收 ¥200.00 · 待收 ¥0.00');
  await expect(filled.locator('.invoice-record-card tbody tr').filter({ hasText: 'ROW-ACTION-1' })).toHaveCount(1);
  await expect(filled.locator('.invoice-record-card tbody tr').filter({ hasText: 'ROW-ACTION-1' })).toContainText('收票行操作验证');
  await filled.getByRole('button', { name: '关闭已收票记录', exact: true }).click();

  // 收满后仍能点开登记弹窗（按钮一直在），弹窗里该行不可再选。
  await row.getByRole('button', { name: '登记', exact: true }).click();
  const reopened = page.locator('.invoice-allocation-form');
  await expect(reopened).toBeVisible();
  await expect(reopened.getByRole('checkbox', { name: `选择 ${draft.id} ${firstLine.id}`, exact: true })).toBeDisabled();
  // 关闭按钮在弹窗标题栏（form 之外），从整个 modal 找。
  await page.locator('.modal').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
});
