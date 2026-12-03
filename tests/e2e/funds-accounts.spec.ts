import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { DatabaseSync } from 'node:sqlite';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test('ledger actual dates sort before pagination and export in the selected order', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.route('**/api/funds/accounts', route => route.fulfill({ json: { version: 1, accounts: [{ id: 'sort-account', version: 1, name: '排序账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 0, effectiveRights: ['view', 'export'], grants: [] }], audit: [] } }));
  const entries = Array.from({ length: 23 }, (_, index) => ({ id: `sort-${index}`, eventId: `event-${index}`, occurredOn: `2026-11-${String(index + 1).padStart(2, '0')}`, accountName: '排序账户', counterpartyName: '排序客户', note: `sort ${index}`, amountMinor: 100, kind: 'income', category: null }));
  entries.push({ ...entries[0], id: 'missing-date', occurredOn: '', note: 'sort missing' });
  entries.push({ ...entries[22], id: 'same-date', note: 'sort same' });
  await page.route('**/api/funds/ledger?*', route => route.fulfill({ json: { version: 1, from: '', to: null, openingMinor: 0, incomeMinor: 2500, expenseMinor: 0, transferInMinor: 0, transferOutMinor: 0, reversalMinor: 0, netMinor: 2500, closingMinor: 2500, negativeBalance: false, entries } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  const funds = page.getByRole('region', { name: '资金账户管理', exact: true });
  await funds.getByRole('tab', { name: '账户流水', exact: true }).click();
  const panel = funds.getByRole('region', { name: '资金流水 · 全部账户', exact: true });
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(20);
  await expect(rows.first().locator('td').nth(1)).toHaveText('2026-11-23');
  await expect(rows.first().locator('td').nth(5)).toHaveText('sort 22');
  await expect(rows.nth(1).locator('td').nth(5)).toHaveText('sort same');
  await panel.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(rows.last().locator('td').nth(5)).toHaveText('sort missing');
  await panel.getByRole('button', { name: /^实际日期，当前降序/ }).click();
  await expect(rows).toHaveCount(20);
  await expect(rows.first().locator('td').nth(1)).toHaveText('2026-11-01');
  await expect(panel.getByRole('columnheader', { name: /^实际日期/ })).toHaveAttribute('aria-sort', 'ascending');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv.indexOf('2026-11-01')).toBeLessThan(csv.indexOf('2026-11-23'));
  expect(csv.indexOf('sort missing')).toBeGreaterThan(csv.indexOf('sort same'));
  await page.getByLabel('搜索资金账户').fill('sort');
  await expect(rows.first().locator('td').nth(1)).toHaveText('2026-11-01');
  await panel.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(rows.last().locator('td').nth(5)).toHaveText('sort missing');
  await panel.getByRole('button', { name: /^实际日期，当前升序/ }).click();
  await expect(rows.first().locator('td').nth(1)).toHaveText('2026-11-23');
  await page.screenshot({ path: testInfo.outputPath('ledger-date-sort.png'), fullPage: true });
  await page.getByLabel('搜索资金账户').fill('');
  await funds.getByRole('tab', { name: '账户管理', exact: true }).click();
  const accountsDownloadPromise = page.waitForEvent('download');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '导出', exact: true }).click();
  const accountsDownload = await accountsDownloadPromise;
  expect(accountsDownload.suggestedFilename()).toBe('funds-accounts.csv');
  const accountsStream = await accountsDownload.createReadStream();
  const accountChunks: Buffer[] = [];
  for await (const chunk of accountsStream!) accountChunks.push(Buffer.from(chunk));
  const accountsCsv = Buffer.concat(accountChunks).toString('utf8');
  expect(accountsCsv).toContain('\uFEFF"账户名称","类别","归属"');
  expect(accountsCsv).toContain('"排序账户","现金","对公","Fixture"');
});
test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19383);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5223', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5223')).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try { await warmup.goto('http://127.0.0.1:5223'); await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 }); }
  finally { await warmup.close(); }
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test.describe.configure({ mode: 'serial' });

test('finance payroll and inventory code loads only when its page opens and is reused on return', async ({ page }) => {
  test.setTimeout(120000);
  const requested: string[] = [];
  page.on('request', request => {
    const match = new URL(request.url()).pathname.match(/\/src\/components\/(FundsAccounts|InvoiceLedger|PayrollPanel|InventoryPanel)\.tsx$/);
    if (match) requested.push(match[1]);
  });
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await expect(sidebar).toBeVisible();
  expect(requested).toEqual([]);

  let releaseModule!: () => void;
  const moduleReady = new Promise<void>(resolve => { releaseModule = resolve; });
  await page.route(/\/src\/components\/FundsAccounts\.tsx(?:\?.*)?$/, async route => {
    await moduleReady;
    await route.continue();
  });
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  try {
    await expect(page.getByRole('status', { name: '', exact: true }).filter({ hasText: '正在加载资金账户管理' })).toBeVisible();
    await expect(sidebar).toBeVisible();
  } finally { releaseModule(); }
  await expect(page.getByRole('region', { name: '资金账户管理', exact: true })).toBeVisible();
  expect(requested).toEqual(['FundsAccounts']);
  await sidebar.getByRole('button', { name: '发票台账管理', exact: true }).click();
  await expect(page.locator('.invoice-ledger').getByRole('tab', { name: '商品余量', exact: true })).toBeVisible();
  expect(requested).toEqual(['FundsAccounts', 'InvoiceLedger']);
  await sidebar.getByRole('button', { name: '公司台账管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '工资管理', exact: true }).click();
  await expect(page.getByLabel('工资月份筛选')).toBeVisible();
  expect(requested).toEqual(['FundsAccounts', 'InvoiceLedger', 'PayrollPanel']);
  await sidebar.getByRole('button', { name: '供应商采购结算', exact: true }).click();
  await expect(page.getByRole('region', { name: '供应商采购结算', exact: true })).toBeVisible();
  expect(requested).toEqual(['FundsAccounts', 'InvoiceLedger', 'PayrollPanel', 'InventoryPanel']);
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '采购入库', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: '采购入库筛选', exact: true })).toBeVisible();
  expect(requested).toEqual(['FundsAccounts', 'InvoiceLedger', 'PayrollPanel', 'InventoryPanel']);
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await expect(page.getByRole('region', { name: '资金账户管理', exact: true })).toBeVisible();
  expect(requested).toEqual(['FundsAccounts', 'InvoiceLedger', 'PayrollPanel', 'InventoryPanel']);
});

test('a deferred module download failure leaves navigation available', async ({ page }) => {
  test.setTimeout(120000);
  await page.route(/\/src\/components\/FundsAccounts\.tsx(?:\?.*)?$/, route => route.abort());
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '资金账户管理加载失败' })).toBeVisible();
  await expect(page.getByRole('button', { name: '刷新页面', exact: true })).toBeVisible();
  await sidebar.getByRole('button', { name: '发票台账管理', exact: true }).click();
  await expect(page.locator('.invoice-ledger').getByRole('tab', { name: '商品余量', exact: true })).toBeVisible();
});

