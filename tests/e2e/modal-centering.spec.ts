import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 票 54：各板块弹窗在视口内整体居中、遮罩透明无模糊、弹窗无阴影（Modal 基座与 inventory-overlay 两套）。
 * 票 58：改为轻遮罩（rgba(16, 59, 58, .16)，不模糊）+ 弹窗柔和投影（深绿调，非纯黑），底色不变。
 * 覆盖：权限管理（添加成员 / 角色权限 / 保存确认）、客户管理（添加客户）、资金账户管理（新增账户）、
 * 借款还款管理（登记记录）、公司费用管理（添加日常费用）、进销存管理（新增商品 / 分类管理 / 采购单据详情 / 添加客户退货）。
 * 同时在 1400 / 1024 / 390 三档视口量几何与样式；交互不变（点遮罩关闭、关闭按钮、取消）。
 */

const APP = 'http://127.0.0.1:5405';
let api: Awaited<ReturnType<typeof inventoryFixture>>;
let vite: ChildProcess;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150000);
  api = await inventoryFixture(19470);
  // 造一张已确认的采购入库单，供「采购入库 → 详情」弹窗验证（默认 fixture 没有单据）。
  const product = await api.command({ type: 'product.save', data: { name: '弹窗居中商品', unit: '台' } });
  expect(product.status, JSON.stringify(product.body)).toBe(200);
  const supplier = await api.command({ type: 'supplier.save', data: { name: '弹窗居中上下游' } });
  expect(supplier.status, JSON.stringify(supplier.body)).toBe(200);
  const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-12-01', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } });
  expect(draft.status, JSON.stringify(draft.body)).toBe(200);
  const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5405', '--strictPort'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, VITE_API_TARGET: api.baseURL },
  });
  for (let i = 0; i < 100; i++) {
    if (vite.exitCode !== null) throw new Error(`vite exited early (code ${vite.exitCode})`);
    try { if ((await fetch(APP)).ok) break; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const warmup = await browser.newPage();
  try {
    await warmup.goto(APP);
    await expect(warmup.getByLabel(/用户名|账号/)).toBeVisible({ timeout: 120000 });
  } finally {
    await warmup.close();
  }
});

test.afterAll(async () => {
  vite?.kill();
  if (vite && vite.exitCode === null) await new Promise(resolve => vite.once('exit', resolve));
  await api?.close();
});

async function login(page: Page) {
  await page.goto(APP);
  if (await page.locator('.topbar').isVisible().catch(() => false)) return;
  await page.getByLabel(/用户名|账号/).fill('admin');
  await page.locator('input[autocomplete="current-password"]').fill(api.password);
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.locator('.topbar')).toBeVisible();
}

async function go(page: Page, group: string | null, label: string) {
  const sidebar = page.locator('.app-sidebar');
  // 窄屏（≤760）侧栏收进抽屉，需先点顶栏「打开菜单」。
  if ((page.viewportSize()?.width ?? 1400) <= 760) {
    await page.getByRole('button', { name: '打开菜单', exact: true }).click();
    await page.waitForTimeout(200);
  }
  if (group) {
    const parent = sidebar.getByRole('button', { name: group, exact: true });
    if ((await parent.getAttribute('aria-expanded')) !== 'true') await parent.click();
  }
  await sidebar.getByRole('button', { name: label, exact: true }).click();
  await page.waitForTimeout(400);
}

type Metrics = {
  cls: string; rect: number[]; background: string; filter: string; display: string;
  inner: { cls: string; width: number; height: number; dx: number; dy: number; shadow: string; bgColor: string; overflow: boolean };
};

const SOFT_OVERLAY = 'rgba(16, 59, 58, 0.16)';
const MODAL_SHADOW = 'rgba(16, 59, 58, 0.18) 0px 18px 44px 0px, rgba(16, 59, 58, 0.08) 0px 4px 12px 0px';

