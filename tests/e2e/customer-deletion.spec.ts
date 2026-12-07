import { test, expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(18840);
  const state = (await api.request('/api/state')).body;
  state.payload.clients.push({ ...state.payload.clients[0], id: 'other', name: '其他客户', company: '其他公司' });
  state.payload.clientGroups = [{ id: 'g1', name: '测试类型' }];
  state.payload.clientSubgroups = [];
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5187', '--strictPort'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5187')).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Isolated customer preview failed to start');
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

test('客户删除确认、失败保留、等待与后台同步', async ({ page }) => {
  test.setTimeout(60000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5187');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /^客户目录 按地区与客户类型/ }).click();
  const remove = page.getByRole('button', { name: '删除测试客户', exact: true }).last();
  await expect(remove).toBeVisible();
  let requests = 0;
  page.on('request', request => { if (request.url().endsWith('/api/clients/client/delete')) requests++; });
  page.once('dialog', async dialog => {
    expect(dialog.message()).toContain('回款、成本和运维资料');
    await dialog.dismiss();
  });
  await remove.click();
  expect(requests).toBe(0);
  await page.route('**/api/clients/client/delete', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: '客户存在库存关联业务，不能直接删除' }) }));
  page.once('dialog', dialog => dialog.accept());
  await remove.click();
  await expect(page.getByText('客户存在库存关联业务，不能直接删除', { exact: true })).toBeVisible();
  await expect(remove).toBeVisible();
  expect((await api.request('/api/state')).body.payload.clients.some(item => item.id === 'client')).toBe(true);
  await page.unroute('**/api/clients/client/delete');

  // Hold the real deletion response while another customer's edit is pending.
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let committedResponseLost = false;
  await page.route('**/api/clients/client/delete', async route => {
    await held;
    if (!committedResponseLost) {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      committedResponseLost = true;
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  page.once('dialog', dialog => dialog.accept());
  await remove.click();
  await expect(remove).toBeDisabled();
  await page.getByRole('button', { name: '编辑其他客户', exact: true }).last().click();
  await page.getByPlaceholder('请输入公司名称').fill('其他公司待保存编辑');
  await page.getByRole('button', { name: '保存客户', exact: true }).click();
  release();
  await expect(page.getByText('客户已删除', { exact: true })).toBeVisible();
  await expect(remove).toHaveCount(0);
  await expect.poll(async () => (await api.request('/api/state')).body.payload.clients.find(item => item.id === 'other')?.company).toBe('其他公司待保存编辑');
  await page.waitForTimeout(16000);
  const after = (await api.request('/api/state')).body;
  expect(after.payload.clients.map(item => item.id)).toEqual(['other']);
  expect(after.payload.clients[0].company).toBe('其他公司待保存编辑');
  expect(after.payload.auditLogs.filter(item => item.entityId === 'client' && item.action === 'delete')).toHaveLength(1);
  expect(committedResponseLost).toBe(true);
  expect(requests).toBe(3);
  await page.screenshot({ path: 'test-results/customer-deletion-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/customer-deletion-mobile.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('客户已保存删除后单独显示附件待清理', async ({ page }) => {
  const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
  const state = (await api.request('/api/state')).body;
  state.payload.clients.push({ ...state.payload.clients[0], id: 'pending-cleanup', name: '附件客户', company: '附件测试公司', attachments: [upload.body.attachment] });
  expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
  const path = join(dirname(api.database), 'uploads', upload.body.attachment.id);
  unlinkSync(path);
  mkdirSync(path);
  await page.goto('http://127.0.0.1:5187');
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /^客户目录 按地区与客户类型/ }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '删除附件客户', exact: true }).click();
  await expect(page.getByText('客户已删除，部分附件待清理', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '删除附件客户', exact: true })).toHaveCount(0);
  expect((await api.request('/api/state')).body.payload.clients.some(item => item.id === 'pending-cleanup')).toBe(false);
});
