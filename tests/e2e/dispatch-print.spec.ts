import { test, expect } from '@playwright/test';
import { dispatchPrintHtml } from '../../src/services/dispatchPrint';
import type { InventoryData, InventoryDocument } from '../../src/types/inventory';

test('出库单打印分页、汇总及价格权限', async ({ page }) => {
  const data = { products: [{ id: 'p', name: '光纤收发设备', specification: 'MODEL-811G3-3KM', unit: '台' }], clients: [{ id: 'c', company: '测试客户' }] } as unknown as InventoryData;
  const doc = { id: 'XS-2026-001', kind: 'dispatch', status: 'confirmed', clientId: 'c', date: '2026-11-15', mode: 'sale', note: '交付验收', lines: Array.from({ length: 9 }, (_, index) => ({ productId: 'p', quantity: 2, unitPrice: 8, serials: [{ serial: `SN-${index + 1}`, mac: '' }], deviceIds: [] })) } as unknown as InventoryDocument;
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.setContent(dispatchPrintHtml(doc, data, '测试操作员', true));
  await expect(page.locator('section')).toHaveCount(2);
  await expect(page.locator('section').first()).toContainText('本页小计：128.00 元');
  await expect(page.locator('section').last()).toContainText('本页小计：16.00 元');
  await expect(page.locator('section').last()).toContainText('整单合计：144.00 元');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/dispatch-print.png', fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('navigation', { name: '打印操作' })).toBeHidden();
  const pdf = await page.pdf({ preferCSSPageSize: true });
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  await page.setContent(dispatchPrintHtml(doc, data, '测试操作员', false));
  await expect(page.getByRole('columnheader', { name: '销售单价' })).toHaveCount(0);
  await expect(page.getByText(/整单合计/)).toHaveCount(0);
});

test('点击打印打开独立预览，不自动打印，关闭不影响原页面', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const modulePath = '/src/services/dispatchPrint.ts';
    const { printDispatch } = await import(/* @vite-ignore */ modulePath);
    const button = document.createElement('button');
    button.textContent = '测试打印预览';
    button.onclick = () => printDispatch({ id: 'XS-PREVIEW', kind: 'dispatch', status: 'confirmed', date: '2026-11-15', mode: 'sale', lines: [{ productId: 'p', quantity: 1, unitPrice: 10, serials: [] }] }, { products: [], clients: [] }, '操作员', true);
    document.body.append(button);
  });
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: '测试打印预览' }).click();
  const popup = await popupPromise;
  await expect(popup.getByRole('heading', { name: '商品出库单' })).toBeVisible();
  await expect(popup.getByRole('button', { name: '打印 / 保存 PDF' })).toBeVisible();
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await popup.evaluate(() => { window.print = () => { document.body.dataset.printed = 'yes'; }; });
  await expect(popup.locator('body')).not.toHaveAttribute('data-printed', 'yes');
  await popup.getByRole('button', { name: '打印 / 保存 PDF' }).click();
  await expect(popup.locator('body')).toHaveAttribute('data-printed', 'yes');
  const closed = popup.waitForEvent('close');
  await popup.getByRole('button', { name: '关闭', exact: true }).click();
  await closed;
  expect(page.isClosed()).toBe(false);
});