/** 量当前可见弹层：遮罩铺满视口、轻遮罩不模糊、弹窗柔和投影且底色仍为白色，相对视口中心居中（≤1px）、不越界。 */
async function expectCentered(page: Page, label: string) {
  const metrics = await page.evaluate(() => {
    const layers = [...document.querySelectorAll('.modal-backdrop, .inventory-overlay')];
    return layers.map(layer => {
      const rect = layer.getBoundingClientRect();
      const style = getComputedStyle(layer);
      const inner = layer.querySelector('.modal, .inventory-dialog') as HTMLElement;
      const innerRect = inner.getBoundingClientRect();
      const innerStyle = getComputedStyle(inner);
      return {
        cls: layer.className, rect: [rect.x, rect.y, rect.width, rect.height].map(Math.round),
        background: style.backgroundColor, filter: style.backdropFilter, display: style.display,
        inner: {
          cls: inner.className, width: Math.round(innerRect.width), height: Math.round(innerRect.height),
          dx: innerRect.x + innerRect.width / 2 - innerWidth / 2, dy: innerRect.y + innerRect.height / 2 - innerHeight / 2,
          shadow: innerStyle.boxShadow,
          bgColor: innerStyle.backgroundColor,
          overflow: innerRect.left < -1 || innerRect.top < -1 || innerRect.right > innerWidth + 1 || innerRect.bottom > innerHeight + 1,
        },
      };
    });
  });
  expect(metrics.length, `${label} 应有弹层`).toBeGreaterThanOrEqual(1);
  // 多层叠放时（如角色权限弹窗上的保存确认）只验最上层（DOM 最后、z-index 最大）。
  const layer = (metrics as Metrics[]).at(-1)!;
  expect(layer.rect, `${label} 遮罩应铺满视口`).toEqual([0, 0, page.viewportSize()!.width, page.viewportSize()!.height]);
  expect(layer.background, `${label} 遮罩应为轻遮罩`).toBe(SOFT_OVERLAY);
  expect(layer.filter, `${label} 遮罩不应模糊`).toBe('none');
  expect(layer.display).toBe(layer.cls.includes('inventory-overlay') ? 'flex' : 'grid');
  expect(layer.inner.shadow, `${label} 弹窗应有柔和投影`).toBe(MODAL_SHADOW);
  expect(layer.inner.bgColor, `${label} 弹窗底色保持白色`).toBe('rgb(255, 255, 255)');
  expect(Math.abs(layer.inner.dx), `${label} 水平居中偏差`).toBeLessThanOrEqual(1);
  expect(Math.abs(layer.inner.dy), `${label} 垂直居中偏差`).toBeLessThanOrEqual(1);
  expect(layer.inner.overflow, `${label} 弹窗不应越出视口`).toBe(false);
  return layer;
}

async function closeLayer(page: Page) {
  const close = page.locator('.modal-head button[aria-label="关闭"], .inventory-dialog header button').first();
  await close.click();
  await expect(page.locator('.modal-backdrop, .inventory-overlay')).toHaveCount(0);
}

