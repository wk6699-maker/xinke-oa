import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AllocatedInvoiceDialog } from '../../src/components/AllocatedInvoiceDialog';
import type { InventoryData } from '../../src/types/inventory';

const customerSource = { sourceType: 'fee' as const, sourceId: 'fee', documentId: 'fee-doc', direction: 'customer' as const, partyId: 'client', expectedMinor: 100000, version: 1, label: '工程施工' };

function render(overrides: Partial<InventoryData> = {}, source = customerSource) {
  const data = {
    permissions: ['invoiceLedgerView', 'invoiceLedgerCreate', 'inventoryDispatchView', 'inventorySalePrice', 'clients'],
    clients: [{ id: 'client', company: 'Customer A' }], suppliers: [], products: [], documents: [], invoiceEntries: [],
    invoiceManualSources: [customerSource],
    invoiceRegistryVersion: 7,
    invoiceModel: {
      schemaVersion: 2,
      invoices: [{ id: 'invoice-1', direction: 'customer', amountMinor: 50000, status: 'active', version: 2, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '已开一半', partyId: 'client', attachments: [] }],
      allocations: [{ id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', amountMinor: 50000 }],
      issues: [],
    },
    ...overrides,
  } as unknown as InventoryData;
  return renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data, initialSource: source, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
}

it('shows registered customer invoices with the registered expected and remaining totals', () => {
  const html = render();
  expect(html).toContain('已开票记录');
  expect(html).toContain('已开票 ¥500.00 · 应开 ¥1,000.00 · 待开 ¥500.00');
  expect(html).toContain('MANUAL-1');
  expect(html).toContain('已开一半');
  // 票 40：记录卡片纯只读，没有修改 / 删除按钮，也没有「操作」列。
  expect(html).not.toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).not.toContain('aria-label="删除发票 MANUAL-1"');
  expect(html).not.toContain('>操作<');
});

it('keeps voided invoices visible without any edit or delete action', () => {
  const html = render({
    invoiceModel: {
      schemaVersion: 2,
      invoices: [{ id: 'invoice-1', direction: 'customer', amountMinor: 50000, status: 'voided', version: 3, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '作废', partyId: 'client', attachments: [] }],
      allocations: [], issues: [],
    },
  });
  expect(html).toContain('已作废');
  expect(html).not.toContain('aria-label="删除发票 MANUAL-1"');
  expect(html).not.toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).not.toContain('>操作<');
});

it('shows the empty state when the counterparty has no invoice records', () => {
  const html = render({ invoiceModel: { schemaVersion: 2, invoices: [], allocations: [], issues: [] } });
  expect(html).toContain('暂无已开票记录');
  expect(html).toContain('已开票 ¥0.00 · 应开 ¥1,000.00 · 待开 ¥1,000.00');
});

it('titles the purchase direction as received invoice records', () => {
  const source = { sourceType: 'cost' as const, sourceId: 'cost', documentId: 'cost-doc', direction: 'purchase' as const, partyId: 'supplier', expectedMinor: 10000, version: 1, label: '施工费用' };
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data: {
      permissions: ['invoiceLedgerView', 'invoiceLedgerEdit', 'invoiceLedgerVoid'], clients: [], products: [], documents: [], invoiceEntries: [],
      suppliers: [{ id: 'supplier', name: 'Supplier A' }], invoiceManualSources: [source], invoiceRegistryVersion: 3,
      invoiceModel: { schemaVersion: 2, invoices: [], allocations: [], issues: [] },
    } as unknown as InventoryData,
    initialSource: source, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
  expect(html).toContain('已收票记录');
  expect(html).toContain('暂无已收票记录');
});
