/**
 * ego-browser 脚本的断言与等待辅助。
 *
 * ego-browser 没有 expect()、没有 locator 自动重试、没有测试报告，
 * 所以这些能力在这里补齐：断言失败抛错并由运行器转成非零退出码。
 */

/** 断言失败：区别于普通异常，便于脚本统一处理。 */
export class AssertionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AssertionError';
  }
}

function fail(message) {
  throw new AssertionError(message);
}

function show(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function assert(condition, message) {
  if (!condition) fail(message);
}

export function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    fail(`${message}\n  期望: ${show(expected)}\n  实际: ${show(actual)}`);
  }
}

export function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    fail(`${message}\n  期望: ${b}\n  实际: ${a}`);
  }
}

export function assertMatch(actual, pattern, message) {
  const ok = pattern instanceof RegExp ? pattern.test(actual ?? '') : String(actual ?? '').includes(pattern);
  if (!ok) fail(`${message}\n  期望匹配: ${pattern}\n  实际: ${show(actual)}`);
}

/** 等待页面条件成立；超时则失败。替代 Playwright 的自动重试断言。 */
export async function waitFor(page, description, predicate, { timeout = 5000, interval = 100, arg } = {}) {
  if (arg !== undefined) {
    // page.evaluate 的参数必须是纯 JSON 值：正则、函数、Map 等都会在 ego 侧直接报错。
    try {
      JSON.stringify(arg);
    } catch {
      fail(`waitFor 的 arg 必须是可 JSON 序列化的值（收到 ${Object.prototype.toString.call(arg)}）`);
    }
  }
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    // ego 的 evaluate 拒绝显式 undefined 实参：无参数时必须省略第二个实参。
    last = arg === undefined ? await page.evaluate(predicate) : await page.evaluate(predicate, arg);
    if (last) return last;
    await page.waitForTimeout(interval);
  }
  fail(`等待超时（${timeout}ms）：${description}\n  最后一次结果: ${show(last)}`);
}

/**
 * 等待「任一」匹配 selector 的元素文本命中 expected。
 * 用 any 而非 first：业务页里同一个 selector 常同时命中图标按钮和文字按钮，
 * 只检查首个匹配会产生与预期相反的假阴性。
 */
export async function waitForSelectorText(page, selector, expected, { timeout = 5000 } = {}) {
  const isPattern = expected instanceof RegExp;
  return waitFor(
    page,
    `${selector} 中任一元素文本匹配 ${show(expected)}`,
    ({ selector, expected, isPattern }) => {
      const nodes = [...document.querySelectorAll(selector)];
      return nodes.some((node) => {
        const text = (node.textContent ?? '').trim();
        return isPattern ? new RegExp(expected).test(text) : text.includes(expected);
      });
    },
    { timeout, arg: { selector, expected: String(expected), isPattern } },
  );
}

/** 元素是否可见（有尺寸且未被 display/visibility 隐藏）。 */
export async function isVisible(page, selector) {
  return page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return false;
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  }, selector);
}

/** 读取首个匹配元素的文本，缺失返回 null。 */
export async function textOf(page, selector) {
  return page.evaluate((selector) => document.querySelector(selector)?.textContent?.trim() ?? null, selector);
}

/** 读取所有匹配元素的文本数组；用于「有多个同类元素」的断言。 */
export async function textsOf(page, selector) {
  return page.evaluate((selector) => [...document.querySelectorAll(selector)].map((node) => (node.textContent ?? '').trim()), selector);
}

/** 统计匹配元素个数。 */
export async function countOf(page, selector) {
  return page.evaluate((selector) => document.querySelectorAll(selector).length, selector);
}

/** 设置视口；ego-browser 没有 setViewportSize，走 CDP。 */
export async function setViewport(page, width, height, { mobile = false } = {}) {
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });
}

/** 清除视口覆盖，恢复真实窗口尺寸。 */
export async function clearViewport(page) {
  await page.cdp('Emulation.clearDeviceMetricsOverride');
}

/** 收集页面运行时错误；替代 Playwright 的 page.on("pageerror")。 */
export async function collectPageErrors(page) {
  const errors = [];
  // ego 把 CDP 事件缓冲在 page.events() 里，需要主动读取。
  const drain = async () => {
    const events = await page.events();
    for (const event of events ?? []) {
      if (event.method === 'Runtime.exceptionThrown') {
        const detail = event.params?.exceptionDetails;
        errors.push(detail?.exception?.description ?? detail?.text ?? '未知页面异常');
      }
    }
  };
  await page.cdp('Runtime.enable');
  return { errors, drain };
}

/**
 * 请求 mock：替代 Playwright 的 page.route()。
 *
 * 两条必须遵守的用法约束（都是实测出来的，违反会直接死锁或静默失效）：
 *
 * 1. 触发被拦截请求时，不要在 page.evaluate 里 await 它。
 *    放行请求依赖本模块在 Node 侧轮询 page.events()，而 page.evaluate 会阻塞 Node 侧执行，
 *    于是页面等放行、脚本等 evaluate，双方互等到 15s 超时。
 *    正确做法：evaluate 里发起 fetch 后立刻返回，再用 waitFor 轮询结果。
 *
 * 2. 拦截是异步轮询（50ms），不保证先于页面读取生效。
 *    对「页面加载即发起」的请求，应在 page.goto 之前装好拦截。
 *
 * routes: [{ pattern, status?, json?, body?, contentType?, headers? }]
 * 返回 { handled, serve, stop }；脚本结束前调用 stop() 解除拦截。
 */
export async function installRoutes(page, routes) {
  const patterns = routes.map((route) => ({ urlPattern: route.pattern, requestStage: 'Request' }));
  await page.cdp('Fetch.enable', { patterns });

  let stopped = false;
  const handled = [];

  const serve = async () => {
    if (stopped) return;
    const events = await page.events();
    for (const event of events ?? []) {
      if (event.method !== 'Fetch.requestPaused') continue;
      const url = event.params.request.url;
      const route = routes.find((candidate) => globMatch(candidate.pattern, url));
      if (!route) {
        await page.cdp('Fetch.continueRequest', { requestId: event.params.requestId });
        continue;
      }
      const body = route.json !== undefined
        ? Buffer.from(JSON.stringify(route.json)).toString('base64')
        : Buffer.from(route.body ?? '').toString('base64');
      const headers = [
        { name: 'content-type', value: route.contentType ?? (route.json !== undefined ? 'application/json' : 'text/plain') },
        ...Object.entries(route.headers ?? {}).map(([name, value]) => ({ name, value: String(value) })),
      ];
      await page.cdp('Fetch.fulfillRequest', {
        requestId: event.params.requestId,
        responseCode: route.status ?? 200,
        responseHeaders: headers,
        body,
      });
      handled.push(url);
    }
  };

  // 后台轮询，避免业务动作被拦截事件卡住。
  const timer = setInterval(() => { serve().catch(() => {}); }, 50);

  return {
    handled,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await page.cdp('Fetch.disable').catch(() => {});
    },
    // 让脚本在关键动作后主动推进一次，避免依赖轮询时序。
    serve,
  };
}

/** 把 `**\/api/x` 这类 Playwright 风格通配转成正则匹配。 */
function globMatch(pattern, url) {
  const escaped = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`).test(url);
}

/** 统一收尾：失败时打印并置非零退出码。 */
export async function run(name, body) {
  try {
    await body();
    console.log(`PASS: ${name}`);
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(`  ${error.message}`);
    if (error.stack && !(error instanceof AssertionError)) {
      console.error(error.stack.split('\n').slice(1, 5).join('\n'));
    }
    process.exitCode = 1;
  }
}
