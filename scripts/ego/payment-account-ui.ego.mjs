/**
 * 付款账户选择 UI 校验（ego-browser 版）。
 *
 * 原实现 scripts/check-payment-account-ui.mjs 依赖 Playwright 的 page.route 伪造整页 HTML；
 * 本脚本改用 scripts/ego/fixtures/payment-account-check.html 这个真实静态页，
 * 由 Vite dev server 提供，因此不再需要任何请求拦截。
 *
 * 校验三件事：
 * 1. 拆分付款区域在单选账户时不存在（旧的多账户分配 UI 已移除）；
 * 2. 桌面端三个字段同行、移动端三个字段纵向堆叠且不溢出 390px；
 * 3. 选中的账户收到全额，付款方式文本为「现金」。
 *
 * 运行：node scripts/ego/run.mjs scripts/ego/payment-account-ui.ego.mjs
 * 需要先起隔离前端：VITE_API_TARGET=<fixture> npx vite --port 5190
 */
const A = await import(`${PROJECT_ROOT}/scripts/ego/assert.mjs`);

const origin = ENV.PREVIEW_URL || 'http://127.0.0.1:5190';
const FIXTURE_PAGE = `${origin}/scripts/ego/fixtures/payment-account-check.html`;

const task = await taskSpace('xinke-oa payment account ui');
const page = task.page('p1');

await A.run('付款账户选择：布局与全额入账', async () => {
  const pageErrors = [];
  await page.cdp('Runtime.enable');

  await page.goto(FIXTURE_PAGE, { timeout: 30000 });
  // 列表先渲染出来，付款主字段要等弹窗打开后才存在。
  await A.waitFor(page, '成本列表渲染完成', () => !!document.querySelector('[aria-label="登记成本fixture-cost付款"]'), { timeout: 20000 });

  // 收集页面异常：原脚本用 page.on('pageerror')，这里读 CDP 事件。
  const drainErrors = async () => {
    const events = await page.events();
    for (const event of events ?? []) {
      if (event.method === 'Runtime.exceptionThrown') {
        const detail = event.params?.exceptionDetails;
        pageErrors.push(detail?.exception?.description ?? detail?.text ?? '未知页面异常');
      }
    }
  };

  // 打开付款弹窗
  await page.click('button[aria-label="登记成本fixture-cost付款"]', { timeout: 15000 });
  await A.waitFor(page, '付款弹窗出现', () => !!document.querySelector('.cost-payment-main-fields'), { timeout: 15000 });

  // 1) 选择单一银行账户后，不应出现拆分付款区域
  // PaymentAccountSelect 渲染原生 select 且带 aria-label，账户列表来自被 mock 的 /api/funds/accounts。
  const ACCOUNT_SELECT = 'select[aria-label="付款方式"]';
  await A.waitFor(page, '资金账户加载完成', () => {
    const select = document.querySelector('select[aria-label="付款方式"]');
    return !!select && [...select.options].some(option => option.value === 'bank-a');
  }, { timeout: 15000 });
  await page.selectOption(ACCOUNT_SELECT, 'bank-a');
  A.assertEqual(await A.countOf(page, '.cost-payment-splits'), 0, '单选账户时不应出现拆分付款区域');

  // 填入部分金额
  await page.fill('.cost-payment-main-fields input[type=number]', '60');

  // 2) 桌面端：三个字段同一行、自左向右排列
  await A.setViewport(page, 1440, 1000);
  const desktop = await page.evaluate(() => [...document.querySelectorAll('.cost-payment-main-fields > label')]
    .map(node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width }; }));
  A.assertEqual(desktop.length, 3, '付款主字段应为 3 个');
  const sameRow = desktop.every(box => Math.abs(box.y - desktop[0].y) < 2);
  A.assert(sameRow, `桌面端三个字段应同一行，实际 ${JSON.stringify(desktop)}`);
  A.assert(desktop[1].x > desktop[0].x && desktop[2].x > desktop[1].x, `桌面端字段应自左向右排列，实际 ${JSON.stringify(desktop)}`);

  await page.screenshot({ path: `${PROJECT_ROOT}/test-results/payment-account-desktop.png`, fullPage: true });

  // 3) 移动端：纵向堆叠且不溢出 390px
  await A.setViewport(page, 390, 844, { mobile: true });
  const mobile = await page.evaluate(() => [...document.querySelectorAll('.cost-payment-main-fields > label')]
    .map(node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right }; }));
  A.assert(mobile[1].y > mobile[0].y && mobile[2].y > mobile[1].y, `移动端字段应纵向堆叠，实际 ${JSON.stringify(mobile)}`);
  A.assert(mobile.every(box => box.x >= 0 && box.right <= 390), `移动端字段不应溢出 390px，实际 ${JSON.stringify(mobile)}`);

  await page.screenshot({ path: `${PROJECT_ROOT}/test-results/payment-account-mobile.png`, fullPage: true });
  await A.clearViewport(page);

  // 4) 上传凭证后切换到现金账户，确认全额入账
  const voucher = `${PROJECT_ROOT}/test-results/voucher.txt`;
  const fs = await import('node:fs/promises');
  await fs.mkdir(`${PROJECT_ROOT}/test-results`, { recursive: true });
  await fs.writeFile(voucher, 'fixture');
  await page.setInputFiles('input[type=file]', [voucher]);

  await page.selectOption(ACCOUNT_SELECT, 'cash-a');
  await page.click('button:has-text("确认付款")', { timeout: 15000 });

  const command = await A.waitFor(page, '付款命令已生成', () => window.fixtureCommand, { timeout: 15000 });
  A.assertDeepEqual(command.funds.splits, [{ accountId: 'cash-a', amountMinor: 6000 }], '选中的账户应收到全额');
  A.assertEqual(command.funds.method, '现金', '付款方式应为「现金」');

  await drainErrors();
  A.assertDeepEqual(pageErrors, [], `页面不应有运行时异常，实际 ${JSON.stringify(pageErrors)}`);

  console.log('校验通过：桌面/移动端布局、拆分 UI 已移除、选中账户收到全额（仅 mock 提交，未触达后端）。');
});

await task.finish({ keep: [] });
