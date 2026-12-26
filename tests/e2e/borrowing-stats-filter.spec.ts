import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 42：借款还款管理页的「借出未收回 / 借入未归还」统计随当前筛选结果联动。
 * 用两条借还人的已入账记录 + 一条待补录记录造数，验证搜索、状态筛选、日期筛选与清除筛选后统计与列表一致。
 */
const APP = 'http://127.0.0.1:5399';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19464, { strictPort: true });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5399', '--strictPort'], {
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

async function seedBorrowing() {
  const funds = await api.request('/api/funds/accounts');
  const account = await api.request('/api/funds/commands', {
    type: 'funds.account.save', operationId: 'stats-filter-account', version: funds.body.version,
    data: { name: '统计筛选账户', kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000000, enabled: true, grants: [] },
  });
  expect(account.status, JSON.stringify(account.body)).toBe(200);
  const accountId = account.body.result.account.id;
  let version = account.body.result.version;
  const proof = await api.request('/api/uploads', { name: '借款凭证.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
  expect([200, 201], JSON.stringify(proof.body)).toContain(proof.status);
  const attachment = proof.body.attachment;

  const borrowerIds: Record<string, string> = {};
  for (const name of ['王科', '张敏']) {
    const saved = await api.request('/api/borrowing/commands', {
      type: 'borrowing.borrower.save', operationId: `stats-filter-borrower-${name}`, version,
      data: { id: '', name, phone: '', cardNumber: '', status: '启用' },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    borrowerIds[name] = saved.body.result.borrower.id;
    version = saved.body.result.version;
  }

  const records: { type: string; name: string; amountMinor: number; occurredOn: string; note: string }[] = [
    { type: '借出', name: '张敏', amountMinor: 60000, occurredOn: '2026-12-10', note: '张敏借出' },
    { type: '收回', name: '张敏', amountMinor: 50000, occurredOn: '2026-12-12', note: '张敏收回' },
    { type: '借入', name: '王科', amountMinor: 100000, occurredOn: '2026-12-20', note: '王科借入' },
    { type: '归还', name: '王科', amountMinor: 50000, occurredOn: '2026-12-22', note: '王科归还' },
  ];
  for (const [index, item] of records.entries()) {
    const saved = await api.request('/api/borrowing/commands', {
      type: 'borrowing.record.save', operationId: `stats-filter-record-${index}`, version,
      data: {
        type: item.type, borrowerId: borrowerIds[item.name], amountMinor: item.amountMinor, accountId,
        occurredOn: item.occurredOn, externalDocNumber: '', note: item.note, attachments: [attachment],
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    version = saved.body.result.version;
  }
  // 再补一条待补录记录（接口保存总是直接入账，只能落库改状态）：它只计入待补录提示，不计金额。
  await api.updatePersistedPayload(payload => {
    const borrowing = payload.funds.borrowingRecords;
    const target = borrowing.find((item: { note?: string }) => item.note === '王科归还');
    target.status = 'pending';
  });
  return { accountId };
}

async function openBorrowing(page: Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  const sidebar = page.locator('.app-sidebar');
  const financial = sidebar.getByRole('button', { name: '财务管理', exact: true });
  if ((await financial.getAttribute('aria-expanded')) !== 'true') await financial.click();
  await sidebar.getByRole('button', { name: '借款还款管理', exact: true }).click();
  const borrowing = page.getByRole('region', { name: '借款还款管理', exact: true });
  await expect(borrowing.getByLabel('借出未收回金额')).toBeVisible();
  return borrowing;
}

test('borrowing summary follows keyword, status and date filters', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  await seedBorrowing();
  const borrowing = await openBorrowing(page);
  const lent = borrowing.getByLabel('借出未收回金额');
  const borrowed = borrowing.getByLabel('借入未归还金额');
  const rows = borrowing.locator('.record-grid-row');

  // 全量：借出 600 − 收回 500 = 100；借入 1000（归还那条待补录不计）；另有 1 条待补录（不计金额）。
  await expect(rows).toHaveCount(4);
  await expect(lent).toHaveText('100.00 元');
  await expect(borrowed).toHaveText('1000.00 元');
  await expect(borrowing.getByText('有 1 笔记录待补录，未计入统计。')).toBeVisible();

  // 搜索「王科」：只剩王科的借入 1000 与待补录的归还 500 → 借入未归还 1000，借出未收回 0，待补录 1。
  await borrowing.getByLabel('关键字').fill('王科');
  await expect(rows).toHaveCount(2);
  await expect(lent).toHaveText('0.00 元');
  await expect(borrowed).toHaveText('1000.00 元');
  await expect(borrowing.getByText('有 1 笔记录待补录，未计入统计。')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('borrowing-stats-filter.png'), fullPage: true });

  // 搜索「张敏」：借出 600 − 收回 500 = 100，借入未归还 0，无待补录提示。
  await borrowing.getByLabel('关键字').fill('张敏');
  await expect(rows).toHaveCount(2);
  await expect(lent).toHaveText('100.00 元');
  await expect(borrowed).toHaveText('0.00 元');
  await expect(borrowing.getByText(/待补录，未计入统计/)).toHaveCount(0);

  // 搜索不存在的关键字：列表空态，统计归零，不再显示全量数字。
  await borrowing.getByLabel('关键字').fill('不存在的人');
  await expect(borrowing.getByText('暂无借款记录')).toBeVisible();
  await expect(lent).toHaveText('0.00 元');
  await expect(borrowed).toHaveText('0.00 元');

  // 清除筛选后回到全量。
  await borrowing.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(rows).toHaveCount(4);
  await expect(lent).toHaveText('100.00 元');
  await expect(borrowed).toHaveText('1000.00 元');

  // 状态筛选「待补录」：只有一条待补录记录，已入账金额为 0，提示 1 笔。
  await borrowing.getByLabel('入账状态').selectOption('pending');
  await expect(rows).toHaveCount(1);
  await expect(lent).toHaveText('0.00 元');
  await expect(borrowed).toHaveText('0.00 元');
  await expect(borrowing.getByText('有 1 笔记录待补录，未计入统计。')).toBeVisible();

  // 状态筛选「已入账」：借出 600 − 收回 500 = 100，借入 1000 − 归还 0 = 1000（归还那条已改为待补录），无待补录提示。
  await borrowing.getByLabel('入账状态').selectOption('verified');
  await expect(rows).toHaveCount(3);
  await expect(lent).toHaveText('100.00 元');
  await expect(borrowed).toHaveText('1000.00 元');
  await expect(borrowing.getByText(/待补录，未计入统计/)).toHaveCount(0);
  await borrowing.getByLabel('入账状态').selectOption('all');
  await expect(borrowed).toHaveText('1000.00 元');

  // 日期筛选 2026-12-20 ~ 2026-12-31：只剩王科的借入 1000 与待补录的归还 500 → 借入未归还 1000。
  await borrowing.getByRole('button', { name: /^筛选/ }).click();
  const filterDialog = page.getByRole('dialog', { name: '筛选借款记录' });
  await filterDialog.getByLabel('开始日期', { exact: true }).fill('2026-12-20');
  await filterDialog.getByLabel('结束日期', { exact: true }).fill('2026-12-31');
  await filterDialog.getByRole('button', { name: '确定', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expect(lent).toHaveText('0.00 元');
  await expect(borrowed).toHaveText('1000.00 元');

  // 日期只筛到 2026-12-11（张敏借出 600，无收回）→ 借出未收回 600，借入未归还 0。
  await borrowing.getByRole('button', { name: /^筛选/ }).click();
  await filterDialog.getByLabel('开始日期', { exact: true }).fill('');
  await filterDialog.getByLabel('结束日期', { exact: true }).fill('2026-12-11');
  await filterDialog.getByRole('button', { name: '确定', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(lent).toHaveText('600.00 元');
  await expect(borrowed).toHaveText('0.00 元');

  // 清除筛选回到全量数字。
  await borrowing.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(rows).toHaveCount(4);
  await expect(lent).toHaveText('100.00 元');
  await expect(borrowed).toHaveText('1000.00 元');
});
