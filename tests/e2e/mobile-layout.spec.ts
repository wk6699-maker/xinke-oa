import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { readFile } from 'node:fs/promises';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeAll(async () => {
  api = await inventoryFixture(18859);
  const state = (await api.request('/api/state')).body;
  state.payload.records[0].note = '设备安装,"调试"\n完成';
  state.payload.reimbursers = ['测试报销人'];
  state.payload.costTypes = ['硬件成本'];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  await api.request('/api/inventory/commands', { type: 'product.save', data: { code: '0001', name: '室外高清网络摄像机', specification: 'DS-2CD3347WDV3-L', category: '', unit: '台', precision: 0, enabled: true, serialized: false, purchasePrice: 120, salePrice: 200, warning: 1 } });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5303', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5303')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function layoutIssues(page: Page) {
  return page.evaluate(() => {
    const issues: string[] = [];
    const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const inScrollArea = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
      }
      return false;
    };
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('页面横向溢出');
    const controls = Array.from(document.querySelectorAll('main input:not([type="hidden"]):not([type="file"]), main select, main button, [role="dialog"] input:not([type="hidden"]):not([type="file"]), [role="dialog"] select, [role="dialog"] button, .modal input:not([type="hidden"]):not([type="file"]), .modal select, .modal button'));
    for (const el of controls) {
      if (!visible(el) || inScrollArea(el)) continue;
      const r = el.getBoundingClientRect();
      const name = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent?.trim().slice(0, 30) || el.tagName;
      if (r.left < -1 || r.right > innerWidth + 1) issues.push(`控件越界: ${name} (${Math.round(r.left)}, ${Math.round(r.right)})`);
    }
    for (const group of document.querySelectorAll('.panel-head, .profit-filter-bar, .company-expense-filter-bar, .directory-filter-head, .inventory-toolbar, .form-grid, .inventory-form')) {
      const items = Array.from(group.querySelectorAll('input:not([type="checkbox"]):not([type="file"]), select, button')).filter(visible);
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (a.contains(b) || b.contains(a) || inScrollArea(a) || inScrollArea(b)) continue;
        const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
        if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 3 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 3) issues.push(`控件重叠: ${a.getAttribute('aria-label') || a.textContent?.trim().slice(0, 15)} / ${b.getAttribute('aria-label') || b.textContent?.trim().slice(0, 15)}`);
      }
    }
    return [...new Set(issues)];
  });
}

test('手机商品、损益、库存流水工具栏不挤压标题和搜索', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('http://127.0.0.1:5303');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  for (const inventoryView of ['products', 'profitLoss', 'movements']) {
    await page.getByRole('button', { name: '打开菜单', exact: true }).click();
    const group = page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true });
    if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
    await page.locator('.app-sidebar').getByRole('button', { name: ({ products: '商品管理', profitLoss: '库存损益', movements: '库存流水' })[inventoryView], exact: true }).evaluate((el: HTMLElement) => el.click());
    // 工具栏已从顶栏下移到页面内的 supplier-accounting-header。
    const search = page.locator('.supplier-accounting-header .search-wrap');
    await expect(search).toBeVisible();
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => search.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(180);
      const title = page.locator('.topbar h2');
      expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await layoutIssues(page)).toEqual([]);
    }
    await page.screenshot({ path: testInfo.outputPath(`${inventoryView}-mobile.png`), fullPage: true });
  }
  await page.getByRole('button', { name: '打开菜单', exact: true }).click();
  const ledger = page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true });
  if (await ledger.getAttribute('aria-expanded') !== 'true') await ledger.click();
  // 票 06：「工资管理」不再是侧栏一级项，改走台账组的「公司费用管理」→「工资管理」页签。
  await page.locator('.app-sidebar').getByRole('button', { name: '公司费用管理', exact: true }).evaluate((el: HTMLElement) => el.click());
  await page.getByRole('tab', { name: '工资管理', exact: true }).click();
  await expect(page.locator('.payroll-toolbar')).toBeVisible();
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await layoutIssues(page)).toEqual([]);
    expect(await page.locator('.payroll-toolbar').evaluate(el => el.getBoundingClientRect().height)).toBeLessThan(350);
  }
  await page.screenshot({ path: testInfo.outputPath('payroll-mobile.png'), fullPage: true });
});

