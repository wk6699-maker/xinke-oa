/**
 * 拒收凭证的红色文本在真实表格层叠下保持红色（ego-browser 版）。
 *
 * 原实现是 Vitest 用例，用 `playwright` 的 chromium + renderToStaticMarkup + setContent 算 computed style。
 * 本脚本改用 ego-browser 打开 scripts/ego/fixtures/rejected-styles.html：
 * 页面里渲染的是同一个 PaymentRecordRow 组件，8 个样式文件按原顺序加载。
 *
 * 之所以仍需要真实浏览器：这条断言验的是 CSS 层叠结果，jsdom 不做层叠计算。
 *
 * 运行：node scripts/ego/run.mjs scripts/ego/payment-rejected-styles.ego.mjs
 * 需要先起隔离前端：npx vite --port 5190
 */
const A = await import(`${PROJECT_ROOT}/scripts/ego/assert.mjs`);

const REJECTED_RED = 'rgb(220, 38, 38)';
const origin = ENV.PREVIEW_URL || 'http://127.0.0.1:5190';

const task = await taskSpace('xinke-oa rejected styles');
const page = task.page('p1');

await A.run('拒收凭证文本保持红色', async () => {
  await page.goto(`${origin}/scripts/ego/fixtures/rejected-styles.html`, { timeout: 30000 });
  await A.waitFor(page, '拒收行渲染完成', () => !!document.querySelector('.payment-rejected-row'), { timeout: 20000 });

  const items = await page.evaluate(() => {
    const row = document.querySelector('.payment-rejected-row');
    if (!row) return null;
    return [...row.querySelectorAll('strong, small, span, a, button:not(:disabled)')]
      .map((item) => ({ text: (item.textContent ?? '').trim(), color: getComputedStyle(item).color }));
  });

  A.assert(items, '未找到 .payment-rejected-row：组件未渲染出拒收状态');
  A.assert(items.length > 5, `应检查超过 5 个元素，实际 ${items.length}`);

  const wrong = items.filter((item) => item.color !== REJECTED_RED);
  A.assertDeepEqual(wrong, [], `以下元素未保持红色 ${REJECTED_RED}`);

  console.log(`已校验 ${items.length} 个元素，全部为 ${REJECTED_RED}`);
});

await task.finish({ keep: [] });
