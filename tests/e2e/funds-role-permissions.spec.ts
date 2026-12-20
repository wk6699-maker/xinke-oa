import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;
let accountId: string;
test.beforeAll(async () => {
  api = await inventoryFixture(18934);
  for (const [index, name] of ['角色授权账户甲', '角色授权账户乙'].entries()) {
    const result = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: `role-${index}`, version: index + 1, data: {
      name, kind: 'cash', ownership: 'corporate', custodian: '测试', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-24', openingBalanceMinor: 0, enabled: true, grants: [],
    } });
    expect(result.status).toBe(200);
    if (!index) accountId = result.body.result.account.id;
  }
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5234', '--strictPort'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL } });
  for (let i = 0; i < 100; i++) {
    // --strictPort 下端口被旧进程占用时 vite 会直接退出；此时 fetch 探到的是别人的实例，
    // 必须同时确认自己的子进程还活着，否则整组用例会跑在旧页面上。
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch('http://127.0.0.1:5234')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Preview failed to start');
});
test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('global account permissions save, restore and apply to every account', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('http://127.0.0.1:5234');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '权限管理', exact: true }).click();
  await page.getByRole('button', { name: '角色权限', exact: true }).click();
  const modal = page.locator('.permission-modal');
  await modal.getByRole('button', { name: '编辑仓管', exact: true }).click();
  await modal.getByRole('button', { name: '展开财务管理' }).click();
  const funds = modal.locator('.permission-group-fundsView');
  for (const name of ['账户流水', '资金划转', '账户管理']) await expect(funds.getByLabel(name, { exact: true })).toBeVisible();
  await expect(funds.getByLabel('资金核实', { exact: true })).toHaveCount(0);
  await expect(funds.getByText('账户人员授权', { exact: true })).toHaveCount(0);
  await expect(funds.getByText('角色授权账户甲', { exact: true })).toHaveCount(0);
  await funds.getByLabel('账户流水', { exact: true }).check();
  // 父项只在全部子项都选中时才 checked；只勾一个子项时应为半选（indeterminate），
  // 与 tests/unit/permissionAdmin.spec.ts 的父项语义一致。
  await expect(funds.getByLabel('资金账户管理', { exact: true })).toHaveJSProperty('indeterminate', true);
  await expect(funds.getByLabel('资金账户管理', { exact: true })).not.toBeChecked();
  await expect(funds.getByLabel('资金划转', { exact: true })).not.toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('funds-role-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('funds-role-mobile.png'), fullPage: true });
  await modal.getByRole('button', { name: '完成', exact: true }).click();
  await page.locator('.confirm-modal').getByRole('button', { name: '确认保存', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect.poll(async () => (await api.readPersistedPayload()).permissionGroups.find((group: { id: string }) => group.id === 'warehouse').permissions).toContain('fundsLedgerView');
  const saved = (await api.readPersistedPayload()).permissionGroups.find((group: { id: string }) => group.id === 'warehouse').permissions;
  expect(saved.some((key: string) => key.startsWith('fundsAccount:') || key === 'fundsAuthorization')).toBe(false);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '角色权限', exact: true }).click();
  await modal.getByRole('button', { name: '编辑仓管', exact: true }).click();
  await modal.getByRole('button', { name: '展开财务管理' }).click();
  await expect(funds.getByLabel('账户流水', { exact: true })).toBeChecked();
  const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
  expect(login.status).toBe(200);
  const cookie = login.response.headers.get('set-cookie')?.split(';')[0];
  expect(cookie).toBeTruthy();
  const view = await api.request('/api/funds/accounts', undefined, 'GET', { cookie: cookie! });
  expect(view.status).toBe(200);
  expect(view.body.accounts).toHaveLength(2);
  expect(view.body.accounts.map((item: { id: string }) => item.id)).toContain(accountId);
  for (const account of view.body.accounts) expect(account.effectiveRights).toEqual(expect.arrayContaining(['view', 'export']));
  expect((await api.request('/api/funds/transfers', undefined, 'GET', { cookie: cookie! })).status).toBe(403);
});
