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

it('shows the registered quantity column for purchase records only, with legacy precision normalised', () => {
  const source = { sourceType: 'cost' as const, sourceId: 'cost', documentId: 'cost-doc', direction: 'purchase' as const, partyId: 'supplier', expectedMinor: 100000, version: 1, label: '施工费用' };
  const data = {
    permissions: ['invoiceLedgerView', 'invoiceLedgerCreate', 'inventoryPurchaseView', 'inventoryCost'], clients: [], products: [], documents: [], invoiceEntries: [],
    suppliers: [{ id: 'supplier', name: 'Supplier A' }], invoiceManualSources: [source], invoiceRegistryVersion: 3,
    invoiceModel: {
      schemaVersion: 2,
      invoices: [
        { id: 'invoice-new', direction: 'purchase', amountMinor: 50000, status: 'active', version: 2, number: 'PURCHASE-1', date: '2026-12-01', invoiceType: 'vat3General', note: '按件登记', partyId: 'supplier', attachments: [] },
        { id: 'invoice-legacy', direction: 'purchase', amountMinor: 20000, status: 'active', version: 2, number: 'PURCHASE-2', date: '2026-12-02', invoiceType: 'vat3General', note: '历史精度', partyId: 'supplier', attachments: [] },
      ],
      allocations: [
        { id: 'allocation-new', invoiceId: 'invoice-new', sourceType: 'cost', sourceId: 'cost', documentId: 'cost-doc', amountMinor: 50000, quantityUnits: 1500, quantityPrecision: 3 },
        { id: 'allocation-legacy', invoiceId: 'invoice-legacy', sourceType: 'cost', sourceId: 'cost', documentId: 'cost-doc', amountMinor: 20000, quantityUnits: 2, quantityPrecision: 0 },
      ],
      issues: [],
    },
  } as unknown as InventoryData;
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data, initialSource: source, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
  expect(html).toContain('登记数量');
  const rows = html.match(/<tbody>.*<\/tbody>/)?.[0] || '';
  // 新登记 1500 千分位 = 1.5；历史按商品精度 0 记的 2 件换算为 2。
  expect(rows).toMatch(/PURCHASE-1<\/td>.*?<\/td><td>1\.5<\/td>/);
  expect(rows).toMatch(/PURCHASE-2<\/td>.*?<\/td><td>2<\/td>/);
});

it('does not show the registered quantity column for customer invoice records', () => {
  const html = render();
  // 「登记数量」只出现在下方业务来源表里；记录卡片表头不含该列。
  const card = html.match(/<table class="invoice-record-table"[^>]*>.*?<\/thead>/)?.[0] || '';
  expect(card).not.toContain('登记数量');
  expect(card).toContain('已分配金额');
});

const actions = { onEditInvoice: () => {}, onDeleteInvoice: async () => true, onDeleteVoided: async () => true };

function renderWithActions(overrides: Partial<InventoryData> = {}) {
  const data = {
    permissions: ['invoiceLedgerView', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete', 'inventoryDispatchView', 'inventorySalePrice', 'clients'],
    clients: [{ id: 'client', company: 'Customer A' }], suppliers: [], products: [], documents: [], invoiceEntries: [],
    invoiceManualSources: [customerSource], invoiceRegistryVersion: 7,
    invoiceModel: {
      schemaVersion: 2,
      invoices: [{ id: 'invoice-1', direction: 'customer', amountMinor: 50000, status: 'active', version: 2, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '已开一半', partyId: 'client', attachments: [] }],
      allocations: [{ id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', amountMinor: 50000 }],
      issues: [],
    },
    ...overrides,
  } as unknown as InventoryData;
  return renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data, initialSource: customerSource, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [], ...actions,
  }));
}

it('ticket 46: offers edit and delete after remarks when callbacks and permissions are present', () => {
  const html = renderWithActions();
  expect(html).toContain('>操作<');
  expect(html.indexOf('>备注<')).toBeLessThan(html.indexOf('>操作<'));
  expect(html).toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).toContain('aria-label="删除发票 MANUAL-1"');
});

it('ticket 46: hides the action column when the user lacks edit and delete permissions', () => {
  const html = renderWithActions({ permissions: ['invoiceLedgerView', 'invoiceLedgerCreate', 'inventoryDispatchView', 'inventorySalePrice', 'clients'] });
  expect(html).not.toContain('>操作<');
  expect(html).not.toContain('修改发票');
  expect(html).not.toContain('删除发票');
});

it('ticket 46: voided invoices offer delete only, never edit', () => {
  const html = renderWithActions({ invoiceModel: {
    schemaVersion: 2,
    invoices: [{ id: 'invoice-1', direction: 'customer', amountMinor: 50000, status: 'voided', version: 3, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '作废', partyId: 'client', attachments: [], voidedAt: '2026-12-24T00:00:00.000Z' }],
    allocations: [], issues: [],
  } });
  expect(html).toContain('已作废');
  expect(html).toContain('aria-label="删除发票 MANUAL-1"');
  expect(html).not.toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).toContain('>操作<');
});

it('ticket 46: correcting an invoice opens a prefilled dialog with read-only direction and counterparty', () => {
  const data = {
    permissions: ['invoiceLedgerView', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete', 'inventoryDispatchView', 'inventorySalePrice', 'clients'],
    clients: [{ id: 'client', company: 'Customer A' }], suppliers: [], products: [], documents: [], invoiceEntries: [],
    invoiceManualSources: [customerSource], invoiceRegistryVersion: 7,
    invoiceModel: {
      schemaVersion: 2,
      invoices: [{ id: 'invoice-1', direction: 'customer', amountMinor: 50000, status: 'active', version: 2, number: 'MANUAL-1', date: '2026-12-01', invoiceType: 'vat3General', note: '已开一半', partyId: 'client', attachments: [] }],
      allocations: [{ id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', amountMinor: 50000 }],
      issues: [],
    },
  } as unknown as InventoryData;
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data, editInvoiceId: 'invoice-1', busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [], ...actions,
  }));
  expect(html).toContain('更正发票登记');
  expect(html).not.toContain('多业务登记发票');
  expect(html).toMatch(/<input aria-label="登记类型" readOnly="" value="客户开票"/);
  expect(html).toMatch(/<input aria-label="往来单位" readOnly="" value="Customer A"/);
  expect(html).toContain('value="MANUAL-1"');
  expect(html).toContain('value="500.00"');
  expect(html).toContain('value="已开一半"');
  expect(html).toContain('aria-label="修改发票 MANUAL-1"');
  expect(html).toContain('aria-label="删除发票 MANUAL-1"');
});
