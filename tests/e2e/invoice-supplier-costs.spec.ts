import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18932, { setupPayload(payload) { payload.records[0].docId = '202611190002'; } });
  const supplier = await api.command({ type: 'supplier.save', data: { name: '成本收票上下游' } });
  expect(supplier.status).toBe(200);
  const snapshot = (await api.request('/api/state')).body;
  const cost = { id: 'first-cost', docId: '202611190002', clientId: 'client', amount: 1000, costType: '工程设备成本', supplier: '成本收票上下游', invoiceSupplierId: supplier.body.result.id, recordDate: '2026-11-19', invoiceRequirement: { status: 'required', invoiceType: 'vat1General' } };
  const save = await api.request('/api/state/costs', { items: [cost,
    { ...cost, id: 'no-invoice', invoiceRequirement: { status: 'notRequired' } },
    { ...cost, id: 'unknown', invoiceRequirement: { status: 'unknown' } },
  ] }, 'PUT', { 'if-match': String(snapshot.version) });
  expect(save.status, JSON.stringify(save.body)).toBe(200);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5232', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5232')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('purchase receipts include required manual costs without counting unregistered costs as received', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5232');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  await expect(page.getByLabel('开票公司筛选', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  const row = page.locator('tr[data-cost-source="first-cost"]');
  await expect(page.locator('tr[data-cost-source]')).toHaveCount(1);
  await expect(row).toContainText('202611190002');
  await expect(row).toContainText('1%普票');
  await expect(row).toContainText('应收 1000.00');
  const received = page.locator('.invoice-statistics > div').filter({ has: page.getByText('采购收票金额', { exact: true }) }).locator('strong');
  await expect(received).toHaveText('0.00');
  await page.getByLabel('发票分类', { exact: true }).selectOption('vat3Special');
  await expect(row).toHaveCount(0);
  await page.getByLabel('发票分类', { exact: true }).selectOption('vat1General');
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '登记', exact: true }).click();
  const modal = page.locator('.modal');
  await expect(modal.getByLabel('登记类型', { exact: true })).toHaveValue('purchase');
  await expect(modal.getByLabel('发票总金额')).toHaveValue('1000.00');
  await modal.getByLabel('发票号码', { exact: true }).fill('COST-202611190002');
  await expect(modal.locator('label').filter({ hasText: /^发票票种/ }).locator('select')).toHaveValue('vat1General');
  await modal.getByPlaceholder('请输入发票信息或开具公司名称').fill('第一笔成本上下游收票');
  await modal.getByRole('button', { name: '保存登记', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(row).toContainText('待收 0.00');
  // 票 27：所有行都显示「登记」「查看」——收满后按钮仍在，且「查看」能打开已收票记录。
  await expect(row.getByRole('button', { name: '登记', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await expect(received).toHaveText('1000.00');
  await row.getByRole('button', { name: '查看', exact: true }).click();
  const records = page.locator('.modal.purchase-invoice-records-modal');
  await expect(records.locator('h3')).toHaveText('已收票记录 · 202611190002');
  const recordCard = records.locator('.invoice-record-card');
  await expect(recordCard.locator('.invoice-record-head span')).toHaveText('已收票 ¥1,000.00 · 应收 ¥1,000.00 · 待收 ¥0.00');
  await expect(recordCard.locator('tbody tr').filter({ hasText: 'COST-202611190002' })).toHaveCount(1);
  await expect(recordCard.locator('tbody tr').filter({ hasText: 'COST-202611190002' })).toContainText('第一笔成本上下游收票');
  // 票 46：已收票记录弹窗在「备注」后有「操作」列，管理员可修改 / 删除。
  await expect(recordCard.getByRole('columnheader')).toHaveCount(10);
  await expect(recordCard.getByRole('columnheader', { name: '操作', exact: true })).toHaveCount(1);
  await expect(recordCard.getByRole('button', { name: '修改发票 COST-202611190002', exact: true })).toBeVisible();
  await expect(recordCard.getByRole('button', { name: '删除发票 COST-202611190002', exact: true })).toBeVisible();
  await records.getByRole('button', { name: '关闭已收票记录', exact: true }).click();
  await expect(records).toHaveCount(0);
  const search = page.getByLabel('搜索发票台账管理', { exact: true });
  await search.fill('第一笔成本上下游收票');
  await expect(row).toBeVisible();
  await search.fill('不存在的发票备注');
  await expect(row).toHaveCount(0);
  await search.fill('');
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await search.fill('第一笔成本上下游收票');
  await expect(page.locator('.invoice-ledger tbody')).toContainText('COST-202611190002');
  await search.fill('不存在的发票备注');
  await expect(page.locator('.invoice-ledger tbody')).not.toContainText('COST-202611190002');
  await search.fill('');
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('purchase-cost-receipt.png'), fullPage: true });
  await row.getByRole('button', { name: /查看成本明细/ }).click();
  await page.getByRole('button', { name: '查看成本发票 first-cost', exact: true }).click();
  const details = page.locator('.modal').filter({ hasText: '上下游收票明细' });
  const table = details.getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveText(['发票号码', '开票日期', '发票税率', '本记录分配金额', '备注']);
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator('tbody td')).toHaveCount(5);
  await expect(table.locator('tbody tr')).toContainText('COST-202611190002');
  await expect(table.locator('tbody td').nth(2)).toHaveText('1%');
  await expect(table.locator('tbody td').nth(3)).toHaveText('¥1000.00');
  await expect(table.locator('tbody td').nth(4)).toHaveText('第一笔成本上下游收票');
  await page.screenshot({ path: testInfo.outputPath('invoice-details-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table).toBeVisible();
  expect(await details.evaluate(element => element.getBoundingClientRect().width)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('invoice-details-mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});
