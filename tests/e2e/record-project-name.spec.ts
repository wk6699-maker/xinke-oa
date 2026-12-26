import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 44：客户利润分析、成本明细的「费用单据」列，有项目名称时在单据 id 下面显示项目名称。
 * 造数：两张费用单据，一张有 projectName，一张没有；成本明细各挂一条成本，汇总行仍显示「共 1 笔成本」。
 */
const APP = 'http://127.0.0.1:5401';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19466, {
    strictPort: true,
    setupPayload(payload) {
      const base = payload.records[0];
      payload.records.push(
        { ...base, id: 'fee-project', docId: 'fee-project', projectName: '一期实施项目', note: '有项目名的费用' },
        { ...base, id: 'fee-plain', docId: 'fee-plain', projectName: '', note: '无项目名的费用' },
      );
      for (const id of ['fee-project', 'fee-plain']) {
        payload.costs.push({ id: `${id}-cost`, docId: id, clientId: 'client', amount: 100, reimburser: '测试报销人', costType: '硬件成本', paymentStatus: 'unpaid', note: `${id}成本`, createdAt: '2026-12-01T10:00:00' });
      }
    },
  });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5401', '--strictPort'], {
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

async function login(page: Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}

test('成本明细汇总行与客户利润分析行在单据 id 下面显示项目名称', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  await login(page);
  await page.getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await expect(page.locator('.cost-record-summary')).toHaveCount(3);

  const summaryCell = (docId: string) => page.locator('.cost-record-summary').filter({ hasText: docId }).locator(':scope > div').first();
  const projectCell = summaryCell('fee-project');
  await expect(projectCell.locator('strong')).toHaveText('fee-project');
  await expect(projectCell.locator('small')).toHaveText(['一期实施项目', '共 1 笔成本']);
  await expect(projectCell).toContainText('一期实施项目');
  await expect(summaryCell('fee-plain').locator('small')).toHaveText(['共 1 笔成本']);
  await page.screenshot({ path: testInfo.outputPath('cost-project-name.png'), fullPage: true });

  const sidebar = page.locator('.app-sidebar');
  await sidebar.getByRole('button', { name: '总览', exact: true }).click();
  const overviewGroup = sidebar.locator('.nav-group').filter({ has: page.getByRole('button', { name: '总览', exact: true }) });
  await overviewGroup.getByRole('button', { name: '客户利润分析', exact: true }).click();
  await expect(page.locator('.topbar h2')).toHaveText('客户利润分析');

  const profitRow = (docId: string) => page.locator('.profit-analysis-row').filter({ hasText: docId }).first();
  const withProject = profitRow('fee-project').locator('.profit-doc-cell');
  await expect(withProject.locator('strong')).toHaveText('fee-project');
  await expect(withProject.locator('small')).toHaveText('一期实施项目');
  await expect(profitRow('fee-plain').locator('.profit-doc-cell strong')).toHaveText('fee-plain');
  await expect(profitRow('fee-plain').locator('.profit-doc-cell small')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('profit-project-name.png'), fullPage: true });
});
