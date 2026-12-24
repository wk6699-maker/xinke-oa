import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CustomerFeeInvoiceRecordsDialog } from '../../src/components/CustomerFeeInvoiceRecordsDialog';
import type { InventoryData } from '../../src/types/inventory';

const feeSource = { sourceType: 'fee' as const, sourceId: 'fee', documentId: 'fee-doc', direction: 'customer' as const, partyId: 'client', expectedMinor: 100000, registeredMinor: 100000, remainingMinor: 0, version: 1, label: '工程施工', invoiceType: 'vat3General', date: '2026-11-15', recordNumber: 'SF-1' };

type Actions = {
  canEditInvoice?: boolean;
  canDeleteInvoice?: boolean;
  canDeleteVoided?: boolean;
  onEditInvoice?: (invoiceId: string) => void;
  onDeleteInvoice?: (invoiceId: string) => Promise<boolean>;
  onDeleteVoided?: (invoiceId: string) => Promise<boolean>;
};

function render(overrides: Partial<InventoryData> = {}, source = feeSource, actions: Actions = {}) {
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
  return renderToStaticMarkup(createElement(CustomerFeeInvoiceRecordsDialog, { source, data, onClose: () => {}, ...actions }));
}

it('shows only this fee record\'s invoices, the totals and stays read-only when the caller passes no action handlers', () => {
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

it('adds edit and delete buttons after the note column when the caller passes permissions and handlers', () => {
  const html = render({}, feeSource, { canEditInvoice: true, canDeleteInvoice: true, canDeleteVoided: true, onEditInvoice: () => {}, onDeleteInvoice: async () => true, onDeleteVoided: async () => true });
  expect(html).toContain('>操作<');
  expect(html).toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).toContain('aria-label="删除发票 MANUAL-1"');
  expect(html).not.toContain('修改发票 OTHER-1');
  expect(html.indexOf('>备注<')).toBeLessThan(html.indexOf('>操作<'));
});

it('keeps the action column read-only when the caller has no permission flags', () => {
  const html = render({}, feeSource, { onEditInvoice: () => {}, onDeleteInvoice: async () => true, onDeleteVoided: async () => true });
  expect(html).not.toContain('>操作<');
  expect(html).not.toContain('修改发票');
  expect(html).not.toContain('删除发票');
});

it('only offers the delete action for a voided invoice when the caller can delete voided records but not active ones', () => {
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
  } }, feeSource, { canDeleteVoided: true, onDeleteVoided: async () => true });
  expect(html).toContain('>操作<');
  expect(html).toContain('aria-label="删除发票 MANUAL-1"');
  expect(html).not.toContain('aria-label="删除发票 MANUAL-2"');
  expect(html).not.toContain('修改发票');
});
