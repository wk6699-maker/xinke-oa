import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import ExcelJS from 'exceljs';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(18836);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5301', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let index = 0; index < 100; index++) {
    try { if ((await fetch('http://127.0.0.1:5301')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Product import preview did not start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('商品连续添加、下载模板、导入预览与错误拦截', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5301');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '进销存管理', exact: true }).click();
  await sidebar.getByRole('button', { name: '商品管理', exact: true }).click();
  await page.getByRole('button', { name: '新增商品', exact: true }).click();
  const product = page.getByRole('dialog', { name: '新增商品', exact: true });
  await product.getByLabel('分类', { exact: true }).selectOption({ label: '未分类' });
  await product.getByLabel('商品名称', { exact: true }).fill('原商品');
  await product.getByLabel('型号', { exact: true }).fill('A');
  await product.getByRole('button', { name: '保存并继续添加' }).click();
  await expect(product.getByLabel('商品名称', { exact: true })).toHaveValue('');
  await expect(product.getByLabel('分类', { exact: true })).toHaveValue('未分类');
  await expect(product.getByLabel('单位', { exact: true })).toHaveValue('台');
  await expect(product.getByLabel('商品编号', { exact: true })).toHaveValue('0002');
  await product.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('button', { name: '复制商品', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '新增商品', exact: true }).click();
  await product.getByLabel('分类', { exact: true }).selectOption({ label: '未分类' });
  await product.getByLabel('商品名称', { exact: true }).fill('原商品');
  await product.getByLabel('型号', { exact: true }).fill('B');
  await product.getByRole('button', { name: '保存', exact: true }).click();
  await expect(product).toHaveCount(0);
  let data = (await api.request('/api/inventory')).body;
  expect(data.products.map(item => item.code)).toEqual(['0001', '0002']);

  await page.getByRole('button', { name: 'Excel导入', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导入商品', exact: true });
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '下载模板', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('商品导入模板.xlsx');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await download.path())!);
  const sheet = workbook.getWorksheet('商品')!;
  expect(sheet.getRow(1).getCell(2).value).toBe('商品名称');
  sheet.getRow(2).values = ['未分类', '原商品', 'A', '台', 0, 0, 0, 0, '否'];
  sheet.getRow(3).values = ['网络设备', '导入路由器', 'AX3000', '台', 20.5, 30, 50, 2, '是'];
  sheet.getRow(4).values = ['网络设备', '错误商品', '', '台', -1, 0, 0, 0, '否'];
  await dialog.getByLabel('商品Excel文件').setInputFiles({ name: '商品.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  await expect(dialog.getByRole('status')).toContainText('错误 1 行');
  await expect(dialog.getByLabel('导入检查问题')).toContainText('缺少型号');
  await expect(dialog.getByLabel('导入检查问题')).toContainText('分类不存在：网络设备');
  await expect(dialog.getByRole('button', { name: '确认导入' })).toBeDisabled();
  expect((await api.request('/api/inventory')).body.products).toHaveLength(2);
  sheet.getRow(4).values = [];
  await dialog.getByLabel('商品Excel文件').setInputFiles({ name: '商品.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  await expect(dialog.getByRole('status')).toContainText('新增 1 个 · 重复 1 个 · 错误 0 行');
  await expect(dialog.getByRole('button', { name: '确认导入' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /创建新分类/ }).check();
  await page.screenshot({ path: 'test-results/product-import-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/product-import-mobile.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: '确认导入' }).click();
  await expect(dialog.getByRole('status')).toContainText('导入完成：新增 1 个，跳过重复 1 个');
  data = (await api.request('/api/inventory')).body;
  expect(data.products).toHaveLength(3);
  expect(data.products[2]).toMatchObject({ code: '0003', name: '导入路由器', purchasePrice: 20.5, wholesalePrice: 30, salePrice: 50, serialized: true });
  expect(data.movements).toEqual([]);
  expect(errors).toEqual([]);
});