test('funds filters are centered and the ledger account picker follows search', async ({ page }) => {
  test.setTimeout(120000);
  const initial = (await api.request('/api/funds/accounts')).body;
  const created = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'filter-layout-account', version: initial.version, data: { name: '筛选测试账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-25', openingBalanceMinor: 0, enabled: true, grants: [] } });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  await page.route('**/api/funds/transfers', route => route.fulfill({ json: { version: 1, transfers: [{ id: 'transfer-filter-test', version: 1, fromAccountId: 'from', toAccountId: 'to', amountMinor: 12500, feeMinor: 0, occurredOn: '2026-11-25', note: 'export-test-note', corrected: false, correctionReason: '', canCorrect: false }] } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  const funds = page.getByRole('region', { name: '资金账户管理', exact: true });
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const name of ['资金核实', '账户流水', '转账记录']) {
      await funds.getByRole('tab', { name, exact: true }).click();
      const trigger = page.getByRole('button', { name: /^筛选(?: · 已筛选)?$/ });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: `筛选${name}`, exact: true });
      await expect(dialog).toBeVisible();
      if (name === '转账记录') {
        await expect(dialog.locator('select')).toHaveCount(0);
        await expect(dialog.locator('input[type="date"]')).toHaveCount(2);
        await expect(dialog.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
      }
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      const triggerBox = await trigger.boundingBox();
      const expectedCenter = Math.max(16 + box!.width / 2, Math.min(triggerBox!.x + triggerBox!.width / 2, size.width - 16 - box!.width / 2));
      expect(Math.abs(box!.x + box!.width / 2 - expectedCenter)).toBeLessThan(3);
      expect(box!.y).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height);
      await expect(page.locator('.modal-backdrop')).toHaveCount(0);
      await dialog.getByLabel('开始日期').fill('2026-11-01');
      await expect(dialog).toBeVisible();
      await page.screenshot({ path: `test-results/funds-filter-${name}-${size.width}.png` });
      await dialog.getByRole('button', { name: '确定', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      if (name === '账户流水') {
        const picker = page.getByLabel('查看账户流水');
        await expect(picker).toHaveValue('');
        await expect(page.locator('.funds-page-toolbar').getByLabel('查看账户流水')).toBeVisible();
        await expect(funds.locator('.funds-tabs-row select')).toHaveCount(0);
      }
    }
  }
  await page.getByLabel('搜索资金账户').fill('export-test-note');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('funds-transfers.csv');
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('export-test-note');
  expect(csv).toContain('125.00');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.getByLabel('搜索资金账户')).toHaveValue('');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '筛选转账记录', exact: true }).getByLabel('开始日期')).toHaveValue('');
  await page.getByRole('dialog', { name: '筛选转账记录', exact: true }).getByRole('button', { name: '确定', exact: true }).click();
  for (const width of [1440, 800, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ['资金核实', '账户流水', '转账记录']) {
      await funds.getByRole('tab', { name, exact: true }).click();
      await page.getByLabel('搜索资金账户').fill('test');
      const toolbar = page.locator('.funds-page-toolbar');
      await expect(toolbar.getByRole('button', { name: '导出', exact: true })).toBeVisible();
      const clearBox = await toolbar.getByRole('button', { name: '清除筛选', exact: true }).boundingBox();
      const exportBox = await toolbar.getByRole('button', { name: '导出', exact: true }).boundingBox();
      expect(clearBox).not.toBeNull();
      expect(exportBox).not.toBeNull();
      expect(clearBox!.x + clearBox!.width <= exportBox!.x || exportBox!.x + exportBox!.width <= clearBox!.x || clearBox!.y + clearBox!.height <= exportBox!.y || exportBox!.y + exportBox!.height <= clearBox!.y).toBe(true);
      await toolbar.getByRole('button', { name: '清除筛选', exact: true }).click();
    }
  }
  await funds.getByRole('tab', { name: '账户流水', exact: true }).click();
  const picker = page.getByLabel('查看账户流水');
  const accountId = await picker.locator('option').nth(1).getAttribute('value');
  expect(accountId).toBeTruthy();
  await picker.selectOption(accountId!);
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(picker).toHaveValue('');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '筛选账户流水', exact: true }).getByLabel('开始日期')).toHaveValue('');
  await page.getByRole('dialog', { name: '筛选账户流水', exact: true }).getByRole('button', { name: '确定', exact: true }).click();
  await funds.getByRole('tab', { name: '转账记录', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.funds-page-toolbar').getByRole('button', { name: '导出', exact: true })).toBeEnabled();
  await page.screenshot({ path: 'test-results/funds-transfer-export-desktop.png', fullPage: true });
});

