import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CustomerFeeInvoiceRow } from '../../src/components/CustomerFeeInvoiceRow';
import type { InventoryData } from '../../src/types/inventory';

it('客户费用行操作列只保留查看、登记图标按钮（可访问名不变），登记按钮在待开为 0 或无登记权限时隐藏', () => {
  const source = { sourceType: 'fee' as const, sourceId: 'fee', documentId: 'doc', direction: 'customer' as const, partyId: 'client', expectedMinor: 100000, registeredMinor: 25000, remainingMinor: 75000, version: 1, label: '工程施工', invoiceType: 'vat3General', date: '2026-11-15', recordNumber: 'SF-1' };
  const render = (permissions: string[], remainingMinor = source.remainingMinor) => renderToStaticMarkup(createElement(CustomerFeeInvoiceRow, {
    source: { ...source, remainingMinor }, data: { permissions, clients: [{ id: 'client', company: '客户A' }] } as InventoryData, busy: false, onRegister: () => {}, onView: () => {}, onOpenClient: () => {},
  }));
  const actions = (html: string) => html.match(/<td[^>]*class="invoice-fee-actions"[^>]*>(.*?)<\/td>/)?.[1] ?? '';
  const html = render(['invoiceLedgerView', 'invoiceLedgerCreate']);
  expect(html).toContain('<td class="invoice-fee-actions">');
  expect(actions(html)).toMatch(/<button[^>]*aria-label="查看"[^>]*title="查看"[^>]*><svg[^>]*>.*?<\/svg><\/button>/);
  expect(actions(html)).toMatch(/<button[^>]*aria-label="登记"[^>]*title="登记"[^>]*><svg[^>]*>.*?<\/svg><\/button>/);
  expect(actions(html)).not.toContain('登记开票');
  expect(actions(html)).not.toContain('>查看');
  expect(actions(html)).not.toContain('>登记');
  expect(actions(html).match(/<button/g)).toHaveLength(2);
  expect(actions(html).match(/<svg/g)).toHaveLength(2);
  expect(actions(render(['invoiceLedgerView', 'invoiceLedgerCreate'], 0))).not.toContain('aria-label="登记"');
  expect(actions(render(['invoiceLedgerView']))).not.toContain('aria-label="登记"');
  expect(actions(render(['invoiceLedgerView']))).toContain('aria-label="查看"');
});
