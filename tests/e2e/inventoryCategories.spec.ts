import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(18829);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5189', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5189')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Isolated category preview did not start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('分类新增修改删除、商品只能选择分类、有商品时阻止删除', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5189');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '商品管理', exact: true }).click();
  await expect(page.locator('.topbar h2')).toHaveText('商品管理');
  await page.getByRole('button', { name: '分类管理', exact: true }).click();
  const manager = page.getByRole('dialog', { name: '分类管理', exact: true });
  for (const name of ['网络设备', '空分类', '办公耗材和配件', '线']) {
    await manager.getByRole('button', { name: '新增分类' }).click();
    await manager.getByLabel('分类名称', { exact: true }).fill(name);
    await manager.getByRole('button', { name: '保存', exact: true }).click();
    await expect(manager.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  const categoryNames = await manager.locator('.inventory-category-card h4').allTextContents();
  expect(categoryNames.map(name => Array.from(name).length)).toEqual([1, 3, 3, 4, 7]);
  const cards = manager.locator('.inventory-category-card');
  const first = await cards.nth(0).boundingBox();
  const second = await cards.nth(1).boundingBox();
  expect(first!.y).toBe(second!.y);
  expect(second!.x).toBeGreaterThan(first!.x);
  await manager.getByRole('button', { name: '删除分类空分类', exact: true }).click();
  await expect(manager.getByText('确认删除分类“空分类”？')).toBeVisible();
  await manager.getByRole('button', { name: '取消', exact: true }).click();
  await expect(manager.getByRole('heading', { name: '空分类', exact: true })).toBeVisible();
  await manager.getByRole('button', { name: '删除分类空分类', exact: true }).click();
  await manager.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(manager.getByRole('heading', { name: '空分类', exact: true })).toHaveCount(0);
  await manager.getByRole('button', { name: '关闭', exact: true }).click();

  await page.getByRole('button', { name: '新增商品', exact: true }).click();
  const product = page.getByRole('dialog', { name: '新增商品' });
  await expect(product.getByLabel('分类', { exact: true })).toHaveJSProperty('tagName', 'SELECT');
  await product.getByLabel('分类', { exact: true }).selectOption({ label: '网络设备' });
  await product.getByLabel('商品名称', { exact: true }).fill('分类测试路由器');
  await product.getByRole('button', { name: '保存', exact: true }).click();
  await expect(product).toHaveCount(0);

  await page.getByRole('button', { name: '分类管理', exact: true }).click();
  await manager.getByRole('button', { name: '删除分类网络设备', exact: true }).click();
  await expect(manager.getByRole('alert')).toContainText('禁止删除');
  await expect(manager.getByRole('button', { name: '确认删除', exact: true })).toHaveCount(0);
  await manager.getByRole('button', { name: '确定', exact: true }).click();
  const category = (await api.request('/api/inventory')).body.categories.find(item => item.name === '网络设备');
  const rejected = await api.command({ type: 'category.delete', data: category });
  expect(rejected.status).toBe(400);
  expect(rejected.body.error).toContain('禁止删除');

  await manager.getByRole('button', { name: '修改分类网络设备', exact: true }).click();
  await manager.getByLabel('分类名称', { exact: true }).fill('网络硬件');
  await manager.getByRole('button', { name: '保存', exact: true }).click();
  await expect(manager.getByRole('heading', { name: '网络硬件', exact: true })).toBeVisible();
  expect((await api.request('/api/inventory')).body.products[0].category).toBe('网络硬件');
  await page.screenshot({ path: 'test-results/categories-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(manager).toBeVisible();
  const mobileFirst = await cards.nth(0).boundingBox();
  const mobileSecond = await cards.nth(1).boundingBox();
  expect(mobileFirst!.y).toBe(mobileSecond!.y);
  await expect(manager.getByRole('button', { name: '删除分类网络硬件', exact: true })).toBeVisible();
  const deleteBounds = await manager.getByRole('button', { name: '删除分类网络硬件', exact: true }).boundingBox();
  expect(deleteBounds!.x + deleteBounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: 'test-results/categories-mobile.png', fullPage: true });
  await manager.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('cell', { name: '网络硬件', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
