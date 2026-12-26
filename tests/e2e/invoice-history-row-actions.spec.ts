import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { reloadAndWaitForApp } from './support/app-ready';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120000);
  api = await inventoryFixture(19467);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5402', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    let ready = false;
    try { ready = (await fetch('http://127.0.0.1:5402')).ok; } catch { /* startup */ }
    if (ready) {
      const warmup = await browser.newPage();
      try {
        await warmup.goto('http://127.0.0.1:5402');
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

async function openSidebarGroup(page: import('@playwright/test').Page, name: string) {
  const button = page.locator('.app-sidebar').getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

test('invoice history row edits a legacy invoice and deletes a voided entry from the confirm modal', async ({ page }) => {
  // 本用例两次 reload；232 全量长跑时 Chromium 会跨 test 累积资源耗尽，
  // helper 会卸载重载重试，需要比默认 30s 更宽的预算（单跑 15.6s）。
  test.setTimeout(90_000);
  const supplier = (await api.command({ type: 'supplier.save', data: { name: 'Delete invoice supplier' } })).body.result;
  const saved = await api.command({ type: 'invoice.add', data: { standalone: true, kind: 'purchase', supplierId: supplier.id, partyName: supplier.name, productName: 'Delete test', invoiceType: 'vat13Special', quantity: 1, amount: 10, date: '2026-11-23', number: 'DELETE-VOID-TEST', note: 'Fixture' } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  await page.goto('http://127.0.0.1:5402');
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
  // 票 47：操作列由只读「查看」改为「修改」「删除」两个图标按钮。
  const edit = row.getByRole('button', { name: '修改', exact: true });
  await expect(edit).toHaveText('');
  await expect(edit.locator('svg')).toHaveCount(1);
  await expect(edit).toHaveAttribute('title', '修改');
  await expect(row.getByRole('button', { name: '查看', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: '删除', exact: true })).toBeVisible();
  // 独立登记记录点「修改」打开「更正发票登记」：回填原值、更正原因必填，保存后落库。
  await edit.click();
  const correction = page.locator('.modal').filter({ hasText: '更正发票登记' });
  await expect(correction).toBeVisible();
  await expect(correction.getByLabel('发票号码')).toHaveValue('DELETE-VOID-TEST');
  await expect(correction.getByLabel('发票金额')).toHaveValue('10.00');
  await expect(correction.getByLabel('备注')).toHaveValue('Fixture');
  await expect(correction.getByLabel('更正原因')).toHaveAttribute('required', '');
  await correction.getByLabel('备注').fill('Fixture corrected');
  await correction.getByLabel('更正原因').fill('Fixture correction');
  await correction.getByRole('button', { name: '保存更正', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(row).toContainText('Fixture corrected');
  expect((await api.request('/api/inventory')).body.invoiceEntries.find(item => item.id === saved.body.result.id).note).toBe('Fixture corrected');
  expect((await api.command({ type: 'invoice.void', data: { entryId: saved.body.result.id, reason: 'Fixture deletion' } })).status).toBe(200);
  await reloadAndWaitForApp(page);
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('已作废');
  // 已作废记录不可再修改，只剩「删除」。
  await expect(row.getByRole('button', { name: '修改', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: '删除', exact: true }).click();
  const confirm = page.locator('.modal.confirm-modal');
  await expect(confirm.getByRole('heading', { name: '删除发票', exact: true })).toBeVisible();
  await expect(confirm).toContainText('确认删除这张发票？');
  await expect(confirm).toContainText('已作废的发票 DELETE-VOID-TEST 将被永久删除，删除后不可恢复。');
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.modal.confirm-modal').getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'DELETE-VOID-TEST' })).toHaveCount(0);
  expect((await api.request('/api/inventory')).body.invoiceEntries.some(item => item.id === saved.body.result.id)).toBe(false);
});