test('ledger source details show readable information without technical IDs', async ({ page }) => {
  const source = { type: 'customerReceipt', id: 'payment:internal-receipt', label: '客户回款', records: [{ id: 'internal-receipt', documentId: 'fee', paymentId: 'internal-receipt', clientId: 'client', date: '2026-11-25', sourceNumber: 'HK-20261125-00002', counterpartyName: '测试公司', note: '回款说明' }] };
  source.records.push({ ...source.records[0], id: 'second-receipt', paymentId: 'second-receipt', sourceNumber: 'HK-20261125-00003' });
  source.records.push({ ...source.records[0], id: 'purchase-payment', paymentId: 'purchase-payment', sourceNumber: '2026112400007' });
  await page.route('**/api/funds/ledger?*', route => route.fulfill({ json: { version: 1, from: '', to: null, openingMinor: 0, incomeMinor: 12500, expenseMinor: 0, transferInMinor: 0, transferOutMinor: 0, reversalMinor: 0, netMinor: 12500, closingMinor: 12500, negativeBalance: false, entries: [{ id: 'entry', eventId: 'event', accountName: '实际收款账户', occurredOn: '2026-11-25', amountMinor: 12500, kind: 'income', category: null, counterpartyName: '测试公司', note: '回款说明', source }] } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const ledger = page.getByRole('region', { name: '资金流水 · 全部账户', exact: true });
    const search = page.getByLabel('搜索资金账户', { exact: true });
    await search.fill('2026112400007');
    await expect(ledger.locator('tbody tr')).toHaveCount(1);
    await expect(ledger.locator('tbody tr').first()).toContainText('125.00');
    await search.fill('2026112400008');
    await expect(ledger.locator('tbody')).not.toContainText('125.00');
    await search.fill('hk-20261125-00002');
    await expect(ledger.locator('tbody tr').first()).toContainText('125.00');
    await search.fill('');
    await expect(ledger.locator('thead th')).toHaveText(['往来单位', '实际日期', '资金账户', '类别', '金额（元）', '备注', '业务来源', '操作']);
    await expect(ledger.locator('tbody tr').first().locator('td')).toHaveText(['测试公司', '2026-11-25', '实际收款账户', '实际收入', '125.00', '回款说明', '客户回款', '']);
    await page.screenshot({ path: `test-results/funds-ledger-column-order-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: '客户回款', exact: true }).click();
    const detail = page.locator('.funds-source-modal');
    await expect(detail.getByText('HK-20261125-00002', { exact: true })).toBeVisible();
    await expect(detail.getByText('125.00', { exact: true })).toBeVisible();
    await expect(detail.getByText('实际收款账户', { exact: true })).toBeVisible();
    await expect(detail.getByText('测试公司', { exact: true }).first()).toBeVisible();
    await expect(detail).not.toContainText('internal-receipt');
    expect(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `test-results/funds-source-readable-${width}.png`, fullPage: true });
    await detail.getByRole('button', { name: '返回资金流水', exact: true }).click();
  }
});

test('ledger single source goes directly to the matching customer receipt', async ({ page }) => {
  await api.updatePersistedPayload(payload => {
    payload.payments.push({ id: 'direct-receipt', docId: 'fee', clientId: 'client', recordNumber: 'HK-20261125-00004', amount: 25, paymentDate: '2026-11-25', method: '现金', note: '直接跳转回款', attachments: [] });
  });
  const source = { type: 'customerReceipt', id: 'payment:direct-receipt', label: '客户回款', records: [{ id: 'direct-receipt', paymentId: 'direct-receipt', documentId: 'fee', clientId: 'client', date: '2026-11-25' }] };
  await page.route('**/api/funds/ledger?*', route => route.fulfill({ json: { version: 1, from: '', to: null, openingMinor: 0, incomeMinor: 2500, expenseMinor: 0, transferInMinor: 0, transferOutMinor: 0, reversalMinor: 0, netMinor: 2500, closingMinor: 2500, negativeBalance: false, entries: [{ id: 'direct-entry', eventId: 'direct-event', accountName: '收款账户', occurredOn: '2026-11-25', amountMinor: 2500, kind: 'income', category: null, counterpartyName: '测试公司', note: '直接跳转回款', source }] } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '财务管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '资金账户管理', exact: true }).click();
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await page.getByRole('button', { name: '客户回款', exact: true }).click();
  await expect(page.locator('.funds-source-modal')).toHaveCount(0);
  await expect(page.locator('.funds-source-highlight')).toContainText('HK-20261125-00004');
});

test('fresh login returns to overview with every navigation group collapsed', async ({ page }) => {
  test.setTimeout(120000);
  const login = async () => {
    await page.getByLabel(/用户名|账号/).fill('admin');
    await page.locator('input[autocomplete="current-password"]').fill(api.password);
    await page.getByRole('button', { name: '进入工作台' }).click();
    await expect(page.locator('.topbar h2')).toHaveText('业务总览');
    await expect(page.locator('.app-sidebar [aria-expanded="true"]')).toHaveCount(0);
  };
  await page.goto('http://127.0.0.1:5223');
  await login();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '总览', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: '客户利润分析', exact: true })).toBeVisible();
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: '资金账户管理', exact: true })).toBeVisible();
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '采购入库', exact: true }).click();
  await expect(page.locator('.topbar h2')).not.toHaveText('业务总览');
  await page.getByLabel('账户菜单').click();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await login();
  await expect.poll(() => page.evaluate(() => {
    const history = JSON.parse(sessionStorage.getItem('yunqiao-page-history-v1') || 'null');
    return history?.entries.map((entry: { route: string }) => entry.route);
  })).toEqual(['["dashboard"]']);
  await page.screenshot({ path: 'test-results/login-overview-collapsed.png', fullPage: true });
});

test('purchase details reflect subsequent full payment in a document sheet', async ({ page }) => {
  test.setTimeout(120000);
  const funds = (await api.request('/api/funds/accounts')).body;
  const accountResult = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: crypto.randomUUID(), version: funds.version,
    data: { name: '入库实际付款账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 0, enabled: true, grants: [] },
  });
  expect(accountResult.status, JSON.stringify(accountResult.body)).toBe(200);
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '采购详情供应商' } })).body.result;
  const product = (await api.command({ type: 'product.save', data: { name: '采购详情服务器', specification: 'Server5000', unit: '台' } })).body.result;
  const draft = (await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.id, date: '2026-11-25', lines: [{ productId: product.id, quantity: '1', unitPrice: '5000', supplierPaymentStatus: 'onAccount', invoiceStatus: 'vat13Special' }] } })).body.result;
  const confirmed = (await api.command({ type: 'document.confirm', data: { id: draft.id, version: draft.version } })).body.result;
  const paid = await api.command({ type: 'supplierPayment.save', data: { id: confirmed.id, version: confirmed.version, amount: '5000', date: '2026-11-25', method: '银行转账' } });
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '采购入库', exact: true }).click();
  await page.locator('.inventory-table-wrap tbody tr').filter({ hasText: confirmed.id }).getByRole('button', { name: '详情', exact: true }).click();
  const detail = page.getByRole('dialog', { name: '单据详情', exact: true });
  await expect(detail.getByText('已付款', { exact: true }).first()).toBeVisible();
  await expect(detail.getByText('挂账', { exact: true })).toHaveCount(0);
  await expect(detail.getByRole('heading', { name: '采购入库单', exact: true })).toBeVisible();
  await expect(detail.locator('.dispatch-sheet-meta dd').first()).toHaveText('采购详情供应商');
  await expect(detail.locator('thead th')).toContainText(['序号', '商品名称', '型号', '数量', '采购单价', '采购金额', '付款账户', '发票要求', '操作']);
  await expect(detail.getByText('请选择账户', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: '修改付款账户', exact: true }).click();
  const edit = page.getByRole('dialog', { name: '修改付款账户', exact: true });
  const account = (await api.request('/api/funds/accounts')).body.accounts.find((item: { name: string }) => item.name === '入库实际付款账户');
  await edit.getByLabel('付款账户', { exact: true }).selectOption(account.id);
  await edit.getByRole('button', { name: '保存', exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(detail.getByText('入库实际付款账户', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: '修改付款账户', exact: true }).click();
  await expect(edit.getByLabel('付款账户', { exact: true })).toHaveValue(account.id);
  await edit.getByRole('button', { name: '取消', exact: true }).click();
  await page.screenshot({ path: 'test-results/purchase-details-desktop.png', fullPage: true });
  expect(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(detail).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: 'test-results/purchase-details-mobile.png', fullPage: true });
});

test('customer return details use the document sheet on desktop and mobile', async ({ page }) => {
  test.setTimeout(120000);
  const product = (await api.command({ type: 'product.save', data: { name: '退货详情摄像头', specification: 'ds2251', unit: '台' } })).body.result;
  async function confirm(data: Record<string, unknown>) {
    const saved = await api.command({ type: 'document.save', data: { date: '2026-11-25', ...data } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const result = await api.command({ type: 'document.confirm', data: { id: saved.body.result.id, version: saved.body.result.version } });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return result.body.result;
  }
  await confirm({ kind: 'opening', lines: [{ productId: product.id, quantity: '2', unitPrice: '97' }] });
  const sale = await confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'unpaid' }] });
  const returned = await confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'pending', lines: [{ productId: product.id, quantity: '1' }] });
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '退货管理', exact: true }).click();
  await page.locator('.inventory-table-wrap tbody tr').filter({ hasText: returned.id }).getByRole('button', { name: '详情', exact: true }).click();
  const detail = page.getByRole('dialog', { name: '单据详情', exact: true });
  await expect(detail.getByRole('heading', { name: '客户退货单', exact: true })).toBeVisible();
  await expect(detail.locator('.dispatch-sheet-meta dd').first()).toHaveText('测试公司');
  await expect(detail.getByText('测试客户', { exact: true })).toHaveCount(0);
  await expect(detail.locator('thead th')).toContainText(['序号', '商品名称', '型号', '数量', '成本金额']);
  await expect(detail.getByText('退货详情摄像头', { exact: true })).toBeVisible();
  expect(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: 'test-results/customer-return-details-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: 'test-results/customer-return-details-mobile.png', fullPage: true });
  await detail.getByRole('button', { name: '原出库单', exact: true }).click();
  await expect(page.getByRole('heading', { name: '商品出库单', exact: true })).toBeVisible();
  await expect(detail.locator('.dispatch-sheet-meta dd').first()).toHaveText('测试公司');
  await expect(detail.getByText('测试客户', { exact: true })).toHaveCount(0);
});

test('paid purchase selects and saves a real payment account', async ({ page }) => {
  test.setTimeout(120000);
  const initial = (await api.request('/api/funds/accounts')).body;
  const created = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: crypto.randomUUID(), version: initial.version,
    data: { name: '采购付款账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 0, enabled: true, grants: [] },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '账户测试供应商' } })).body.result;
  const product = (await api.command({ type: 'product.save', data: { name: '账户测试商品', unit: '台' } })).body.result;
  const accounts = (await api.request('/api/funds/accounts')).body.accounts;
  const account = accounts.find((item: { name: string }) => item.name === '采购付款账户');
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '采购入库', exact: true }).click();
  await page.getByRole('toolbar', { name: '采购入库筛选' }).getByRole('button', { name: '采购入库', exact: true }).click();
  const draft = page.getByRole('dialog', { name: '采购入库', exact: true });
  await draft.getByRole('combobox', { name: '商品', exact: true }).fill(product.name);
  await draft.getByRole('option', { name: product.name, exact: true }).click();
  await draft.getByRole('combobox', { name: '供应商', exact: true }).fill(supplier.name);
  await draft.getByRole('option', { name: supplier.name, exact: true }).click();
  await draft.getByLabel('单价', { exact: true }).fill('97');
  const paymentAccount = draft.getByLabel('付款账户 1', { exact: true });
  await expect(paymentAccount).toHaveCount(0);
  await draft.getByLabel('付款状态', { exact: true }).selectOption('paid');
  await expect(paymentAccount).toHaveValue('');
  await expect(paymentAccount.locator('option').first()).toHaveText('请选择账户');
  await draft.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(draft).toBeVisible();
  expect(await paymentAccount.evaluate((node: HTMLSelectElement) => node.validity.valueMissing)).toBe(true);
  await paymentAccount.selectOption(account.id);
  await expect(paymentAccount).toHaveValue(account.id);
  const paymentStatusBox = await draft.getByLabel('付款状态', { exact: true }).boundingBox();
  const accountBox = await paymentAccount.boundingBox();
  expect(paymentStatusBox).not.toBeNull();
  expect(accountBox).not.toBeNull();
  expect(Math.abs(paymentStatusBox!.y - accountBox!.y)).toBeLessThan(2);
  expect(accountBox!.x).toBeGreaterThan(paymentStatusBox!.x);
  await page.screenshot({ path: 'test-results/purchase-payment-account-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(paymentAccount).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
  await page.screenshot({ path: 'test-results/purchase-payment-account-mobile.png', fullPage: true });
  await draft.getByLabel('付款状态', { exact: true }).selectOption('onAccount');
  await expect(paymentAccount).toHaveCount(0);
  await draft.getByLabel('付款状态', { exact: true }).selectOption('paid');
  await expect(paymentAccount).toHaveValue(account.id);
  const saved = page.waitForResponse(response => response.url().endsWith('/api/inventory/commands') && response.request().postDataJSON()?.type === 'document.save');
  await draft.getByRole('button', { name: '保存草稿', exact: true }).click();
  const response = await saved;
  expect(response.status(), await response.text()).toBe(200);
  expect((await response.json()).result.lines[0]).toMatchObject({ paymentAccountId: account.id, paymentMethod: '现金' });
  await expect(draft).toHaveCount(0);
  const purchase = (await response.json()).result;
  const confirmed = await api.command({ type: 'document.confirm', data: { id: purchase.id, version: purchase.version } });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  const history = (await api.request('/api/funds/history')).body;
  const item = history.pending.find((item: { sourceId: string }) => item.sourceId.startsWith(`purchase:${purchase.id}:`));
  expect(item).toMatchObject({ amountMinor: 9700, accountIds: [account.id], counterpartyName: supplier.name, issues: [] });
  await page.setViewportSize({ width: 1280, height: 900 });
  await sidebar.getByRole('button', { name: '总览', exact: true }).click();
  const overviewGroup = sidebar.locator('.nav-group').filter({ has: page.getByRole('button', { name: '总览', exact: true }) });
  for (const name of ['客户收款提醒', '客户利润分析', '供应商往来统计']) await expect(overviewGroup.getByRole('button', { name, exact: true })).toBeVisible();
  await overviewGroup.getByRole('button', { name: '客户利润分析', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: '总览', exact: true })).toHaveClass(/active/);
  await expect(sidebar.getByRole('button', { name: '财务管理', exact: true })).not.toHaveClass(/active/);
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索资金账户', exact: true }).fill(purchase.id);
  const row = page.locator('.funds-history-table tbody tr').filter({ hasText: purchase.id });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('97.00');
  await expect(row).toContainText('采购付款账户');
  await expect(row).toContainText('待核实');
  await expect(row).not.toContainText('依据完整');
  await row.getByRole('button', { name: '核实归属', exact: true }).click();
  await expect(page.getByLabel('资金账户', { exact: true })).toHaveValue(account.id);
});

test('history columns follow counterparty date type order with matching export', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.route('**/api/funds/history', route => route.fulfill({ json: { version: 1, pending: [{ key: 'history-test', sourceType: 'customerReceipt', sourceId: 'payment:test', documentNumber: 'sale-2026112510002-1', recordNumber: 'HK-20261125-00002', counterpartyName: '测试客户', note: '设备回款', source: { type: 'customerReceipt', id: 'payment:test', label: '客户回款', records: [{ id: 'test', paymentId: 'test', documentId: 'sale-2026112510002-1', clientId: 'client' }] }, fingerprint: 'test', amountMinor: 1200, occurredOn: '2026-11-25', method: '现金', issues: ['dateEvidenceMissing'] }], verified: [], excluded: [] } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: '付款审批', exact: true })).toHaveCount(0);
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  const toolbar = page.locator('.funds-page-toolbar');
  const search = toolbar.getByRole('textbox');
  const table = page.locator('.funds-history-table');
  await expect(table.locator('th')).toHaveText(['来往单位 ↕', '实际日期 ↓', '类型 ↕', '来源编号 ↕', '实际金额（元） ↕', '方式 ↕', '备注 ↕', '核实状态 ↕', '操作']);
  const row = table.locator('tbody tr');
  await expect(row.locator('td').nth(0)).toHaveText('测试客户');
  await expect(row.locator('td').nth(1)).toHaveText('2026-11-25');
  await expect(row.locator('td').nth(2)).toHaveText('客户收款');
  await expect(row.locator('td').nth(3)).toHaveText('HK-20261125-00002');
  await expect(row.locator('td').nth(6)).toHaveText('设备回款');
  await expect(table.locator('.table-sort-button').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(table.locator('.funds-history-source-link')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await search.fill('设备回款');
  await expect(row).toHaveCount(1);
  await search.fill('测试客户');
  const downloadPromise = page.waitForEvent('download');
  await toolbar.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('"来往单位","实际日期","类型","来源编号","实际金额（元）"');
  expect(csv).toContain('"测试客户","2026-11-25","客户收款","HK-20261125-00002","12.00"');
  await table.getByRole('button', { name: /^实际日期/ }).click();
  await expect(table.getByRole('button', { name: /^实际日期/ })).toContainText('↑');
  await page.screenshot({ path: testInfo.outputPath('history-column-order.png'), fullPage: true });
});

test('history toolbar has one issue filter after search and clears all conditions', async ({ page }) => {
  test.setTimeout(120000);
  await page.route('**/api/funds/history', route => route.fulfill({ json: { version: 1, pending: [{ key: 'history-test', sourceType: 'customerReceipt', sourceId: 'payment:test', documentNumber: 'sale-2026112510002-1', recordNumber: 'HK-20261125-00002', counterpartyName: '测试客户', note: '设备回款', source: { type: 'customerReceipt', id: 'payment:test', label: '客户回款', records: [{ id: 'test', paymentId: 'test', documentId: 'sale-2026112510002-1', clientId: 'client' }] }, fingerprint: 'test', amountMinor: 1200, occurredOn: '2026-11-25', method: '现金', issues: ['dateEvidenceMissing'] }], verified: [], excluded: [] } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  const toolbar = page.locator('.funds-page-toolbar');
  const search = toolbar.getByRole('textbox');
  const table = page.locator('.funds-history-table');
  await expect(table.locator('th')).toHaveText(['来往单位 ↕', '实际日期 ↓', '类型 ↕', '来源编号 ↕', '实际金额（元） ↕', '方式 ↕', '备注 ↕', '核实状态 ↕', '操作']);
  const row = table.locator('tbody tr');
  await expect(row.locator('td').nth(0)).toHaveText('测试客户');
  await expect(row.locator('td').nth(1)).toHaveText('2026-11-25');
  await expect(row.locator('td').nth(2)).toHaveText('客户收款');
  await expect(row.locator('td').nth(3)).toHaveText('HK-20261125-00002');
  await expect(row.locator('td').nth(6)).toHaveText('设备回款');
  await expect(table.locator('.table-sort-button').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(table.locator('.funds-history-source-link')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await search.fill('设备回款');
  await expect(row).toHaveCount(1);
  await search.fill('测试客户');
  await expect(row).toHaveCount(1);
  await search.fill('');
  await page.screenshot({ path: 'test-results/history-columns-desktop.png', fullPage: true });
  const filter = toolbar.getByRole('button', { name: /^筛选/ });
  const issue = toolbar.getByRole('combobox', { name: '问题类型', exact: true });
  await expect(filter).toHaveCount(1);
  await expect(issue).toHaveCount(1);
  await expect(toolbar.getByRole('button', { name: '导出', exact: true })).toHaveCount(1);
  await search.fill('HK');
  await filter.click();
  const popup = page.getByRole('dialog', { name: '筛选资金核实', exact: true });
  await expect(popup).toBeVisible();
  const popupBox = (await popup.boundingBox())!;
  expect(popupBox.width).toBeLessThanOrEqual(480);
  const filterBox = (await filter.boundingBox())!;
  const expectedCenter = Math.max(16 + popupBox.width / 2, Math.min(filterBox.x + filterBox.width / 2, page.viewportSize()!.width - 16 - popupBox.width / 2));
  expect(Math.abs(popupBox.x + popupBox.width / 2 - expectedCenter)).toBeLessThanOrEqual(1);
  await popup.getByLabel('开始日期').fill('2026-11-01');
  await expect(popup.getByLabel('问题类型')).toHaveCount(0);
  await popup.getByRole('button', { name: '确定' }).click();
  await issue.selectOption('dateEvidenceMissing');
  const clear = toolbar.getByRole('button', { name: '清除筛选', exact: true });
  const boxes = await Promise.all([filter.boundingBox(), search.boundingBox(), issue.boundingBox(), clear.boundingBox()]);
  expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
  expect(boxes[2]!.x).toBeGreaterThan(boxes[1]!.x);
  expect(boxes[3]!.x).toBeGreaterThan(boxes[2]!.x);
  await clear.click();
  await expect(search).toHaveValue('');
  await filter.click();
  await expect(popup.getByLabel('开始日期')).toHaveValue('');
  await expect(issue).toHaveValue('');
  await page.screenshot({ path: 'test-results/history-filter-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(popup).toBeInViewport();
  expect((await popup.boundingBox())!.width).toBeGreaterThan(280);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
  await page.screenshot({ path: 'test-results/history-filter-mobile.png', fullPage: true });
  await popup.getByRole('button', { name: '确定' }).click();
  await page.getByRole('tab', { name: '转账记录', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: '筛选', exact: true })).toHaveCount(1);
  await expect(issue).toHaveCount(0);
  await toolbar.getByRole('button', { name: '筛选', exact: true }).click();
  const transfers = page.getByRole('dialog', { name: '筛选转账记录', exact: true });
  await expect(transfers.getByLabel('资金账户')).toHaveCount(0);
  await expect(transfers.getByLabel('状态', { exact: true })).toHaveCount(0);
  await expect(transfers.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
  await transfers.getByLabel('开始日期').fill('2026-11-01');
  await transfers.getByLabel('结束日期').fill('2026-11-30');
  await transfers.getByRole('button', { name: '确定', exact: true }).click();
  await search.fill('test');
  await toolbar.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(search).toHaveValue('');
  await toolbar.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(transfers.getByLabel('开始日期')).toHaveValue('');
  await expect(transfers.getByLabel('结束日期')).toHaveValue('');
  await transfers.getByRole('button', { name: '确定', exact: true }).click();
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await toolbar.getByRole('button', { name: '筛选', exact: true }).click();
  const ledger = page.getByRole('dialog', { name: '筛选账户流水', exact: true });
  await ledger.getByLabel('开始日期').fill('2026-11-01');
  await expect(ledger.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
  await ledger.getByRole('button', { name: '确定', exact: true }).click();
  await search.fill('test');
  await toolbar.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(search).toHaveValue('');
  await toolbar.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(ledger.getByLabel('开始日期')).toHaveValue('');
  await ledger.press('Escape');
  await expect(ledger).toHaveCount(0);
  await page.getByRole('tab', { name: '资金核实', exact: true }).click();
  await expect(issue).toHaveCount(1);
  await expect(filter).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 844 });
  await sidebar.getByRole('button', { name: '发票台账管理', exact: true }).click();
  await page.locator('.invoice-ledger').getByRole('button', { name: '筛选', exact: true }).click();
  const invoice = page.getByRole('dialog', { name: '筛选统计时间', exact: true });
  await expect(invoice.getByLabel('开始日期')).toBeVisible();
  await expect(invoice.getByLabel('结束日期')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(invoice).toBeInViewport();
  await page.screenshot({ path: 'test-results/invoice-filter-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(invoice).toBeInViewport();
  await page.screenshot({ path: 'test-results/invoice-filter-desktop.png', fullPage: true });
  await invoice.getByRole('button', { name: '确定', exact: true }).click();
  await expect(invoice).toHaveCount(0);
});

test('supplier payment source opens the filtered purchase list instead of details', async ({ page }) => {
  test.setTimeout(120000);
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '来源跳转供应商' } })).body.result;
  const product = (await api.command({ type: 'product.save', data: { name: '来源跳转商品', unit: '台', serialized: false } })).body.result;
  const makePurchase = async () => {
    const result = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.id, date: '2026-11-25', lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const draft = result.body.result;
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.id, version: draft.version } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    return draft.id as string;
  };
  const id = await makePurchase();
  const otherId = await makePurchase();
  await page.route('**/api/funds/history', route => route.fulfill({ json: { version: 1, pending: [{ key: 'purchase-source', sourceType: 'supplierPayment', sourceId: 'test-payment', documentNumber: id, source: { type: 'supplierPayment', id: 'test-payment', records: [{ id: 'test-payment', documentId: id, inventoryDocumentId: id }] }, fingerprint: 'test', amountMinor: 10000, occurredOn: '2026-11-25', method: '银行转账', issues: [] }], verified: [], excluded: [] } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.locator('.funds-history-source-link').getByText(id, { exact: true }).click();
  await expect(page.getByLabel('搜索进销存', { exact: true })).toHaveValue(id);
  const rows = page.locator('.inventory-table-wrap tbody tr');
  await expect(rows.filter({ hasText: id })).toHaveCount(1);
  await expect(rows.filter({ hasText: otherId })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/funds-source-filtered-purchase.png', fullPage: true });
});

test('account create, lost-response replay, edit and mobile layout', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: '账户管理', exact: true }).click();
  await page.getByRole('button', { name: '新增账户', exact: true }).click();
  const modal = page.locator('.funds-account-modal');
  await modal.getByLabel('账户名称', { exact: true }).fill('Browser test cash');
  await modal.getByLabel('账户类别', { exact: true }).selectOption('cash');
  await modal.getByLabel('开户人或保管人', { exact: true }).fill('Test custodian');
  await modal.getByLabel('期初余额（元）', { exact: true }).fill('120.25');
  const commands: unknown[] = [];
  await page.route('**/api/funds/commands', async route => {
    commands.push(route.request().postDataJSON());
    if (commands.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  await modal.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重试保存' })).toBeVisible();
  await expect(modal.getByLabel('账户名称', { exact: true })).toBeDisabled();
  await page.reload();
  await expect(modal.getByRole('button', { name: '重试保存' })).toBeVisible();
  await modal.getByRole('button', { name: '重试保存' }).click();
  await expect(modal).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  let accounts = (await api.request('/api/funds/accounts')).body.accounts;
  const created = accounts.find((account: { name: string }) => account.name === 'Browser test cash');
  expect(created?.openingBalanceMinor).toBe(12025);
  await page.getByRole('button', { name: '编辑账户 Browser test cash', exact: true }).click();
  await modal.getByLabel('账户名称', { exact: true }).fill('Edited cash');
  await modal.getByLabel('变更原因', { exact: true }).fill('Rename test');
  await modal.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(modal).toHaveCount(0);
  accounts = (await api.request('/api/funds/accounts')).body.accounts;
  expect(accounts.find((account: { name: string }) => account.name === 'Edited cash')).toMatchObject({ version: 2 });
  await page.getByRole('button', { name: '账户变更历史 Edited cash', exact: true }).click();
  await expect(modal.getByText('Rename test', { exact: false })).toBeVisible();
  await expect(modal.getByText('Browser test cash → Edited cash', { exact: true })).toBeVisible();
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByRole('cell', { name: 'Edited cash', exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.getByRole('button', { name: '新增账户', exact: true }).click();
    await expect(modal.getByRole('button', { name: '保存账户', exact: true })).toBeInViewport();
    await expect(modal.getByLabel('账户名称', { exact: true })).toBeInViewport();
    await page.screenshot({ path: `test-results/funds-account-${width}.png`, fullPage: true });
    await modal.getByRole('button', { name: '取消', exact: true }).click();
  }
});

test('historical verification restores an uncertain request and posts only once on mobile', async ({ page }) => {
  test.setTimeout(120000);
  const accounts = (await api.request('/api/funds/accounts')).body;
  let account = accounts.accounts.find((item: { openingBalanceMinor: number }) => item.openingBalanceMinor === 12025) ?? accounts.accounts[0];
  if (!account) {
    const created = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'history-recovery-account', version: accounts.version, data: { name: '核实恢复测试账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-25', openingBalanceMinor: 0, enabled: true, grants: [] } });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    account = created.body.result.account;
  }
  const db = new DatabaseSync(api.database);
  try {
    const payload = JSON.parse(String(db.prepare('SELECT payload FROM app_state WHERE id = 1').get()!.payload));
    payload.clients = [{ id: 'browser-client', name: 'Browser source client', company: 'Browser source client', groupId: 'g1', startDate: account.openingDate, endDate: account.openingDate, createdAt: account.openingDate, phone: '', email: '' }];
    payload.records = [{ id: 'browser-fee', docId: 'browser-document', clientId: 'browser-client', feeType: '服务费', fee: 12, paid: 0, start: account.openingDate, end: account.openingDate, recordDate: account.openingDate, paymentDate: '', method: '', note: '', attachments: [] }];
    payload.payments = [{ id: 'browser-history', recordNumber: 'HK-20261125-00002', clientId: 'browser-client', docId: 'browser-document', amount: 12, paymentDate: account.openingDate, method: '现金', attachments: [] }];
    payload.funds.receiptReviews = { ...payload.funds.receiptReviews, 'browser-history': { status: 'pending', version: 1, accountId: account.id, history: [] } };
    db.prepare('UPDATE app_state SET payload = ?, version = version + 1 WHERE id = 1').run(JSON.stringify(payload));
  } finally { db.close(); }
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('tab', { name: '资金核实', exact: true }).click();
  const modal = page.getByRole('tabpanel', { name: '资金核实', exact: true });
  await modal.getByRole('row').filter({ hasText: 'HK-20261125-00002' }).getByRole('button', { name: '核实归属' }).click();
  await expect(modal.locator('.funds-history-modal')).toBeVisible();
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await expect(modal.locator('.funds-history-modal')).toHaveCount(0);
  await modal.getByRole('row').filter({ hasText: 'HK-20261125-00002' }).getByRole('button', { name: '核实归属' }).click();
  await expect(modal.getByLabel('资金账户', { exact: true })).toHaveValue(account.id);
  await expect(modal.getByLabel('资金账户', { exact: true })).toBeDisabled();
  await expect(modal.getByRole('button', { name: '确认核实', exact: true })).toBeDisabled();
  await modal.getByLabel('上传核实凭证', { exact: true }).setInputFiles({ name: 'verification-proof.txt', mimeType: 'text/plain', buffer: Buffer.from('Browser fixture verification proof') });
  await expect(modal.getByRole('button', { name: '确认核实', exact: true })).toBeEnabled();
  await modal.getByLabel('核实依据 / 驳回原因', { exact: true }).fill('Browser fixture evidence');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await modal.getByRole('button', { name: '确认核实', exact: true }).scrollIntoViewIfNeeded();
    await expect(modal.getByRole('button', { name: '确认核实', exact: true })).toBeInViewport();
    await page.screenshot({ path: `test-results/funds-history-${width}.png`, fullPage: true });
  }
  const commands: unknown[] = [];
  await page.route('**/api/funds/commands', async route => {
    commands.push(route.request().postDataJSON());
    if (commands.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  await modal.getByRole('button', { name: '确认核实', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重试原核实请求' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toHaveAttribute('aria-selected', 'true');
  await modal.getByRole('button', { name: '重试原核实请求' }).click();
  await expect(modal.getByRole('button', { name: '重试原核实请求' })).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  const persisted = new DatabaseSync(api.database);
  try {
    const payload = JSON.parse(String(persisted.prepare('SELECT payload FROM app_state WHERE id = 1').get()!.payload));
    expect(payload.funds.events.filter((event: { sourceId?: string }) => event.sourceId === 'payment:browser-history')).toHaveLength(1);
    expect(payload.funds.entries).toHaveLength(1);
  } finally { persisted.close(); }
});

test('transfer restores a lost response and ledger separates transfers from operating income', async ({ page }) => {
  test.setTimeout(120000);
  const initial = (await api.request('/api/funds/accounts')).body;
  const from = initial.accounts.find((account: { openingBalanceMinor: number }) => account.openingBalanceMinor === 12025) ?? initial.accounts[0];
  const created = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'browser-transfer-target', version: initial.version, data: { name: 'Transfer target', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', openingDate: from.openingDate, openingBalanceMinor: 0, enabled: true, grants: [] } });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('tab', { name: '转账记录', exact: true }).click();
  await page.getByRole('button', { name: '内部转账', exact: true }).click();
  const modal = page.locator('.funds-account-modal');
  await modal.getByLabel('转出账户', { exact: true }).selectOption(from.id);
  await modal.getByLabel('转入账户', { exact: true }).selectOption(created.body.result.account.id);
  await modal.getByLabel('转账金额（元）', { exact: true }).fill('20');
  await modal.getByLabel('手续费（元）', { exact: true }).fill('0.25');
  const commands: unknown[] = [];
  await page.route('**/api/funds/commands', async route => {
    commands.push(route.request().postDataJSON());
    if (commands.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await expect(modal.getByRole('button', { name: '确认转账', exact: true })).toBeInViewport();
    await page.screenshot({ path: `test-results/funds-transfer-${width}.png`, fullPage: true });
  }
  await modal.getByRole('button', { name: '确认转账', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重试原转账请求' })).toBeVisible();
  await page.reload();
  await modal.getByRole('button', { name: '重试原转账请求' }).click();
  await expect(modal).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await page.getByLabel('查看账户流水', { exact: true }).selectOption(from.id);
  const ledger = page.getByRole('tabpanel', { name: '账户流水', exact: true });
  const summary = (label: string) => page.locator('.funds-statistics-slot .funds-ledger-summary > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
  await expect(summary('本期实际收入')).toHaveText('12.00');
  await expect(summary('本期实际支出')).toHaveText('0.25');
  await expect(summary('内部转出')).toHaveText('20.00');
  await expect(summary('期末余额')).toHaveText('112.00');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '筛选', exact: true }).click();
  const filters = page.getByRole('dialog', { name: '筛选账户流水', exact: true });
  await filters.getByLabel('开始日期', { exact: true }).fill(from.openingDate);
  await filters.getByLabel('结束日期', { exact: true }).fill(from.openingDate);
  await filters.getByRole('button', { name: '确定', exact: true }).click();
  await expect(summary('期末余额')).toHaveText('112.00');
  const download = page.waitForEvent('download');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '导出', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('funds-ledger.csv');
  await page.locator('.funds-page-toolbar').getByRole('button', { name: '清除筛选', exact: true }).click();
  await page.locator('.funds-page-toolbar .dashboard-filter-btn').click();
  await expect(filters.getByLabel('开始日期', { exact: true })).toHaveValue('');
  await filters.getByRole('button', { name: '确定', exact: true }).click();
  await expect(summary('期末余额')).toHaveText('132.00');
  await page.getByRole('tab', { name: '账户管理', exact: true }).click();
  await expect(page.getByLabel('查看账户流水', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await expect(page.getByLabel('查看账户流水', { exact: true })).toBeVisible();
  const report = (await api.request(`/api/funds/ledger?accountId=${created.body.result.account.id}`)).body;
  expect(report).toMatchObject({ incomeMinor: 0, transferInMinor: 2000, closingMinor: 2000 });
  expect(report.entries).toHaveLength(1);
  await page.unroute('**/api/funds/commands');
  await page.getByRole('tab', { name: '转账记录', exact: true }).click();
  const transferHistory = page.getByRole('tabpanel', { name: '转账记录', exact: true });
  await transferHistory.getByRole('button', { name: '冲销更正', exact: true }).click();
  await transferHistory.getByLabel('更正原因', { exact: true }).fill('Correct browser fixture transfer');
  await transferHistory.getByLabel('冲销后同时登记正确转账', { exact: true }).check();
  await transferHistory.getByLabel('更正转账金额（元）', { exact: true }).fill('10');
  await transferHistory.getByLabel('更正手续费（元）', { exact: true }).fill('0');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await transferHistory.getByRole('button', { name: '确认冲销更正', exact: true }).scrollIntoViewIfNeeded();
    await expect(transferHistory.getByRole('button', { name: '确认冲销更正', exact: true })).toBeInViewport();
    await page.screenshot({ path: `test-results/funds-transfer-correction-${width}.png`, fullPage: true });
  }
  const corrections: unknown[] = [];
  await page.route('**/api/funds/commands', async route => {
    corrections.push(route.request().postDataJSON());
    if (corrections.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  await transferHistory.getByRole('button', { name: '确认冲销更正', exact: true }).click();
  await expect(transferHistory.getByRole('button', { name: '重试原更正请求' })).toBeVisible();
  await page.reload();
  await transferHistory.getByRole('button', { name: '重试原更正请求' }).click();
  await expect(transferHistory.getByRole('cell', { name: '已冲销', exact: true })).toHaveCount(1);
  expect(corrections).toHaveLength(2);
  expect(corrections[0]).toEqual(corrections[1]);
  const afterCorrection = (await api.request(`/api/funds/ledger?accountId=${from.id}`)).body;
  expect(afterCorrection).toMatchObject({ closingMinor: 12225, expenseMinor: 25, transferOutMinor: 3000, reversalMinor: 2025 });
  expect(afterCorrection.entries).toHaveLength(6);
  expect((await api.request('/api/funds/transfers')).body.transfers).toHaveLength(2);
});

test('ledger source references reopen the same filtered report on desktop and mobile', async ({ page }) => {
  test.setTimeout(120000);
  const accounts = (await api.request('/api/funds/accounts')).body.accounts;
  const account = accounts.find((item: { openingBalanceMinor: number }) => item.openingBalanceMinor === 12025) ?? accounts[0];
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await page.getByLabel('查看账户流水', { exact: true }).selectOption(account.id);
  const modal = page.locator('.funds-page-content, .funds-history-modal');
  await page.locator('.funds-page-toolbar .dashboard-filter-btn').click();
  const filters = page.getByRole('dialog', { name: '筛选账户流水', exact: true });
  await filters.getByLabel('开始日期', { exact: true }).fill(account.openingDate);
  await filters.getByLabel('结束日期', { exact: true }).fill(account.openingDate);
  await filters.getByRole('button', { name: '确定', exact: true }).click();
  for (const width of [1280, 320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await modal.getByRole('button', { name: '客户回款', exact: true }).click();
    await expect(page.locator('.funds-source-modal')).toHaveCount(0);
    await expect(page.locator('.funds-source-highlight')).toContainText('browser-document');
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await page.screenshot({ path: `test-results/funds-source-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: '返回上一页', exact: true }).click();
    await page.locator('.funds-page-toolbar .dashboard-filter-btn').click();
    await expect(filters.getByLabel('开始日期', { exact: true })).toHaveValue(account.openingDate);
    await expect(filters.getByLabel('结束日期', { exact: true })).toHaveValue(account.openingDate);
    await filters.getByRole('button', { name: '确定', exact: true }).click();
  }
  await page.setViewportSize({ width: 1280, height: 844 });
  await modal.getByRole('button', { name: '客户回款', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.funds-source-highlight')).toContainText('browser-document');
  await page.getByRole('button', { name: '返回上一页', exact: true }).click();
  await page.locator('.funds-page-toolbar .dashboard-filter-btn').click();
  await expect(filters.getByLabel('开始日期', { exact: true })).toHaveValue(account.openingDate);
  await expect(filters.getByLabel('结束日期', { exact: true })).toHaveValue(account.openingDate);
  await filters.getByRole('button', { name: '确定', exact: true }).click();
  await expect(modal.getByRole('button', { name: '客户回款', exact: true })).toBeVisible();
});

test('account correction keeps original evidence and resumes exactly once after refresh', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const initial = (await api.request('/api/funds/accounts')).body;
  const original = initial.accounts.find((item: { openingBalanceMinor: number }) => item.openingBalanceMinor === 12025) ?? initial.accounts[0];
  const created = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'correction-target', version: initial.version, data: { name: 'Correction target', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: original.openingDate, openingBalanceMinor: 0, enabled: true, grants: [] } });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('tab', { name: '账户流水', exact: true }).click();
  await page.getByLabel('查看账户流水', { exact: true }).selectOption(original.id);
  await page.locator('.funds-page-content tbody tr').filter({ has: page.getByRole('cell', { name: '12.00', exact: true }) }).getByRole('button', { name: '更正收付账户', exact: true }).click();
  const modal = page.locator('.funds-account-modal');
  await modal.getByLabel('账户更正原因', { exact: true }).fill('Verified wrong account');
  await modal.getByLabel('更正账户1', { exact: true }).selectOption(created.body.result.account.id);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await modal.getByRole('button', { name: '确认账户更正', exact: true }).scrollIntoViewIfNeeded();
    await expect(modal.getByRole('button', { name: '确认账户更正', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`account-correction-${width}.png`), fullPage: true });
  }
  const commands: unknown[] = [];
  await page.route('**/api/funds/commands', async route => {
    if (route.request().postDataJSON().type !== 'funds.event.reallocate') return route.continue();
    commands.push(route.request().postDataJSON());
    if (commands.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  await modal.getByRole('button', { name: '确认账户更正', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重试原账户更正', exact: true })).toBeVisible();
  await expect(modal.getByLabel('账户更正原因', { exact: true })).toBeDisabled();
  await page.reload();
  await expect(modal.getByRole('button', { name: '重试原账户更正', exact: true })).toBeVisible();
  await modal.getByRole('button', { name: '重试原账户更正', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(commands).toHaveLength(2); expect(commands[0]).toEqual(commands[1]);
  const report = (await api.request(`/api/funds/ledger?accountId=${created.body.result.account.id}`)).body;
  expect(report).toMatchObject({ incomeMinor: 1200, closingMinor: 1200 });
  expect(report.entries).toHaveLength(1);
  const db = new DatabaseSync(api.database);
  try {
    const payload = JSON.parse(String(db.prepare('SELECT payload FROM app_state WHERE id = 1').get()!.payload));
    expect(payload.payments.find((payment: { id: string }) => payment.id === 'browser-history').amount).toBe(12);
    expect(payload.funds.events.filter((event: { type: string }) => event.type === 'accountReallocationReversal')).toHaveLength(1);
  } finally { db.close(); }
});

test('missing historical date and method require attestation and survive a lost response', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const accounts = (await api.request('/api/funds/accounts')).body.accounts;
  const account = accounts.find((item: { openingBalanceMinor: number }) => item.openingBalanceMinor === 12025) ?? accounts[0];
  const db = new DatabaseSync(api.database);
  try {
    const payload = JSON.parse(String(db.prepare('SELECT payload FROM app_state WHERE id = 1').get()!.payload));
    payload.payments.push({ id: 'missing-evidence', clientId: 'browser-client', docId: 'browser-document', amount: 1, paymentDate: '', method: '', attachments: [] });
    db.prepare('UPDATE app_state SET payload = ?, version = version + 1 WHERE id = 1').run(JSON.stringify(payload));
  } finally { db.close(); }
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  await page.getByRole('tab', { name: '资金核实', exact: true }).click();
  const modal = page.getByRole('tabpanel', { name: '资金核实', exact: true });
  await modal.getByRole('row').filter({ hasText: 'browser-document' }).getByRole('button', { name: '核实归属' }).click();
  await modal.getByLabel('核实实际日期', { exact: true }).fill(account.openingDate);
  await modal.getByLabel('核实收付方式', { exact: true }).selectOption(account.id);
  await modal.getByLabel('资金账户', { exact: true }).selectOption(account.id);
  await modal.getByLabel('分配金额（元）', { exact: true }).fill('1');
  await modal.getByRole('button', { name: '添加分配', exact: true }).click();
  await modal.getByPlaceholder('请填写核实依据；驳回时填写原因').fill('Verified against fixture bank evidence');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await modal.getByRole('button', { name: '确认核实', exact: true }).scrollIntoViewIfNeeded();
    await expect(modal.getByRole('button', { name: '确认核实', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`funds-evidence-${width}.png`), fullPage: true });
  }
  const commands: unknown[] = [];
  await page.route('**/api/funds/commands', async route => {
    commands.push(route.request().postDataJSON());
    if (commands.length === 1) { const response = await route.fetch(); expect(response.ok(), await response.text()).toBe(true); await route.abort('failed'); }
    else await route.continue();
  });
  await modal.getByRole('button', { name: '确认核实', exact: true }).click();
  await expect(modal.getByRole('button', { name: '重试原核实请求' })).toBeVisible();
  await page.route('**/api/funds/history', async route => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('tab', { name: '资金核实', exact: true })).toHaveAttribute('aria-selected', 'true');
  await modal.getByRole('button', { name: '重试原核实请求' }).click();
  await expect(modal.getByRole('button', { name: '重试原核实请求' })).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  const persisted = new DatabaseSync(api.database);
  try {
    const payload = JSON.parse(String(persisted.prepare('SELECT payload FROM app_state WHERE id = 1').get()!.payload));
    expect(payload.funds.events.filter((event: { sourceId?: string }) => event.sourceId === 'payment:missing-evidence')).toHaveLength(1);
    expect(payload.payments.find((payment: { id: string }) => payment.id === 'missing-evidence')).toMatchObject({ paymentDate: '', method: '' });
  } finally { persisted.close(); }
});

test('funds tabs show independent inline pages across desktop and mobile', async ({ page }) => {
  const fallbackAccount = { id: 'browser-cost-account', version: 1, name: '测试账户', kind: 'cash', ownership: 'corporate', custodian: 'Fixture', institution: '', last4: '', currency: 'CNY', enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 0, effectiveRights: ['view', 'export', 'transfer', 'post'], grants: [] };
  const accounts = (await api.request('/api/funds/accounts')).body.accounts ?? [];
  const account = accounts.find((item: { openingBalanceMinor: number }) => item.openingBalanceMinor === 12025) ?? accounts[0] ?? fallbackAccount;
  await page.route('**/api/funds/accounts', route => route.fulfill({ json: { version: 1, audit: [], accounts: [account, { ...account, id: 'browser-cost-account-2', name: '测试账户二' }] } }));
  await page.route('**/api/funds/ledger?*', route => route.fulfill({ json: { version: 1, from: '', to: null, openingMinor: 0, incomeMinor: 0, expenseMinor: 0, transferInMinor: 0, transferOutMinor: 0, reversalMinor: 0, netMinor: 0, closingMinor: 0, negativeBalance: false, entries: [] } }));
  await page.route('**/api/funds/history*', route => route.fulfill({ json: { version: 1, pending: [], excluded: [], verified: [], affectsBalances: false } }));
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '财务管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  for (const width of [1440, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('tablist', { name: '资金账户页面' }).getByRole('tab')).toHaveText(['资金核实', '账户流水', '转账记录', '账户管理', '账目审计']);
    for (const name of ['账户管理', '资金核实', '账户流水', '转账记录']) {
      const tab = page.getByRole('tab', { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      const addAccount = page.getByRole('button', { name: '新增账户', exact: true });
      if (name === '账户管理') {
        await expect(addAccount).toBeVisible();
        if (width === 1440) {
          const addBox = await addAccount.boundingBox();
          const tabBox = await tab.boundingBox();
          expect(addBox!.x).toBeGreaterThan(tabBox!.x + tabBox!.width);
          expect(Math.abs((addBox!.y + addBox!.height / 2) - (tabBox!.y + tabBox!.height / 2))).toBeLessThan(3);
        }
      } else await expect(addAccount).toHaveCount(0);
      const transfer = page.getByRole('button', { name: '内部转账', exact: true });
      if (name === '转账记录') {
        await expect(transfer).toBeVisible();
        if (width === 1440) {
          const actionBox = await transfer.boundingBox();
          const tabBox = await tab.boundingBox();
          expect(actionBox!.x).toBeGreaterThan(tabBox!.x + tabBox!.width);
          expect(Math.abs((actionBox!.y + actionBox!.height / 2) - (tabBox!.y + tabBox!.height / 2))).toBeLessThan(3);
        }
      } else await expect(transfer).toHaveCount(0);
      await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible();
      if (name === '资金核实') {
        await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
        await expect(page.locator('.funds-statistics-slot .funds-history-summary')).toContainText('非现金抵账');
        await expect(page.getByRole('tabpanel', { name, exact: true })).not.toContainText('非现金抵账');
      } else await expect(page.locator('.funds-history-summary')).toHaveCount(0);
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      if (name === '账户流水') {
        await page.getByLabel('查看账户流水', { exact: true }).selectOption('');
        await expect(page.getByRole('heading', { name: '账户流水 · 全部账户', exact: true })).toBeVisible();
        await expect(page.locator('.funds-ledger-summary')).toBeVisible();
        await page.getByLabel('查看账户流水', { exact: true }).selectOption(account.id);
        await expect(page.locator('.funds-ledger-summary')).toBeVisible();
      }
      await expect(page.getByRole('tablist', { name: '资金账户页面' })).toBeVisible();
      if (name === '资金核实' || name === '账户流水') {
        const statisticsBox = await page.locator('.funds-statistics-slot').boundingBox();
        const tabRowBox = await page.locator('.funds-tabs-row').boundingBox();
        expect(tabRowBox!.y + tabRowBox!.height).toBeLessThanOrEqual(statisticsBox!.y + 1);
      }
      await expect(page.locator('.funds-accounts .records-scroll-viewport').first()).toHaveCSS('border-top-width', '0px');
      await expect(page.locator('.funds-accounts .records-scroll-viewport').first()).toHaveCSS('margin-left', '0px');
      const search = page.getByLabel('搜索资金账户', { exact: true });
      await expect(search).toBeVisible();
      const searchBox = await search.boundingBox();
      const tabsBox = await page.getByRole('tablist', { name: '资金账户页面' }).boundingBox();
      expect(searchBox!.y + searchBox!.height).toBeLessThanOrEqual(tabsBox!.y);
      await search.fill('不存在的资金关键词');
      await expect(page.getByRole('tabpanel', { name, exact: true }).locator('tbody tr')).toHaveCount(0);
      await page.locator('.funds-page-toolbar').getByRole('button', { name: '清除筛选', exact: true }).click();
      await expect(search).toHaveValue('');
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
      await page.screenshot({ path: `test-results/funds-tabs-${name}-${width}.png`, fullPage: true });
    }
  }
});

test('borrowing chain: roster, lend, reconcile, revoke and export csv', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  await page.goto('http://127.0.0.1:5223');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await expect(sidebar).toBeVisible();
  const proofBytes = Buffer.from('89504e470d0a1a0a', 'hex');
  const uploadProof = (selector: string) => page.locator(selector).setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: proofBytes });
  const openFinancial = async () => {
    const financialNav = sidebar.getByRole('button', { name: '财务管理', exact: true });
    if ((await financialNav.getAttribute('aria-expanded')) !== 'true') await financialNav.click();
    await sidebar.getByRole('button', { name: '资金账户管理', exact: true }).click();
  };
  const openBorrowing = async () => {
    const companyNav = sidebar.getByRole('button', { name: '公司台账管理', exact: true });
    if ((await companyNav.getAttribute('aria-expanded')) !== 'true') await companyNav.click();
    await sidebar.getByRole('button', { name: '借款还款管理', exact: true }).click();
  };

  await openFinancial();
  await page.getByRole('tab', { name: '账户管理', exact: true }).click();
  await page.getByRole('button', { name: '新增账户', exact: true }).click();
  const accountModal = page.locator('.funds-account-modal');
  await accountModal.getByLabel('账户名称', { exact: true }).fill('借款测试账户');
  await accountModal.getByLabel('账户类别', { exact: true }).selectOption('cash');
  await accountModal.getByLabel('开户人或保管人', { exact: true }).fill('测试保管人');
  await accountModal.getByLabel('期初余额（元）', { exact: true }).fill('2000');
  await accountModal.getByRole('button', { name: '保存账户', exact: true }).click();
  await expect(accountModal).toHaveCount(0);

  await openBorrowing();
  const borrowing = page.getByRole('region', { name: '借款还款管理', exact: true });
  await expect(borrowing).toBeVisible();
  await expect(borrowing.getByRole('tab', { name: '借款还款记录', exact: true })).toHaveAttribute('aria-selected', 'true');
  await borrowing.getByRole('tab', { name: '借还人管理', exact: true }).click();
  await expect(borrowing.getByLabel('借出未收回金额')).toHaveCount(0);
  await expect(borrowing.getByRole('button', { name: '登记记录', exact: true })).toHaveCount(0);
  await expect(borrowing.getByRole('button', { name: '添加借还人', exact: true })).toBeVisible();
  await borrowing.getByRole('button', { name: '添加借还人', exact: true }).click();
  const borrowerModal = page.locator('.modal').filter({ hasText: '添加借还人' });
  await borrowerModal.getByLabel('姓名', { exact: true }).fill('E2E借款人');
  await borrowerModal.getByLabel('电话', { exact: true }).fill('13800000000');
  await borrowerModal.getByLabel('卡号', { exact: true }).fill('6222021234567890');
  await borrowerModal.getByRole('button', { name: /新增借还人/ }).click();
  await expect(borrowerModal).toHaveCount(0);
  await expect(borrowing.getByRole('list', { name: '借还人名册' }).getByText('E2E借款人', { exact: true })).toBeVisible();
  await borrowing.getByRole('tab', { name: '借款还款记录', exact: true }).click();
  await expect(borrowing.getByLabel('借出未收回金额')).toBeVisible();
  await expect(borrowing.getByRole('button', { name: '添加借还人', exact: true })).toHaveCount(0);
  await expect(borrowing.getByRole('button', { name: '登记记录', exact: true })).toBeVisible();

  await borrowing.getByRole('button', { name: '登记记录', exact: true }).click();
  const borrowModal = page.locator('.modal').filter({ hasText: '登记借款' });
  await borrowModal.locator('select').nth(1).selectOption({ label: 'E2E借款人' });
  await borrowModal.locator('input[type="number"]').fill('1000');
  await borrowModal.locator('select').nth(2).selectOption({ label: '借款测试账户' });
  await uploadProof('input[aria-label="借款凭证"]');
  await expect(borrowModal.locator('.borrowing-attachments a')).toBeVisible();
  await borrowModal.getByRole('button', { name: '保存', exact: true }).click();
  const ledgerRow = borrowing.getByRole('row').filter({ hasText: 'E2E借款人' });
  await expect(ledgerRow).toBeVisible();
  await expect(ledgerRow).toContainText('待核实');
  await expect(borrowing.getByLabel('借出未收回金额')).toHaveText('0.00 元');

  await openFinancial();
  const history = page.getByRole('region', { name: '资金核实', exact: true });
    const pendingRow = history.getByRole('row').filter({ hasText: 'E2E借款人' });
  await expect(pendingRow).toBeVisible();
  await pendingRow.getByRole('button', { name: '核实归属' }).click();
  const reconcileModal = page.locator('.funds-history-modal');
  await reconcileModal.getByLabel('核实收付方式').selectOption({ label: '借款测试账户' });
  await reconcileModal.getByPlaceholder('请填写核实依据；驳回时填写原因').fill('E2E 核实依据');
  await uploadProof('.funds-history-modal input[aria-label="上传核实凭证"]');
  await reconcileModal.getByRole('button', { name: '确认核实', exact: true }).click();
  await expect(pendingRow.getByRole('button', { name: '撤销核实' })).toBeVisible();

  await openBorrowing();
  await expect(borrowing.getByLabel('借出未收回金额')).toHaveText('1000.00 元');
  await expect(ledgerRow).toContainText('已核实');

  await openFinancial();
  await history.getByRole('row').filter({ hasText: 'E2E借款人' }).getByRole('button', { name: '撤销核实', exact: true }).click();
  const revokeModal = page.locator('.modal').filter({ hasText: '撤销核实' });
  await revokeModal.getByRole('button', { name: '确认撤销', exact: true }).click();
  await expect(history.getByRole('row').filter({ hasText: 'E2E借款人' }).getByRole('button', { name: '核实归属' })).toBeVisible();

  await openBorrowing();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(csv).toContain('"单据号","类型","借款人"');
  expect(csv).toContain('"E2E借款人"');
  await page.screenshot({ path: testInfo.outputPath('borrowing-chain.png'), fullPage: true });
});