test('其他板块手机布局巡检', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto('http://127.0.0.1:5303');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  const reports: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const pages: [string, string][] = [
    ['', '总览'], ['', '客户管理'], ['', '权限管理'],
    ...['客户收款提醒', '客户利润分析', '供应商往来统计'].map(label => ['总览', label] as [string, string]),
    // 票 06 收口后的侧栏全集：财务组五项（退款管理是票 04 合并后的单项），台账组三项。
    ...['资金账户管理', '退款管理', '借款还款管理', '供应商采购结算', '客户零星付款管理'].map(label => ['财务管理', label] as [string, string]),
    ...['发票台账管理', '公司费用管理', '公司信息管理'].map(label => ['公司台账管理', label] as [string, string]),
    ...['商品管理', '供应商', '采购入库', '商品出库', '退货管理', '库存管理', '库存损益', '库存流水', '期初与盘点'].map(label => ['进销存管理', label] as [string, string]),
  ];
  for (const [groupName, label] of pages) {
    await page.getByRole('button', { name: '打开菜单', exact: true }).click();
    const sidebar = page.locator('.app-sidebar');
    if (groupName) {
      const group = sidebar.getByRole('button', { name: groupName, exact: true });
      if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
    }
    await sidebar.getByRole('button', { name: label, exact: true }).evaluate((el: HTMLElement) => el.click());
    await expect(sidebar.getByRole('button', { name: label, exact: true })).toHaveClass(/active/);
    await expect(page.locator('main')).not.toBeEmpty();
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(100);
      reports.push(...(await layoutIssues(page)).map(issue => `${label} ${width}: ${issue}`));
      if (label === '权限管理') {
        const title = page.locator('.audit-log h3');
        expect(await title.evaluate(el => el.getBoundingClientRect().height), `系统操作日志标题 ${width}`).toBeLessThan(35);
      }
    }
    await page.screenshot({ path: testInfo.outputPath(`${label}.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
  expect(reports).toEqual([]);
});

test('手机采购明细底部滑块支持触摸拖动', async ({ page }) => {
  test.setTimeout(60_000);
  const product = (await api.command({ type: 'product.save', data: { name: '滑动验收商品', unit: '台' } })).body.result;
  const supplier = (await api.command({ type: 'supplier.save', data: { name: '滑动验收供应商' } })).body.result;
  const draft = (await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.id, date: '2026-10-27', lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } })).body.result;
  await page.goto('http://127.0.0.1:5303');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.getByRole('button', { name: '打开菜单', exact: true }).click();
  const sidebar = page.locator('.app-sidebar');
  const inventory = sidebar.getByRole('button', { name: '进销存管理', exact: true });
  if (await inventory.getAttribute('aria-expanded') !== 'true') await inventory.click();
  const purchase = sidebar.getByRole('button', { name: '采购入库', exact: true });
  await purchase.evaluate((el: HTMLElement) => el.click());
  await expect(purchase).toHaveClass(/active/);
  await expect(page.locator('.inventory-page')).toBeVisible();
  for (const [index, scope] of [page.locator('.inventory-page'), page.getByRole('dialog', { name: '单据详情' })].entries()) {
  if (index === 1) {
    await page.getByRole('row').filter({ hasText: draft.id }).getByRole('button', { name: '详情', exact: true }).click();
  }
  const table = scope.locator('.inventory-table-wrap').first();
  const scrollbar = scope.getByRole('scrollbar').first();
  await expect(scrollbar).toBeVisible();
  await scrollbar.scrollIntoViewIfNeeded();
  const box = (await scrollbar.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y }] });
  for (const offset of [40, 60, 80, 100]) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + offset, y }] });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await session.detach();
  }
});

test('日常费用和公司信息底部滑块可双向触摸拖动', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  await page.goto('http://127.0.0.1:5303', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  for (const active of ['dailyExpenses', 'companyInfo']) {
    await page.getByRole('button', { name: '打开菜单', exact: true }).click();
    const ledger = page.locator('.app-sidebar').getByRole('button', { name: '公司台账管理', exact: true });
    if (await ledger.getAttribute('aria-expanded') !== 'true') {
      await ledger.click();
      await page.getByRole('button', { name: '打开菜单', exact: true }).click();
    }
    // 票 06：日常费用不再是独立页，改走台账组的「公司费用管理」→「日常费用」页签。
    if (active === 'dailyExpenses') {
      await page.locator('.app-sidebar').getByRole('button', { name: '公司费用管理', exact: true }).click();
      await page.getByRole('tab', { name: '日常费用', exact: true }).click();
    } else {
      await page.locator('.app-sidebar').getByRole('button', { name: '公司信息管理', exact: true }).click();
    }
    const table = page.locator(active === 'dailyExpenses' ? '.daily-expenses-table' : '.company-info-table');
    await expect(table).toBeVisible();
    expect(await table.evaluate(el => getComputedStyle(el).overflowX)).toMatch(/^(auto|scroll)$/);
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await table.evaluate(el => { el.scrollLeft = 0; });
      const scrollbar = table.locator('..').getByRole('scrollbar');
      await scrollbar.scrollIntoViewIfNeeded();
      const box = (await scrollbar.boundingBox())!;
      const session = await page.context().newCDPSession(page);
      const drag = async (offsets: number[]) => {
        const y = box.y + box.height / 2;
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + offsets[0], y }] });
        for (const offset of offsets.slice(1)) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + offset, y }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      try {
        await drag([20, 40, 60, 80, 100]);
        await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
        await drag([100, 80, 60, 40, 20]);
        await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeLessThan(2);
      } finally { await session.detach(); }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath(`${active}-scroll.png`), fullPage: true });
  }
});

test('其他板块底部滑块支持触摸拖动', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('http://127.0.0.1:5303');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  const routes = [
    { active: 'financial', financialView: 'customerPayments', selector: '.unpaid-cost-table' },
    { active: 'clients', selectedId: 'client', recordTab: 'info', selector: '.customer-info-list' },
    { active: 'dailyExpenses', selector: '.daily-expenses-table' },
    { active: 'companyInfo', selector: '.company-info-table' },
    { active: 'users', selector: '.users-table' },
    { active: 'users', selector: '.audit-table' },
    { active: 'financial', financialView: 'suppliers', selector: '[aria-label="供应商往来统计"] .inventory-table-wrap' },
    { active: 'inventory', inventoryView: 'products', selector: '.inventory-import-preview' },
  ];
  for (const route of routes) await test.step(route.selector, async () => {
    await page.getByRole('button', { name: '打开菜单', exact: true }).click();
    const sidebar = page.locator('.app-sidebar');
    const groupName = route.active === 'financial' ? (route.financialView === 'suppliers' ? '总览' : '财务管理')
      : route.active === 'inventory' ? '进销存管理'
      : ['dailyExpenses', 'companyInfo'].includes(route.active) ? '公司台账管理' : '';
    if (groupName) {
      const group = sidebar.getByRole('button', { name: groupName, exact: true });
      if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
    }
    const label = route.active === 'financial' ? route.financialView === 'customerPayments' ? '客户零星付款管理' : '供应商往来统计'
      : route.active === 'inventory' ? '商品管理'
      : route.active === 'clients' ? '客户管理'
      : route.active === 'dailyExpenses' ? '公司费用管理'
      : route.active === 'companyInfo' ? '公司信息管理' : '权限管理';
    const destination = sidebar.getByRole('button', { name: label, exact: true });
    await destination.evaluate((el: HTMLElement) => el.click());
    await expect(destination).toHaveClass(/active/);
    // 票 06：日常费用管理并入「公司费用管理」，进来后切到日常费用页签。
    if (route.active === 'dailyExpenses') await page.getByRole('tab', { name: '日常费用', exact: true }).click();
    if (route.recordTab) {
      const recent = page.locator('.latest-clients-panel');
      const toggle = recent.locator('.panel-collapse-head');
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
      await recent.getByRole('button', { name: /测试公司/ }).click();
    }
    const collapsed = page.locator('main .panel-collapse-head[aria-expanded="false"]:visible');
    while (await collapsed.count()) await collapsed.first().click();
    if (route.recordTab) await page.getByRole('button', { name: '运维资料', exact: true }).click();
    if (route.selector === '.inventory-import-preview') {
      await page.getByRole('button', { name: 'Excel导入', exact: true }).click();
      const { default: ExcelJS } = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('商品');
      sheet.addRow(['分类', '商品名称', '型号', '单位', '采购价', '批发价', '销售价', '库存预警', '启用序列号']);
      sheet.addRow(['安防设备', '手机滑动检查摄像机', 'DS-2CD3347WDV3-L', '台', 100, 150, 200, 1, '否']);
      await page.getByLabel('商品Excel文件').setInputFiles({ name: 'scroll-check.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
    }
    const table = page.locator(route.selector).first();
    await expect(table).toBeVisible();
    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await table.evaluate(el => { el.scrollLeft = 0; });
      expect(await table.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
      const scrollbar = table.locator('..').getByRole('scrollbar');
      await expect(scrollbar).toBeVisible();
      await scrollbar.scrollIntoViewIfNeeded();
      const box = (await scrollbar.boundingBox())!;
      const session = await page.context().newCDPSession(page);
      try {
        const y = box.y + box.height / 2;
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y }] });
        for (const offset of [40, 60, 80, 100]) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + offset, y }] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
      } finally { await session.detach(); }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath(`${route.selector.replace(/[^a-z-]/gi, '')}.png`), fullPage: true });
  });
});

test('手机端主要页面和新增弹窗布局检查', async ({ browser, page: firstPage }, testInfo) => {
  test.setTimeout(180_000);
  let page = firstPage;
  const login = async (target: Page) => {
    await target.goto('http://127.0.0.1:5303');
    await target.getByLabel(/用户名|账号/).fill('admin');
    await target.locator('input[autocomplete="current-password"]').fill(api.password);
    await target.getByRole('button', { name: '进入工作台' }).click();
    await expect(target.locator('.topbar')).toBeVisible();
  };
  await login(page);
  const reports: Record<string, string[]> = {};
  const routes = [
    { name: 'dashboard', active: 'dashboard' },
    { name: 'clients', active: 'clients' },
    { name: 'profit', active: 'financial', financialView: 'profit' },
    { name: 'customer-payments', active: 'financial', financialView: 'customerPayments' },
    ...['fee', 'payment', 'cost', 'info'].map(recordTab => ({ name: `client-${recordTab}`, active: 'clients', selectedId: 'client', recordTab })),
    ...['dailyExpenses', 'companyInfo', 'users'].map(active => ({ name: active, active })),
    ...['summary', 'products', 'suppliers', 'purchase', 'dispatch', 'returns', 'stock', 'movements', 'manage', 'drafts', 'profitLoss'].map(inventoryView => ({ name: `inventory-${inventoryView}`, active: 'inventory', inventoryView })),
  ];
  const inspect = async (name: string) => {
    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      const issues = await layoutIssues(page);
      if (issues.length) reports[`${name}-${width}`] = issues;
      if (width === 390) await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
    }
  };
  for (let index = 0; index < routes.length; index++) {
    // dev server 每次 reload 发 ~229 个模块请求；连续 22 次 reload 会顶到 Chromium
    // 的资源上限（第 10 次起 20+ 模块 net::ERR_INSUFFICIENT_RESOURCES，页面白屏，
    // topbar 永不出现——放大超时救不了）。每 5 次换新 context 重置累积。
    if (index > 0 && index % 5 === 0) {
      const storage = await page.context().storageState();
      await page.context().close();
      page = await (await browser.newContext({ storageState: storage, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
      await page.goto('http://127.0.0.1:5303');
      await expect(page.locator('.topbar')).toBeVisible();
    }
    const route = routes[index];
    await page.evaluate(state => {
      sessionStorage.removeItem('yunqiao-page-history-v1');
      history.replaceState({}, '');
      localStorage.setItem('yunqiao-ledger-navigation-v1', JSON.stringify({ selectedId: '', recordTab: 'fee', ...state }));
      if ('financialView' in state) localStorage.setItem('yunqiao-financial-view', String(state.financialView));
    }, route);
    await page.reload();
    // 根因不是这个超时不够：dev server 每次 reload 约 229 个模块请求，连续 reload 累积会
    // 耗尽 Chromium 资源、页面白屏（net::ERR_INSUFFICIENT_RESOURCES），此时放大到 15s 也救不了。
    // 修法是每 5 次换新 context（见循环开头）；单次首屏实测 1.5–2.5s，默认 5s 足够。
    await expect(page.locator('.topbar')).toBeVisible();
    if (route.active === 'financial') {
      await expect(page.locator('.topbar h2')).toHaveText(route.name === 'profit' ? '客户利润分析' : '客户零星付款管理');
    }
    if (route.name.startsWith('client-')) {
      const tabs: Record<string, string> = { 'client-fee': '费用明细', 'client-payment': '回款明细', 'client-cost': '成本明细', 'client-info': '运维资料' };
      await page.getByRole('button', { name: tabs[route.name], exact: true }).click();
    }
    if (route.active === 'inventory') await expect(page.locator('.inventory-page')).toBeVisible();
    await inspect(route.name);
    if (['client-fee', 'client-payment', 'client-cost'].includes(route.name)) {
      const table = page.locator('.records-table').first();
      await expect(table).toBeVisible();
      // ≤760px 横向滚动；≥761px 由 record-attachments.css 的 minmax(0,…) 压缩列宽，不滚动。
      for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      const geometry = await table.evaluate(el => ({ overflow: getComputedStyle(el).overflowX, width: el.clientWidth, content: el.scrollWidth }));
      expect(geometry.content, `${route.name} @${width}px`).toBeGreaterThan(geometry.width);
      expect(geometry.overflow).toMatch(/^(auto|scroll)$/);
      await table.scrollIntoViewIfNeeded();
      const box = (await table.boundingBox())!;
      const session = await page.context().newCDPSession(page);
      const y = Math.min(box.y + 20, 780);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y }] });
      for (const x of [260, 220, 180, 140, 100, 60]) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
      await session.detach();
      await table.evaluate(el => { el.scrollLeft = 0; });
      }
      await page.setViewportSize({ width: 430, height: 844 });
      await page.setViewportSize({ width: 390, height: 844 });
      const scrollbar = page.getByRole('scrollbar', { name: '明细表横向滚动' }).first();
      await expect(scrollbar).toBeVisible();
      await scrollbar.scrollIntoViewIfNeeded();
      await table.evaluate(el => { el.scrollLeft = 0; });
      const scrollTrack = (await scrollbar.boundingBox())!;
      const dragY = scrollTrack.y + scrollTrack.height / 2;
      await page.mouse.move(scrollTrack.x + 20, dragY);
      await page.mouse.down();
      for (const x of [scrollTrack.x + 40, scrollTrack.x + 60, scrollTrack.x + 80, scrollTrack.x + 100]) {
        await page.mouse.move(x, dragY);
      }
      await page.mouse.up();
      await expect.poll(() => table.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    }
    if (route.name === 'profit') {
      const collapsed = page.locator('main .panel-collapse-head[aria-expanded="false"]:visible');
      while (await collapsed.count()) await collapsed.first().click();
      await inspect('clients-expanded');
      await expect(page.locator('.profit-analysis-note')).toContainText('设备安装,"调试"');
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出 CSV', exact: true }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^客户利润分析-.*\.csv$/);
      const csv = await readFile((await download.path())!, 'utf8');
      expect(csv).toContain('"备注"');
      expect(csv).toContain('"设备安装,""调试""\n完成"');
      expect(csv).toContain('"1000.00"');
      await page.getByRole('searchbox', { name: '搜索利润分析' }).fill('不存在的客户');
      // ToolbarExport 在 canExport=false 时整颗按钮不渲染，而非置灰。
      await expect(page.getByRole('button', { name: '导出 CSV', exact: true, includeHidden: true })).toHaveCount(0);
      await page.getByRole('searchbox', { name: '搜索利润分析' }).fill('');
    }
    const commands: Record<string, string[]> = {
      clients: ['添加客户'], dailyExpenses: ['添加日常费用'], companyInfo: ['添加信息记录'], users: ['添加成员', '角色权限'],
      'client-fee': ['增加费用', '业务经理管理', '费用类型'], 'client-payment': ['添加回款'], 'client-cost': ['添加成本', '供应商管理'], 'client-info': ['添加运维资料'],
      'inventory-products': ['新增商品', '分类管理', 'Excel导入'], 'inventory-suppliers': ['新增供应商'],
      'inventory-purchase': ['采购入库'], 'inventory-dispatch': ['商品出库'],
      'inventory-returns': ['客户退货', '供应商退货'],
      'inventory-manage': ['期初库存', '盘点', '维修', '报废'],
    };
    for (const name of commands[route.name] || []) {
      const button = page.locator('main').getByRole('button', { name, exact: true }).first();
      if (!await button.count()) continue;
      await button.click();
      const modal = page.locator('.modal:visible, .inventory-dialog:visible').last();
      await expect(modal).toBeVisible();
      if (route.name === 'client-cost' && name === '添加成本') {
        const paymentStatus = modal.getByLabel('付款状态', { exact: true });
        await expect(paymentStatus).toHaveValue('unpaid');
        await paymentStatus.selectOption('paid');
        await expect(paymentStatus).toHaveValue('paid');
        await modal.getByLabel('成本费用（元）', { exact: true }).fill('20');
        await modal.getByPlaceholder('填写成本费用说明').fill('未付款免附件测试');
        await modal.getByRole('button', { name: '保存成本费用', exact: true }).click();
        await expect(page.locator('.toast')).toContainText('请先添加至少一个附件作为成本凭证');
        await expect(modal).toBeVisible();
        await paymentStatus.selectOption('unpaid');
        await expect(paymentStatus).toHaveValue('unpaid');
        await modal.getByRole('button', { name: '保存成本费用', exact: true }).click();
        await expect(modal).not.toBeVisible();
        await expect.poll(async () => {
          const state = (await api.request('/api/state')).body;
          return state.payload.costs.some((cost: { note: string; paymentStatus?: string; attachments?: unknown[] }) => cost.note === '未付款免附件测试' && cost.paymentStatus === 'unpaid' && !cost.attachments?.length);
        }).toBe(true);
        continue;
      }
      await modal.getByRole('button', { name: '关闭', exact: true }).click({ trial: true });
      await inspect(`${route.name}-${name}`);
      const close = modal.getByRole('button', { name: /^(关闭|取消|完成)$/ }).last();
      await close.click();
      await expect(modal).not.toBeVisible();
    }
  }
  await testInfo.attach('layout-issues.json', { body: JSON.stringify(reports, null, 2), contentType: 'application/json' });
  expect(reports).toEqual({});
});
