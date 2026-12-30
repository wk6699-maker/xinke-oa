import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 成本弹窗的两点调整：
 * 1) 上下游输入框旁的 + 号弹出「添加上下游」表单（名称、联系人、联系电话），保存后自动选中并回填上下游信息；
 * 2) 上下游、上下游发票要求、报销人三列同行，顺序为 上下游 → 上下游发票要求 → 报销人，宽屏下三列不挤在溢出里。
 */
const APP = 'http://127.0.0.1:5421';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async () => {
  api = await inventoryFixture(19521, { strictPort: true });
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5421', '--strictPort'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 150; i++) {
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

async function openSidebarGroup(page: Page, name: string) {
  const button = page.locator('.app-sidebar').getByRole('button', { name, exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

async function login(page: Page) {
  await page.goto(APP);
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}

async function openAddCostModal(page: Page) {
  await page.locator('.app-sidebar').getByRole('button', { name: '客户管理', exact: true }).click();
  await page.getByRole('button', { name: /最近客户.*按增加时间倒序/ }).click();
  await page.getByRole('button', { name: /测试公司/ }).first().click();
  await page.getByRole('button', { name: '成本明细', exact: true }).click();
  await page.getByRole('button', { name: '添加成本', exact: true }).click();
  const modal = page.locator('.modal.cost-edit-modal');
  await expect(modal).toHaveCount(1);
  return modal;
}

test('上下游 + 号弹出添加上下游表单，保存后自动选中并回填信息，三列同一行', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  const modal = await openAddCostModal(page);
  // 三列：上下游、上下游发票要求、报销人，同一行且顺序正确。
  const geometry = await modal.evaluate(el => {
    const party = el.querySelector('.cost-party-fields') as HTMLElement;
    const supplier = party.querySelector('.cost-supplier-field') as HTMLElement;
    const invoice = party.querySelector('.cost-invoice-field') as HTMLElement;
    const reimburser = party.querySelector('label:last-child') as HTMLElement;
    if (!supplier || !invoice || !reimburser) return null;
    const r = (node: HTMLElement) => node.getBoundingClientRect();
    return {
      top: [r(supplier).top, r(invoice).top, r(reimburser).top],
      left: [r(supplier).left, r(invoice).left, r(reimburser).left],
      right: [r(supplier).right, r(invoice).right, r(reimburser).right],
      innerWidth: window.innerWidth,
      modalWidth: r(el).width,
      partyWidth: r(party).width,
    };
  });
  expect(geometry).not.toBeNull();
  expect(geometry!.top[1]).toBeCloseTo(geometry!.top[0]!, 0);
  expect(geometry!.top[2]).toBeCloseTo(geometry!.top[0]!, 0);
  expect(geometry!.left[0]).toBeLessThan(geometry!.left[1]!);
  expect(geometry!.left[1]).toBeLessThan(geometry!.left[2]!);
  expect(geometry!.right[2]).toBeLessThanOrEqual(geometry!.innerWidth);
  expect(geometry!.partyWidth).toBeGreaterThan(600);
  expect(geometry!.right[2]).toBeLessThanOrEqual(geometry!.right[0]! + geometry!.partyWidth);

  // 输入一个不存在的上下游名称，+ 号出现 → 点击弹出「添加上下游」表单。
  const supplierInput = modal.getByRole('combobox', { name: '上下游', exact: true });
  await supplierInput.click();
  await supplierInput.fill('新增测试上下游A');
  await modal.getByRole('button', { name: '新增上下游', exact: true }).click();
  const addModal = page.locator('.modal.supplier-add-modal');
  await expect(addModal).toHaveCount(1);
  await expect(addModal.getByRole('heading', { name: '添加上下游', exact: true })).toBeVisible();
  await expect(addModal.getByLabel('名称', { exact: true })).toHaveValue('新增测试上下游A');
  await addModal.getByLabel('联系人', { exact: true }).fill('李四');
  await addModal.getByLabel('联系电话', { exact: true }).fill('13800001111');
  await addModal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(addModal).toHaveCount(0);

  // 保存后成本弹窗仍在，上下游自动选中并回填联系人/电话。
  await expect(modal).toHaveCount(1);
  await expect(supplierInput).toHaveValue('新增测试上下游A');
  await expect(modal.locator('.cost-supplier-info')).toContainText('联系人：李四');
  await expect(modal.locator('.cost-supplier-info')).toContainText('电话：13800001111');
  // 新上下游已落库：结算页的上下游名录能查到。
  await modal.getByRole('button', { name: '取消', exact: true }).click();
  await expect(modal).toHaveCount(0);
  const ledger = (await api.request('/api/inventory')).body;
  expect(ledger.suppliers.some((item: { name: string; contact?: string; phone?: string }) => item.name === '新增测试上下游A' && item.contact === '李四' && item.phone === '13800001111')).toBe(true);
});