test('各板块弹窗居中、轻遮罩、柔和投影，且关闭交互不变', async ({ page }) => {
  test.setTimeout(180000);
  await login(page);

  // 权限管理 → 添加成员（Modal 基座）
  await go(page, null, '权限管理');
  await page.getByRole('button', { name: '添加成员', exact: true }).click();
  let layer = await expectCentered(page, '添加成员');
  expect(layer.inner.width).toBeLessThanOrEqual(540);
  await closeLayer(page);

  // 权限管理 → 角色权限 → 编辑角色 → 完成 → 保存确认（自建 confirm-backdrop 的确认弹窗）
  await page.getByRole('button', { name: '角色权限', exact: true }).click();
  const permissionModal = page.locator('.permission-modal');
  await expect(permissionModal).toBeVisible();
  await expectCentered(page, '角色权限');
  await permissionModal.getByRole('button', { name: /^编辑/ }).first().click();
  await permissionModal.getByRole('button', { name: /^展开财务管理/ }).click();
  await permissionModal.getByLabel('账户流水', { exact: true }).check();
  await permissionModal.getByRole('button', { name: '完成', exact: true }).click();
  const confirm = page.locator('.modal-backdrop.confirm-backdrop');
  await expect(confirm).toBeVisible();
  layer = await expectCentered(page, '权限保存确认');
  expect(layer.cls).toContain('confirm-backdrop');
  // 取消后回到角色权限弹窗，再关闭。
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(permissionModal).toBeVisible();
  await permissionModal.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(permissionModal).toHaveCount(0);

  // 客户管理 → 添加客户（Modal，主区居中内容列外的遮罩不能被 .main > * 压窄）
  await go(page, null, '客户管理');
  await page.getByRole('button', { name: '添加客户', exact: true }).click();
  await expectCentered(page, '添加客户');
  await closeLayer(page);

  // 财务管理 → 资金账户管理 → 账户管理 → 新增账户
  await go(page, '财务管理', '资金账户管理');
  await page.getByRole('tab', { name: '账户管理' }).click();
  await page.getByRole('button', { name: '新增账户', exact: true }).click();
  await expectCentered(page, '新增账户');
  await closeLayer(page);

  // 财务管理 → 借款还款管理 → 登记记录
  await go(page, '财务管理', '借款还款管理');
  await page.getByRole('button', { name: /登记记录/ }).click();
  await expectCentered(page, '登记借款记录');
  await closeLayer(page);

  // 公司费用管理 → 添加日常费用（Modal）
  await go(page, '公司台账管理', '公司费用管理');
  await page.getByRole('button', { name: '添加日常费用', exact: true }).click();
  await expectCentered(page, '添加日常费用');
  await closeLayer(page);

  // 进销存管理 → 商品管理 → 新增商品（inventory-overlay/dialog）
  await go(page, '进销存管理', '商品管理');
  await page.getByRole('button', { name: '新增商品', exact: true }).click();
  layer = await expectCentered(page, '新增商品');
  expect(layer.cls).toBe('inventory-overlay');
  await closeLayer(page);

  // 商品管理 → 分类管理（inventory-overlay 的较矮弹窗）
  await page.getByRole('button', { name: '分类管理', exact: true }).click();
  await expectCentered(page, '分类管理');
  await closeLayer(page);

  // 采购入库 → 单据详情（inventory-overlay）
  await go(page, '进销存管理', '采购入库');
  await page.locator('.inventory-purchase-table').getByRole('button', { name: '详情', exact: true }).first().click();
  await expectCentered(page, '采购单据详情');
  await closeLayer(page);

  // 退货管理 → 添加客户退货（inventory-overlay）
  await go(page, '进销存管理', '退货管理');
  await page.getByRole('button', { name: '添加客户退货', exact: true }).click();
  await expectCentered(page, '添加客户退货');
  await closeLayer(page);

  // 交互不变：点遮罩关闭（Modal 基座）；Esc 不关闭 Modal（既有行为）。
  await go(page, null, '权限管理');
  await page.getByRole('button', { name: '添加成员', exact: true }).click();
  const backdrop = page.locator('.modal-backdrop');
  await expectCentered(page, '添加成员（遮罩点击前）');
  await backdrop.click({ position: { x: 4, y: 4 } });
  await expect(backdrop).toHaveCount(0);

  // 交互不变：inventory-overlay 点遮罩关闭。
  await go(page, '进销存管理', '商品管理');
  await page.getByRole('button', { name: '新增商品', exact: true }).click();
  await expect(page.locator('.inventory-overlay')).toHaveCount(1);
  await page.locator('.inventory-overlay').click({ position: { x: 4, y: 4 } });
  await expect(page.locator('.inventory-overlay')).toHaveCount(0);
});

test('1400 / 1024 / 390 三档视口下弹窗仍居中且不越界', async ({ page }) => {
  test.setTimeout(120000);
  for (const viewport of [{ width: 1400, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await login(page);
    await go(page, null, '权限管理');
    await page.getByRole('button', { name: '添加成员', exact: true }).click();
    const layer = await expectCentered(page, `${viewport.width} 添加成员`);
    expect(layer.inner.width).toBeLessThanOrEqual(viewport.width - 24);
    await closeLayer(page);
    await go(page, null, '客户管理');
    await page.getByRole('button', { name: '添加客户', exact: true }).click();
    await expectCentered(page, `${viewport.width} 添加客户`);
    await closeLayer(page);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(viewport.width + 1);
  }
});
