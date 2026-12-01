import React from 'react';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PaymentRecordRow } from '../../src/components/ModulePages';

it('keeps rejected receipt text red inside the real records table cascade', async () => {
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
