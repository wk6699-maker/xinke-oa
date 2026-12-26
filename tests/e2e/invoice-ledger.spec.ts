import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18878, { setupPayload(payload: { records: Array<{ invoiceRequirement?: string; invoiceSourceVersion?: number }> }) { payload.records[0].invoiceRequirement = 'required'; payload.records[0].invoiceSourceVersion = 1; } });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5218', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5218')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});
test('invoice registration, attachment persistence and mobile scrolling', async ({ page }) => {
  test.setTimeout(90000);
  const command = async (type: string, data: unknown) => {
    const response = await api.command({ type, data });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body.result;
  };
  const product = await command('product.save', { name: 'Invoice camera', specification: 'IPC-2026', unit: '台' });
  const supplier = await command('supplier.save', { name: 'Invoice supplier' });
  const draft = await command('document.save', { kind: 'purchase', date: '2026-11-16', supplierId: supplier.id, lines: [{ productId: product.id, quantity: '5', unitPrice: '100', invoiceStatus: 'vat1Special' }] });
  await command('document.confirm', { id: draft.id, version: draft.version });
  const dispatch = await command('document.save', { kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', date: '2026-11-17', lines: [{ productId: product.id, quantity: '1', invoiceStatus: 'vat3Special' }] });
  await command('document.confirm', { id: dispatch.id, version: dispatch.version });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5218');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const openGroup = async (name: string) => {
    const group = page.locator('.app-sidebar').getByRole('button', { name, exact: true });
    if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
  };
  await openGroup('公司台账管理');
  await page.locator('.app-sidebar').getByRole('button', { name: '发票台账管理', exact: true }).click();
  const categories = page.getByLabel('发票分类', { exact: true });
  await expect(categories.locator('option')).toHaveText(['全部发票分类', '客户开票', '采购收票', '1%普票', '1%专票', '3%普票', '3%专票', '6%专票', '9%专票', '13%专票']);
  await page.getByRole('tab', { name: '客户开票', exact: true }).click();
  const register = page.getByRole('button', { name: '登记开票', exact: true });
  await register.scrollIntoViewIfNeeded();
  await expect(register).toBeInViewport();
  const desktop = page.viewportSize()!;
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await register.scrollIntoViewIfNeeded();
    await expect(register).toBeInViewport();
    await page.getByRole('button', { name: '筛选', exact: true }).click();
    const bounds = await page.getByRole('dialog', { name: '筛选统计时间' }).boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await page.getByRole('dialog', { name: '筛选统计时间' }).getByRole('button', { name: '确定', exact: true }).click();
  }
  await page.screenshot({ path: 'test-results/invoice-register-action.png', fullPage: true });
  await page.setViewportSize(desktop);
  await register.click();
  const feeModal = page.locator('.modal');
  await expect(feeModal.getByLabel('发票号码')).toBeVisible();
  await feeModal.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('tab', { name: '采购收票', exact: true }).click();
  // 票 27：采购收票页签每行都有「查看」与「登记」两个按钮。
  await expect(page.locator('.invoice-document-table').getByRole('row').filter({ hasText: draft.id }).getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '登记', exact: true }).click();
  const modal = page.locator('.modal');
  const sourceId = draft.lines[0].id;
  await modal.getByLabel('发票日期').fill('2026-11-17');
  await modal.getByLabel('发票号码').fill('INV-2026');
  await modal.getByLabel('发票总金额').fill('300');
  await modal.getByLabel(`分配金额 ${sourceId}`).fill('300');
  await modal.getByLabel(`登记数量 ${sourceId}`).fill('3');
  await modal.locator('input[type=file]').setInputFiles({ name: 'invoice.txt', mimeType: 'text/plain', buffer: Buffer.from('invoice evidence') });
  await expect(modal.getByRole('link', { name: 'invoice.txt' })).toBeVisible();
  await modal.getByPlaceholder('请输入发票信息或开具公司名称').fill('发票信息：测试开具公司');
  const submittedOperations: string[] = [];
  await page.route('**/api/inventory/commands', async route => {
    const input = route.request().postDataJSON();
    if (input.type !== 'invoice.allocate') { await route.continue(); return; }
    expect(input.data.allocations[0].sourceId).toBe(sourceId);
    submittedOperations.push(input.operationId);
    if (submittedOperations.length === 1) {
      const saved = await route.fetch();
      expect(saved.ok()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal.getByRole('alert')).toBeVisible();
  await expect(modal.getByLabel('发票号码')).toHaveValue('INV-2026');
  await expect(modal.getByRole('button', { name: '保存登记' })).toBeEnabled();
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal).toHaveCount(0);
  expect(submittedOperations).toHaveLength(2);
  expect(submittedOperations[0]).toBe(submittedOperations[1]);
  await page.unroute('**/api/inventory/commands');
  const persisted = await api.request('/api/inventory');
  expect(persisted.body.invoiceModel.invoices).toHaveLength(1);
  expect(persisted.body.invoiceModel.allocations).toHaveLength(1);
  expect(persisted.body.invoiceModel.allocations[0].sourceId).toBe(sourceId);
  expect((await api.readPersistedPayload()).inventory.invoiceRegistry.audit).toHaveLength(1);
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  const statistics = page.locator('.invoice-statistics');
  await expect(statistics.locator('span')).toHaveText(['采购收票金额', '独立登记金额', '客户开票金额', '有效登记笔数', '库存剩余发票数量', '库存可用发票数量']);
  await expect(statistics.locator('strong').nth(4)).toHaveText('3 台');
  await expect(statistics.locator('strong').nth(5)).toHaveText('2 台');
  await expect(page.locator('.invoice-ledger')).toContainText('INV-2026');
  await page.reload();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  const attachment = page.getByRole('link', { name: 'invoice.txt' });
  await expect(attachment).toBeVisible();
  const response = await page.request.get(new URL((await attachment.getAttribute('href'))!, page.url()).href);
  expect(response.ok()).toBe(true);
  expect(await response.text()).toBe('invoice evidence');
  await page.getByRole('button', { name: '独立登记发票', exact: true }).click();
  await modal.getByLabel('登记类型').selectOption('dispatch');
  await expect(modal.getByLabel('开票公司', { exact: true })).toHaveCount(0);
  await modal.getByLabel('发票票种').selectOption('vat13Special');
  await modal.getByLabel('发票日期').fill('2026-11-17');
  await expect(modal.getByRole('button', { name: '新增客户名称' })).toHaveCount(0);
  await modal.getByRole('combobox', { name: '客户名称' }).fill('不存在的开票客户');
  await expect(modal.getByRole('button', { name: '新增客户名称' })).toBeVisible();
  await modal.getByRole('combobox', { name: '客户名称' }).fill('测试公司');
  await modal.getByRole('listbox', { name: '客户名称选择列表' }).getByRole('option').first().click();
  await expect(modal.getByRole('button', { name: '新增客户名称' })).toHaveCount(0);
  await modal.getByLabel('发票号码').fill('MANUAL-13');
  await modal.getByLabel('发票金额').fill('1130');
  await modal.getByPlaceholder('请输入发票信息或开具公司名称').fill('发票信息：测试开具公司');
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.invoice-statistics')).toContainText('1130.00');
  await expect(page.getByRole('tab', { name: '客户开票记录', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.invoice-ledger tbody')).not.toContainText('INV-2026');
  await page.reload();
  await page.getByRole('tab', { name: '客户开票记录', exact: true }).click();
  await expect(page.locator('.invoice-ledger tbody tr')).toHaveCount(1);
  await expect(page.locator('.invoice-ledger tbody')).toContainText('MANUAL-13');
  await expect(page.locator('.invoice-statistics')).toContainText('1130.00');
  await page.getByRole('button', { name: '独立登记发票', exact: true }).click();
  await modal.getByLabel('登记类型').selectOption('dispatch');
  await modal.getByLabel('登记类型').selectOption('purchase');
  await expect(modal.getByLabel('开票公司', { exact: true })).toHaveCount(0);
  await modal.getByLabel('发票票种').selectOption('vat1General');
  await modal.getByLabel('发票日期').fill('2026-11-17');
  await expect(modal.getByRole('button', { name: '新增上下游名称' })).toHaveCount(0);
  await modal.getByRole('combobox', { name: '上下游名称' }).fill('独立收票上下游');
  await modal.getByRole('button', { name: '新增上下游名称' }).click();
  await modal.getByLabel('联系人').fill('联系人');
  await modal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(modal.getByRole('combobox', { name: '上下游名称' })).toHaveValue('独立收票上下游');
  await modal.getByLabel('发票号码').fill('MANUAL-1');
  await modal.getByLabel('发票金额').fill('101');
  await modal.getByPlaceholder('请输入发票信息或开具公司名称').fill('发票信息：测试开具公司');
  await modal.getByRole('button', { name: '保存登记' }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '采购收票记录', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.invoice-ledger tbody')).not.toContainText('MANUAL-13');
  await page.getByLabel('发票分类', { exact: true }).selectOption('vat1General');
  await expect(page.locator('.invoice-ledger tbody')).toContainText('MANUAL-1');
  await expect(page.locator('.invoice-ledger tbody')).not.toContainText('MANUAL-13');
  await expect(page.locator('.invoice-statistics')).toContainText('101.00');
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0);
  await expect(statistics.locator('strong').nth(4)).toHaveText('3 台');
  await expect(statistics.locator('strong').nth(5)).toHaveText('2 台');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByLabel('开始日期', { exact: true }).fill('2026-11-18');
  await page.getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.locator('.invoice-ledger tbody')).toContainText('暂无记录');
  await expect(page.locator('.invoice-statistics')).toContainText('0.00');
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await page.reload();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(page.locator('.invoice-ledger tbody')).not.toContainText('MANUAL-13');
  // 票 40：历史记录操作列不再提供修改 / 作废 / 删除，只保留「查看」；作废改由接口触发，界面核对只读结果。
  const historyRow = page.locator('.invoice-ledger tbody tr').filter({ hasText: 'MANUAL-1' }).filter({ hasNotText: 'MANUAL-13' });
  await expect(historyRow.getByRole('button', { name: '修改', exact: true })).toHaveCount(0);
  await expect(historyRow.getByRole('button', { name: '作废', exact: true })).toHaveCount(0);
  const entry = (await api.request('/api/inventory')).body.invoiceEntries.find((item: { number: string }) => item.number === 'MANUAL-1');
  expect((await api.command({ type: 'invoice.void', data: { entryId: entry.id, reason: '测试作废独立记录' } })).status).toBe(200);
  await page.reload();
  await page.getByRole('tab', { name: '采购收票记录', exact: true }).click();
  await expect(page.locator('.invoice-ledger tbody')).toContainText('已作废');
  await historyRow.getByRole('button', { name: '查看', exact: true }).click();
  await expect(page.locator('.modal')).toContainText('发票详情');
  await expect(page.locator('.modal')).toContainText('已作废');
  await expect(page.locator('.modal')).toContainText('作废原因：测试作废独立记录');
  await expect(page.locator('.modal').locator('input, select, textarea')).toHaveCount(0);
  await expect(page.locator('.modal').getByRole('button', { name: '保存更正', exact: true })).toHaveCount(0);
  await page.locator('.modal').getByRole('button', { name: '关闭发票详情', exact: true }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await page.locator('.invoice-ledger .records-scroll-viewport').evaluate(element => { element.scrollLeft = 0; });
  await page.screenshot({ path: 'test-results/invoice-ledger-desktop.png', fullPage: true });
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const metrics = await statistics.locator(':scope > div').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, fits: element.scrollWidth <= element.clientWidth };
    }));
    expect(metrics).toHaveLength(6);
    expect(new Set(metrics.map(metric => metric.y)).size).toBe(3);
    expect(metrics.every(metric => metric.x >= 0 && metric.right <= width && metric.fits)).toBe(true);
    const scroll = page.locator('.invoice-ledger .records-scroll-viewport');
    expect(await scroll.evaluate(element => { element.scrollLeft = 150; return element.scrollLeft; })).toBeGreaterThan(0);
    await page.screenshot({ path: `test-results/invoice-ledger-mobile-${width}.png`, fullPage: true });
  }
  let missingNumberId = '';
  await page.route('**/api/inventory', async route => {
    const response = await route.fetch();
    const data = await response.json();
    const entry = data.invoiceEntries.find((item: { voidedAt?: string; kind?: string }) => !item.voidedAt && item.kind === 'purchase');
    missingNumberId = entry.id;
    entry.number = '';
    data.invoiceModel.issues = [{ entryId: entry.id, code: 'missingNumber' }];
    await route.fulfill({ response, json: data });
  });
  await page.reload();
  await page.getByText('待核实问题（1）', { exact: true }).click();
  await expect(page.locator('.invoice-verification')).toContainText('缺少发票号码');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/invoice-verification-mobile-${width}.png`, fullPage: true });
  }
  await page.getByRole('button', { name: '查看登记', exact: true }).click();
  await expect(page.getByLabel('搜索发票台账管理')).toHaveValue(missingNumberId);
  await expect(page.locator('.inventory-table-wrap tbody tr')).toHaveCount(1);
  await expect(page.getByRole('tab', { name: '采购收票记录', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.unroute('**/api/inventory');
  expect(errors).toEqual([]);
});
