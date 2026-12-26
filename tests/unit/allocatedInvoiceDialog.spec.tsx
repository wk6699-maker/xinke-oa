import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AllocatedInvoiceDialog } from '../../src/components/AllocatedInvoiceDialog';
import { businessInvoiceSource } from '../../src/services/businessInvoiceSources';
import type { InventoryData } from '../../src/types/inventory';

const inventory = {
  permissions: ['invoiceLedgerView', 'inventoryDispatchView', 'inventorySalePrice', 'clients'],
  clients: [{ id: 'client', company: 'Customer A' }, { id: 'other', company: 'Customer B' }],
  suppliers: [], products: [{ id: 'product', name: 'Server', precision: 0 }],
  documents: ['first', 'second', 'other'].map(id => ({
    id, kind: 'dispatch', mode: 'sale', status: 'confirmed', version: 1,
    clientId: id === 'other' ? 'other' : 'client',
    lines: [{ id: `${id}-line`, productId: 'product', quantity: 1, amount: 10000, invoiceStatus: 'vat13Special' }],
  })), invoiceEntries: [],
} as unknown as InventoryData;

function render(initialSource?: ReturnType<typeof businessInvoiceSource>) {
  return renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data: inventory, initialDirection: 'customer', initialSource,
    busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
}

it('defaults customer ledger registration to customer invoices', () => {
  expect(render()).toContain('<option value="customer" selected="">');
});

it('does not assume 13 percent before choosing a business', () => {
  expect(render()).not.toContain('<option value="vat13Special" selected="">');
  expect(render()).toContain('请选择发票票种');
});

it.each(['vat1General', 'vat3Special', 'vat6Special', 'vat9Special', 'vat13Special'])('defaults to the selected inventory invoice status %s', invoiceType => {
  const data = { ...inventory, documents: inventory.documents.map(document => ({ ...document, lines: document.lines.map(line => ({ ...line, invoiceStatus: invoiceType })) })) } as InventoryData;
  const initialSource = businessInvoiceSource(data, { sourceType: 'dispatchLine', documentId: 'first', sourceId: 'first-line' });
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, { data, initialSource, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [] }));
  expect(html).toContain(`<option value="${invoiceType}" selected="">`);
});

it('defaults manual supplier costs to their invoice type', () => {
  const source = { sourceType: 'cost' as const, sourceId: 'cost', documentId: 'cost-doc', direction: 'purchase' as const, partyId: 'supplier', expectedMinor: 10000, version: 1, label: '施工费用', invoiceType: 'vat1General' };
  const data = { ...inventory, suppliers: [{ id: 'supplier', name: 'Supplier A', archived: false }], invoiceManualSources: [source] } as InventoryData;
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, { data, initialSource: source, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [] }));
  expect(html).toContain('<option value="vat1General" selected="">');
});

it('uses the purchase supplier searchable picker for counterparties', () => {
  const html = render();
  expect(html).toContain('class="inventory-product-combobox"');
  expect(html).toContain('role="combobox" aria-label="往来单位"');
  expect(html).toContain('placeholder="请选择或输入客户名称"');
  const purchase = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data: { ...inventory, suppliers: [{ id: 'supplier', name: 'Supplier A', archived: false }] } as InventoryData,
    initialDirection: 'purchase', busy: false, error: '',
    onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
  expect(purchase).toContain('placeholder="请选择或输入上下游名称"');
});

it('preselects the clicked business while offering additional businesses of the same customer', () => {
  const source = businessInvoiceSource(inventory, { sourceType: 'dispatchLine', documentId: 'first', sourceId: 'first-line' });
  expect(source).toBeDefined();
  const html = render(source);
  expect(html).toContain('value="Customer A"');
  expect(html).toMatch(/aria-label="选择 first first-line"[^>]*checked=""/);
  expect(html).toContain('aria-label="选择 second second-line"');
  expect(html).not.toContain('aria-label="选择 other other-line"');
  expect(html).toContain('aria-label="分配金额 first-line"');
});

