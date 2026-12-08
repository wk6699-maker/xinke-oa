# ego-browser 验证脚本

本目录放用 ego-lite（`ego-browser`）执行的浏览器验证，用来承担原先由 Playwright 独立脚本完成的工作。

## 为什么需要一层运行器

`ego-browser` 是原生二进制，不是可 `import` 的库，且它的脚本环境有两个硬约束（都实测过）：

1. 脚本的 `process.cwd()` 是 `/`，不是项目目录；
2. 脚本的 `process.env` **不继承** shell 环境变量。

所以 `run.mjs` 在启动子进程前，把项目根、脚本参数和白名单环境变量（`TEST_*`、`BASE_URL`、`PREVIEW_URL`、`UI_*`、`TEST_COOKIE`）拼进脚本文本。

## 用法

```bash
# 直接跑单个脚本
node scripts/ego/run.mjs scripts/ego/payment-rejected-styles.ego.mjs

# 需要 fixture + 前端服务的脚本
npm run check:payment-ui
npm run check:rejected-styles
npm run ui:screenshots
```

脚本内可用注入的全局量：`PROJECT_ROOT`、`SCRIPT_PATH`、`ARGS`、`ENV`。

## 写新脚本

```js
const A = await import(`${PROJECT_ROOT}/scripts/ego/assert.mjs`);

const task = await taskSpace('my check');
const page = task.page('p1');

await A.run('检查项名称', async () => {
  await page.goto('http://127.0.0.1:5190/', { timeout: 30000 });
  await A.waitFor(page, '列表出现', () => !!document.querySelector('.records-table'), { timeout: 20000 });
  A.assertEqual(await A.countOf(page, 'tbody tr'), 3, '表格行数');
});

await task.finish({ keep: [] });
```

`A.run()` 捕获断言失败并置非零退出码；成功打印 `PASS: <名称>`。

## 与 Playwright 的能力对应

| Playwright | 本目录的做法 |
| --- | --- |
| `expect(...).toBeVisible()` | `A.isVisible(page, selector)` / `A.waitFor(...)` |
| `expect(...).toHaveCount(n)` | `A.countOf(page, selector)` |
| `expect(...).toHaveText()` | `A.waitForSelectorText()` / `A.textsOf()` |
| `page.setViewportSize()` | `A.setViewport()`（走 CDP `Emulation.setDeviceMetricsOverride`） |
| `page.route()` | `A.installRoutes()`（走 CDP `Fetch` 域） |
| `page.on('pageerror')` | `page.cdp('Runtime.enable')` + 读 `page.events()` |
| `context.addCookies()` | `page.cdp('Network.setCookie', ...)` |
| `page.setContent()` | `data:text/html;charset=utf-8,` + `encodeURIComponent()` |

## 两个必须知道的坑

**1. 不要在 `page.evaluate` 里 `await` 被拦截的请求。**

放行请求依赖 `installRoutes` 在 Node 侧轮询 `page.events()`，而 `page.evaluate` 会阻塞 Node 侧执行。页面等放行、脚本等 evaluate，双方互等到 15s 超时。正确写法是 evaluate 里发起后立刻返回，再用 `A.waitFor` 轮询结果。

**2. `page.evaluate` 的第二个参数必须是纯 JSON 值。**

正则、函数、`undefined` 都会在 ego 侧直接报错。需要正则时把 `source` 字符串传进去，在页面里再 `new RegExp()`。

## 为什么 38 个 E2E 不在这里

`ego-lite` 目前只支持 macOS 与 Windows，**没有 Linux 版**（官方 roadmap 上无日期）。而项目铁律要求全部测试在 232（Ubuntu）执行，且 232 上 Playwright 浏览器已装好。因此 `tests/e2e/**` 继续由 Playwright 在 232 上跑，本目录只接管原先那几条 Playwright 独立脚本。
