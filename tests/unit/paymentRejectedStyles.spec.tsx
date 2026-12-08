import React from 'react';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PaymentRecordRow } from '../../src/components/ModulePages';

/**
 * 这条用例验的是 8 个样式文件的层叠结果，必须在真实浏览器里算 computed style。
 *
 * 浏览器来源分两种环境：
 * - 232（Ubuntu）：Playwright 浏览器已装好，走本文件的 Playwright 分支，完整执行。
 * - 本机（macOS）：按项目约定不装 Playwright 浏览器，同一断言由
 *   `scripts/ego/payment-rejected-styles.ego.mjs` 在 ego-lite 里执行。
 *   此时这里跳过，避免把「本机没装浏览器」误报成样式回归。
 */
const PLAYWRIGHT_BROWSERS_PRESENT = (() => {
  try {
    // chromium.executablePath() 在未安装时也会返回路径，所以直接检查文件是否存在。
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

it.skipIf(!PLAYWRIGHT_BROWSERS_PRESENT)('keeps rejected receipt text red inside the real records table cascade', async () => {
  const styles = ['tokens.css', 'styles.css', 'permission-panel-overrides.css', 'dashboard-overrides.css', 'region-directory.css', 'ui-ux-overrides.css', 'record-attachments.css', 'mobile-overrides.css']
    .map(file => readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')).join('\n');
  const row = renderToStaticMarkup(<PaymentRecordRow
    record={{ id: 'receipt', docId: '20260710001', paymentDate: '2026-11-25', method: '银行转账', amount: 10000, note: '备注', operatorName: '操作员', receiptReview: { status: 'rejected', version: 1, accountId: 'bank', rejectionReason: '原因' }, attachments: [{ id: 'proof', name: '凭证.txt', url: '/proof.txt' }] }}
    formatMoney={String} canEdit canDelete onEdit={() => {}} onDelete={() => {}}
  />);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>${styles}</style><div class="app-shell"><div class="records-table">${row}</div></div>`);
    const colors = await page.locator('.payment-rejected-row').evaluate(element =>
      [...element.querySelectorAll('strong, small, span, a, button:not(:disabled)')].map(item => ({ text: item.textContent, color: getComputedStyle(item).color })));
    expect(colors.length).toBeGreaterThan(5);
    expect(colors.filter(item => item.color !== 'rgb(220, 38, 38)')).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30000);

it.skipIf(PLAYWRIGHT_BROWSERS_PRESENT)('本机无 Playwright 浏览器时，由 ego 脚本承担同一断言', () => {
  // 这条用例的作用是留下可追溯的说明，并让「跳过」在报告里显式可见，
  // 而不是让整个文件静默不出现。真正的断言在 scripts/ego/payment-rejected-styles.ego.mjs。
  expect(existsSync(new URL('../../scripts/ego/payment-rejected-styles.ego.mjs', import.meta.url))).toBe(true);
});