it('shows customer fees and independent sales but excludes linked dispatches', () => {
  const data = { ...inventory, fees: [{ id: 'fee', docId: 'fee-doc', clientId: 'client', fee: 100, feeType: '工程施工' }],
    invoiceManualSources: [{ sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', direction: 'customer', partyId: 'client', expectedMinor: 10000, version: 1, label: '工程施工' }],
    documents: [
      { ...inventory.documents[0], id: 'linked', mode: 'linked', feeDocId: 'fee-doc', lines: [{ ...inventory.documents[0].lines[0], id: 'linked-line' }] },
      { ...inventory.documents[1], id: 'sale', mode: 'sale', feeDocId: 'sale-fee', lines: [{ ...inventory.documents[1].lines[0], id: 'sale-line' }] },
    ],
  } as InventoryData;
  const initialSource = businessInvoiceSource(data, { sourceType: 'fee', documentId: 'fee-doc', sourceId: 'fee' });
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, { data, initialSource, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [] }));
  expect(html).toContain('data-invoice-parent="fee-doc"');
  expect(html).not.toContain('data-invoice-child="fee-doc"');
  expect(html).not.toContain('aria-label="选择 linked linked-line"');
  expect(html).toContain('aria-label="选择 sale sale-line"');
  expect(html).not.toContain('data-invoice-child="sale-fee"');
});

it('corrects an allocated invoice with editable amount and business sources, keeping the three column layout', () => {
  const data = {
    ...inventory,
    permissions: ['invoiceLedgerView', 'invoiceLedgerEdit', 'invoiceLedgerVoid', 'invoiceLedgerDelete', 'inventoryDispatchView', 'inventorySalePrice', 'clients'],
    invoiceRegistryVersion: 5,
    invoiceModel: {
      schemaVersion: 2,
      invoices: [{ id: 'invoice-1', direction: 'customer', amountMinor: 10000, status: 'active', version: 2, number: 'MANUAL-EDIT', date: '2026-12-01', invoiceType: 'vat13Special', note: '原备注', partyId: 'client', attachments: [] }],
      allocations: [{ id: 'allocation-1', invoiceId: 'invoice-1', sourceType: 'dispatchLine', sourceId: 'first-line', documentId: 'first', amountMinor: 10000, quantityUnits: 1, quantityPrecision: 0 }],
      issues: [],
    },
  } as unknown as InventoryData;
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data, editInvoiceId: 'invoice-1', busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
  expect(html).toContain('更正发票登记');
  expect(html).toContain('invoice-form-grid');
  expect(html).not.toContain('更正原因');
  expect(html).toContain('搜索单据、商品、型号或费用记录');
  expect(html).toContain('业务来源分页');
  expect(html).toContain('aria-label="登记类型" readOnly="" value="客户开票"');
  expect(html).toContain('aria-label="往来单位" readOnly="" value="Customer A"');
  expect(html).toMatch(/<label>发票号码<input[^>]*value="MANUAL-EDIT"[^>]*>/);
  expect(html).not.toMatch(/<label>发票号码<input[^>]*readOnly/);
  expect(html).toMatch(/<label>发票总金额<input[^>]*value="100.00"[^>]*>/);
  expect(html).not.toMatch(/<label>发票总金额<input[^>]*readOnly/);
  // 记录卡片在表单字段之前，且「保存登记」按钮仍在。
  expect(html.indexOf('invoice-record-card')).toBeLessThan(html.indexOf('invoice-form-grid'));
  expect(html).toContain('保存登记');
  expect(html).not.toContain('更新业务来源');
});

it('uses the same three column layout with the record card on top for new invoice registration', () => {
  const data = {
    ...inventory,
    permissions: ['invoiceLedgerView', 'invoiceLedgerCreate', 'inventoryDispatchView', 'inventorySalePrice', 'clients'],
    invoiceRegistryVersion: 1,
    invoiceModel: { schemaVersion: 2, invoices: [], allocations: [], issues: [] },
    invoiceManualSources: [{ sourceType: 'fee', sourceId: 'fee', documentId: 'fee-doc', direction: 'customer', partyId: 'client', expectedMinor: 10000, version: 1, label: '工程施工' }],
  } as unknown as InventoryData;
  const source = businessInvoiceSource(data, { sourceType: 'fee', documentId: 'fee-doc', sourceId: 'fee' });
  const html = renderToStaticMarkup(createElement(AllocatedInvoiceDialog, {
    data, initialSource: source, busy: false, error: '', onClose: () => {}, onSave: async () => true, onUpload: async () => [],
  }));
  expect(html).toContain('多业务登记发票');
  expect(html).toContain('invoice-form-grid');
  expect(html).toContain('搜索单据、商品、型号或费用记录');
  expect(html.indexOf('invoice-record-card')).toBeLessThan(html.indexOf('invoice-form-grid'));
  expect(html).toMatch(/<label>发票总金额<input[^>]*value="100.00"[^>]*>/);
  expect(html).not.toMatch(/<label>发票总金额<input[^>]*readOnly/);
});
