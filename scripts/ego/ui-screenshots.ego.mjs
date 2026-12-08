/**
 * UI 基线截图（ego-browser 版）。
 *
 * 只做浏览器侧的事：注入会话 cookie、逐页截图。
 * 起 fixture API 与前端 dev server 交给调用方（scripts/ui-screenshots.mjs）。
 *
 * 入参（由运行器经 ENV 注入）：
 *   BASE_URL     前端地址，默认 http://127.0.0.1:5173
 *   TEST_COOKIE  fixture 下发的会话 cookie，形如 xinke_session=xxx
 *
 * 运行：node scripts/ego/run.mjs scripts/ego/ui-screenshots.ego.mjs
 */
const A = await import(`${PROJECT_ROOT}/scripts/ego/assert.mjs`);

const origin = ENV.BASE_URL || 'http://127.0.0.1:5173';
const outDir = `${PROJECT_ROOT}/docs/ui-baseline`;
const fs = await import('node:fs/promises');
await fs.mkdir(outDir, { recursive: true });

const task = await taskSpace('xinke-oa ui baseline');
const page = task.page('p1');

await A.run('UI 基线截图', async () => {
  await A.setViewport(page, 1440, 960);

  // 注入会话 cookie：ego 没有 context.addCookies，走 CDP。
  const cookie = ENV.TEST_COOKIE;
  A.assert(cookie, '缺少 TEST_COOKIE：需要 fixture 下发的会话 cookie');
  const [name, ...valueParts] = cookie.split('=');
  await page.cdp('Network.enable');
  await page.cdp('Network.setCookie', {
    name: name.trim(),
    value: valueParts.join('=').split(';')[0].trim(),
    domain: '127.0.0.1',
    path: '/',
  });

  await page.goto(origin, { timeout: 60000 });
  await A.waitFor(page, '仪表盘加载完成', () => document.body.innerText.length > 200, { timeout: 30000 });

  /** 等待「正在加载」消失后截图。 */
  async function shot(name) {
    await A.waitFor(
      page,
      `页面结束加载（${name}）`,
      () => !document.body.innerText.includes('正在加载'),
      { timeout: 30000, interval: 300 },
    );
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${outDir}/${name}.png` });
    const heading = await page.evaluate(() => {
      const node = document.querySelector('main h1, main .page-title, main h2');
      return node?.textContent?.trim() ?? '?';
    });
    console.log('shot', name, heading);
  }

  await shot('overview');

  // 侧边栏是三级按钮结构：先点分组，再点条目。
  const clickButton = async (pattern) => {
    await page.click(`loc=role:button[name*="${pattern}"]`, { timeout: 15000 });
  };

  await clickButton('财务管理');
  await clickButton('资金账户管理');
  await shot('funds-accounts');

  await clickButton('发票台账');
  await shot('invoice-ledger');

  await clickButton('进销存管理');
  await clickButton('库存管理');
  await shot('inventory');

  await clickButton('公司台账管理');
  await clickButton('借款还款管理');
  await shot('borrowing');
});

await task.finish({ keep: [] });
