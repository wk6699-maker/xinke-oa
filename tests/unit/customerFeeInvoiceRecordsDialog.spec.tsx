import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CustomerFeeInvoiceRecordsDialog } from '../../src/components/CustomerFeeInvoiceRecordsDialog';
import type { InventoryData } from '../../src/types/inventory';

const feeSource = { sourceType: 'fee' as const, sourceId: 'fee', documentId: 'fee-doc', direction: 'customer' as const, partyId: 'client', expectedMinor: 100000, registeredMinor: 100000, remainingMinor: 0, version: 1, label: '工程施工', invoiceType: 'vat3General', date: '2026-11-15', recordNumber: 'SF-1' };

function render(overrides: Partial<InventoryData> = {}, source = feeSource, extra: Record<string, unknown> = {}) {
  const data = {
    permissions: ['invoiceLedgerView', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete'],
    clients: [{ id: 'client', company: 'Customer A' }], suppliers: [], products: [], documents: [], invoiceEntries: [],
    invoiceManualSources: [feeSource],
    invoiceRegistryVersion: 7,
    invoiceModel: {
      schemaVersion: 2,
      invoices: [
        { id: 'invoice-1', direction: 'customer', amountMinor: 100000, status: 'active', version: 2, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '已开完', partyId: 'client', attachments: [] },
        { id: 'invoice-2', direction: 'customer', amountMinor: 50000, status: 'active', version: 2, number: 'OTHER-1', date: '2026-12-02', invoiceType: 'vat3General', note: '别的费用', partyId: 'client', attachments: [] },
      ],
      allocations: [
        { id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', amountMinor: 100000 },
        { id: 'allocation-2', invoiceId: 'invoice-2', sourceType: 'fee', sourceId: 'other-fee', documentId: 'other-doc', amountMinor: 50000 },
      ],
      issues: [],
    },
    ...overrides,
  } as unknown as InventoryData;
  return renderToStaticMarkup(createElement(CustomerFeeInvoiceRecordsDialog, { source, data, onClose: () => {}, ...extra }));
}

it('shows only this fee record\'s invoices and the totals, read-only', () => {
  const html = render();
  expect(html).toContain('已开票记录 · fee-doc');
  expect(html).toContain('已开票 ¥1,000.00 · 应开 ¥1,000.00 · 待开 ¥0.00');
  expect(html).toContain('MANUAL-1');
  expect(html).not.toContain('OTHER-1');
  expect(html).toContain('已开完');
  expect(html).not.toContain('>操作<');
  expect(html).not.toContain('修改发票');
  expect(html).not.toContain('删除发票');
  expect(html).toContain('关闭已开票记录');
});

it('keeps the view entry readable when the record has no invoice yet (totals only, empty state)', () => {
  const html = render({ invoiceModel: { schemaVersion: 2, invoices: [], allocations: [], issues: [] } }, { ...feeSource, registeredMinor: 0, remainingMinor: 100000 });
  expect(html).toContain('暂无已开票记录');
  expect(html).toContain('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');
  expect(html).not.toContain('>操作<');
});

it('stays read-only when the caller does not pass action callbacks (the dialog itself has no permission logic)', () => {
  const html = render();
  expect(html).not.toContain('>操作<');
  expect(html).not.toContain('修改发票');
  expect(html).not.toContain('删除发票');
  expect(html).not.toContain('登记发票');
  expect(html.indexOf('>备注<')).toBeGreaterThan(-1);
});

it('ticket 46: shows the action column after remarks with edit and delete when callbacks and permissions are supplied', () => {
  const html = render({}, feeSource, {
    canEditInvoice: true, canDeleteInvoice: true, canDeleteVoided: true,
    onEditInvoice: () => {}, onDeleteInvoice: async () => true, onDeleteVoided: async () => true,
  });
  expect(html).toContain('>操作<');
  expect(html.indexOf('>备注<')).toBeLessThan(html.indexOf('>操作<'));
  expect(html).toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).toContain('aria-label="删除发票 MANUAL-1"');
});

it('ticket 46: hides the action column when the caller grants no edit or delete permission', () => {
  const html = render({}, feeSource, {
    canEditInvoice: false, canDeleteInvoice: false, canDeleteVoided: false,
    onEditInvoice: () => {}, onDeleteInvoice: async () => true, onDeleteVoided: async () => true,
  });
  expect(html).not.toContain('>操作<');
  expect(html).not.toContain('修改发票');
  expect(html).not.toContain('删除发票');
});

it('keeps voided invoices visible; without action callbacks they stay read-only', () => {
  const html = render({ invoiceModel: {
    schemaVersion: 2,
    invoices: [
      { id: 'invoice-1', direction: 'customer', amountMinor: 100000, status: 'voided', version: 3, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '已作废', partyId: 'client', attachments: [], voidedAt: '2026-12-24T00:00:00.000Z' },
      { id: 'invoice-3', direction: 'customer', amountMinor: 100000, status: 'active', version: 2, number: 'MANUAL-2', date: '2026-12-02', invoiceType: 'vat3General', note: '仍有效', partyId: 'client', attachments: [] },
    ],
    allocations: [
      { id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', amountMinor: 100000 },
      { id: 'allocation-3', invoiceId: 'invoice-3', sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', amountMinor: 100000 },
    ],
    issues: [],
  } });
  expect(html).toContain('MANUAL-1');
  expect(html).toContain('已作废');
  expect(html).not.toContain('>操作<');
  expect(html).not.toContain('修改发票');
  expect(html).not.toContain('删除发票');
});
