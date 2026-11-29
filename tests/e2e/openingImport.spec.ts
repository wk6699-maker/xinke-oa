import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import ExcelJS from 'exceljs';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
test.beforeAll(async () => {
  api = await inventoryFixture(18962);
  await api.command({ type: 'product.save', data: { code: '0001', name: '期初导入设备', specification: 'AX', unit: '台', serialized: true } });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5292', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let index = 0; index < 100; index++) {
    try { if ((await fetch('http://127.0.0.1:5292')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Opening preview did not start');
});
test.afterAll(async () => { vite?.kill(); if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve)); await api?.close(); });

test('期初导入预览校验并保存草稿，不直接增加库存', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5292');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '进销存管理', exact: true }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '期初与盘点', exact: true }).click();
  await page.getByRole('button', { name: '期初批量导入' }).click();
  const dialog = page.getByRole('dialog', { name: '期初库存批量导入', exact: true });
  const downloadEvent = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '下载模板' }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe('期初库存导入模板.xlsx');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile((await download.path())!);
  const sheet = workbook.getWorksheet('期初库存')!;
  sheet.addRow(['0001', 2, 10, 'SN1']);
  const upload = async () => dialog.getByLabel('期初库存Excel文件').setInputFiles({ name: 'opening.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  await upload();
  await expect(dialog.getByRole('button', { name: '导入为期初草稿' })).toBeDisabled();
  await expect(dialog).toContainText('序列号数量必须等于整数库存数量');
  sheet.getCell('D2').value = 'SN1\nSN2';
  await upload();
  await expect(dialog).toContainText('可导入');
  await page.screenshot({ path: 'test-results/opening-import-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/opening-import-mobile.png', fullPage: true });
  await dialog.getByRole('button', { name: '导入为期初草稿' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '期初库存', exact: true })).toBeVisible();
  const data = (await api.request('/api/inventory')).body;
  expect(data.documents).toHaveLength(1);
  expect(data.documents[0]).toMatchObject({ kind: 'opening', status: 'draft' });
  expect(data.documents[0].lines[0].serials).toHaveLength(2);
  expect(data.movements).toHaveLength(0);
  expect(errors).toEqual([]);
});
