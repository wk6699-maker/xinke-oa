import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('purchase action cell contains all four draft actions', async ({ page }, testInfo) => {
  for (const width of [1340, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.setContent(`<style>body{margin:8px}.inventory-table-wrap{overflow-x:auto}button{padding:8px 12px;border:1px solid}</style><div class="inventory-table-wrap inventory-purchase-table"><table><thead><tr>${['单号','业务','日期','供应商','商品数量','状态','采购金额','付款状态','发票状态','版本','操作员','操作'].map(label => `<th>${label}</th>`).join('')}</tr></thead><tbody><tr>${['202611190001','采购入库','2026-11-19','六三','10','草稿','5000.00','待核实','13%专票','2','王科'].map(label => `<td>${label}</td>`).join('')}<td><div class="inventory-actions">${['详情','编辑','确认单据','取消草稿'].map(label => `<button aria-label="${label}"><svg width="16" height="16"></svg></button>`).join('')}</div></td></tr></tbody></table></div>`);
    await page.addStyleTag({ content: readFileSync('src/components/InventoryPanel.css', 'utf8') });
    const cell = page.locator('tbody td:last-child');
    expect(await cell.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return [...element.querySelectorAll('button')].every(button => {
        const box = button.getBoundingClientRect();
        return box.left >= bounds.left && box.right <= bounds.right;
      });
    })).toBe(true);
    await page.locator('.inventory-table-wrap').evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await expect(page.getByRole('button', { name: '取消草稿', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`purchase-actions-${width}.png`) });
  }
});
