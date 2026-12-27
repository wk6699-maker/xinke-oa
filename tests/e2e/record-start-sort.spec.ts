import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 43：客户详情「费用明细」「成本明细」按开始时间由近到远排序，点表头「开始时间」切换正序/倒序。
 * 造数：四张不同开始时间的费用单据（其中一张旧数据只有 start），成本明细下每张单据一条汇总。
 */
const APP = 'http://127.0.0.1:5400';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19465, {
    strictPort: true,
    setupPayload(payload) {
      const base = payload.records[0];
      const fees: [string, string][] = [
        ['fee-old', '2026-09-05'],
        ['fee-mid', '2026-11-15'],
        ['fee-new', '2026-12-10'],
      ];
      for (const [id, date] of fees) {
        payload.records.push({ ...base, id, docId: id, start: date, end: date, recordDate: date, feeType: '服务费', note: id });
        payload.costs.push({ id: `${id}-cost`, docId: id, clientId: 'client', amount: 100, reimburser: '测试报销人', costType: '硬件成本', paymentStatus: 'unpaid', note: `${id}成本`, createdAt: '2026-12-01T10:00:00' });
      }
      // 旧数据只有 start，没有 recordDate，也按开始时间参与排序。
      payload.records.push({ ...base, id: 'fee-legacy', docId: 'fee-legacy', start: '2026-08-28', recordDate: undefined, end: '2026-08-28', feeType: '服务费' });
      payload.costs.push({ id: 'fee-legacy-cost', docId: 'fee-legacy', clientId: 'client', amount: 100, reimburser: '测试报销人', costType: '硬件成本', paymentStatus: 'unpaid', note: 'fee-legacy成本', createdAt: '2026-12-01T10:00:00' });
    },
  });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5400', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function openClient(page: Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
}

const feeDocIds = (page: Page) => page.locator('.fee-record-grid:not(.record-grid-head)').evaluateAll(rows => rows.map(row => row.querySelector('strong')?.textContent || ''));
const costDocIds = (page: Page) => page.locator('.cost-record-summary').evaluateAll(rows => rows.map(row => row.querySelector('strong')?.textContent || ''));

test('费用明细与成本明细默认由近到远，点开始时间表头切换正序与倒序', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  await openClient(page);
  await page.getByRole('button', { name: '费用明细', exact: true }).click();
  await expect(page.locator('.fee-record-grid:not(.record-grid-head)')).toHaveCount(5);
  expect(await feeDocIds(page)).toEqual(['fee-new', 'fee-mid', 'fee', 'fee-old', 'fee-legacy']);
  const feeSort = page.locator('.fee-record-grid.record-grid-head .table-sort-button');
  await expect(feeSort).toHaveText('开始时间 ↓');
  await expect(feeSort).toHaveAttribute('title', '切换为正序');
  await page.screenshot({ path: testInfo.outputPath('fee-start-desc.png'), fullPage: true });

  await feeSort.click();
  await expect(feeSort).toHaveText('开始时间 ↑');
  await expect(feeSort).toHaveAttribute('title', '切换为倒序');
  await expect.poll(() => feeDocIds(page)).toEqual(['fee-legacy', 'fee-old', 'fee', 'fee-mid', 'fee-new']);

  await feeSort.click();
  await expect(feeSort).toHaveText('开始时间 ↓');
  await expect.poll(() => feeDocIds(page)).toEqual(['fee-new', 'fee-mid', 'fee', 'fee-old', 'fee-legacy']);

  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await expect(page.locator('.cost-record-summary')).toHaveCount(5);
  expect(await costDocIds(page)).toEqual(['fee-new', 'fee-mid', 'fee', 'fee-old', 'fee-legacy']);
  const costSort = page.locator('.cost-records-table .record-grid-head .table-sort-button');
  await expect(costSort).toHaveText('开始时间 ↓');
  await page.screenshot({ path: testInfo.outputPath('cost-start-desc.png'), fullPage: true });

  // 汇总行的开始时间取所属费用单据的开始时间，与该单据的开始时间一致。
  const newSummary = page.locator('.cost-record-summary').filter({ hasText: 'fee-new' });
  await expect(newSummary).toContainText('2026-12-10');
  const legacySummary = page.locator('.cost-record-summary').filter({ hasText: 'fee-legacy' });
  await expect(legacySummary).toContainText('2026-08-28');

  await costSort.click();
  await expect(costSort).toHaveText('开始时间 ↑');
  await expect.poll(() => costDocIds(page)).toEqual(['fee-legacy', 'fee-old', 'fee', 'fee-mid', 'fee-new']);

  // 展开一张单据：汇总行显示所属费用单据的开始时间；子成本行本身没有开始时间，该列显示「-」。
  await legacySummary.getByRole('button', { name: /展开.*成本明细/ }).click();
  await expect(page.locator('.cost-record-row')).toHaveCount(1);
  await expect(page.locator('.cost-record-row .cost-start-time')).toHaveText('-');
  await expect(page.locator('.cost-record-row')).not.toContainText('2026-08-28');
  await expect(legacySummary).toContainText('2026-08-28');

  await costSort.click();
  await expect(costSort).toHaveText('开始时间 ↓');
  await expect.poll(() => costDocIds(page)).toEqual(['fee-new', 'fee-mid', 'fee', 'fee-old', 'fee-legacy']);
  await page.screenshot({ path: testInfo.outputPath('cost-start-desc-again.png'), fullPage: true });
});
