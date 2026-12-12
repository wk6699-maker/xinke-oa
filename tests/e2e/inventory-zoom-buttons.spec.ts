import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18931);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5231', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5231')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('purchase and dispatch actions open usable dialogs at zoomed desktop widths', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('http://127.0.0.1:5231');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  // Reduced CSS viewports reproduce desktop browser zoom's layout reflow.
  for (const width of [1280, 1024, 900, 800, 640, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [view, label] of [['purchase', '采购入库'], ['dispatch', '商品出库']]) {
      if (width <= 760) await page.getByRole('button', { name: '打开菜单', exact: true }).click();
      await page.locator('.app-sidebar').getByRole('button', { name: label, exact: true }).click();
      const button = page.getByRole('toolbar', { name: `${label}筛选` }).getByRole('button', { name: label, exact: true });
      await expect(button).toBeVisible();
      // 工具栏已从顶栏下移到页面内，改为校验按钮完整落在视口内且不被遮挡。
      expect(await button.evaluate(element => {
        const b = element.getBoundingClientRect();
        return b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth;
      })).toBe(true);
      await expect.poll(() => button.evaluate(element => {
        const b = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
      })).toBe(true);
      if (width === 1024) await page.screenshot({ path: testInfo.outputPath(`${view}-toolbar-${width}.png`) });
      await button.click();
      const dialog = page.locator('.inventory-dialog').filter({ has: page.locator('form') });
      await expect(dialog).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`${view}-${width}.png`) });
      await dialog.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
  }
});
