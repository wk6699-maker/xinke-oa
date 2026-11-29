import { expect, it } from 'vitest';
import { saleFeeInvoiceLinks, costPurchaseInvoiceLinks } from '../../server/invoice-business-links.mjs';
import { inventoryView, redactInventory } from '../../server/inventory.mjs';
import { businessInvoiceSource } from '../../src/services/businessInvoiceSources';
import type { InventoryData } from '../../src/types/inventory';

function fixture() {
  const payload = { records: [{ id: 'fee', docId: 'sale-doc', clientId: 'client', sourceId: 'dispatch' }] };
  const inventory = { products: [{ id: 'product', name: '商品', specification: '型号', precision: 0 }], documents: [{ id: 'dispatch', kind: 'dispatch', status: 'confirmed', mode: 'sale', feeDocId: 'sale-doc', clientId: 'client', version: 2, lines: [
    { id: 'line-a', productId: 'product', amount: 10000, quantity: 1, invoiceStatus: 'required' },
    { id: 'line-b', productId: 'product', amount: 20000, quantity: 2, invoiceStatus: 'required' },
  ] }] };
  return { payload, inventory };
}

it('projects exact sale line identities without creating a manual source or mutating data', () => {
  const { payload, inventory } = fixture();
  const before = structuredClone({ payload, inventory });
  expect(saleFeeInvoiceLinks(payload, inventory, () => {})).toEqual([{ sourceType: 'fee', sourceId: 'fee', documentId: 'sale-doc', sources: [
    { sourceType: 'dispatchLine', sourceId: 'line-a', documentId: 'dispatch', label: '商品 型号' },
    { sourceType: 'dispatchLine', sourceId: 'line-b', documentId: 'dispatch', label: '商品 型号' },
  ] }]);
  expect({ payload, inventory }).toEqual(before);
});

it('does not project unauthorized sales or guess a source from a matching product', () => {
  for (const denied of ['invoiceLedgerView', 'inventoryDispatchView', 'inventorySalePrice', 'clients', 'fee']) {
    const { payload, inventory } = fixture();
    expect(saleFeeInvoiceLinks(payload, inventory, key => { if (key === denied) throw new Error('FORBIDDEN'); })).toEqual([]);
  }
  const { payload, inventory } = fixture();
  payload.records[0].sourceId = 'missing';
  expect(saleFeeInvoiceLinks(payload, inventory, () => {})).toEqual([]);
});

function costFixture() {
  return {
    payload: { costs: [{ id: 'cost', docId: 'fee-doc', clientId: 'client', sourceId: 'dispatch', sourceLineId: 'out' }] },
    inventory: { products: [{ id: 'product', name: '商品', specification: '型号', precision: 0, serialized: true }],
      devices: [{ id: 'device', productId: 'product', sourceId: 'purchase' }],
      documents: [
        { id: 'dispatch', kind: 'dispatch', status: 'confirmed', clientId: 'client', feeDocId: 'fee-doc', version: 2, lines: [{ id: 'out', productId: 'product', quantity: 1, deviceIds: ['device'] }] },
        { id: 'purchase', kind: 'purchase', status: 'confirmed', supplierId: 'supplier', version: 2, lines: [{ id: 'in', productId: 'product', quantity: 1, amount: 10000, invoiceStatus: 'included', receivedDeviceIds: ['device'] }] },
      ],
    },
  };
}

it('cost references actual serialized procurement without generating another invoice allocation', () => {
  const { payload, inventory } = costFixture();
  const before = structuredClone({ payload, inventory });
  const [link] = costPurchaseInvoiceLinks(payload, inventory, () => {});
  expect(link).toMatchObject({ sourceType: 'cost', sourceId: 'cost', documentId: 'fee-doc', sources: [{ sourceType: 'purchaseLine', sourceId: 'in', documentId: 'purchase' }] });
  expect({ payload, inventory }).toEqual(before);
});

it('missing, nonserialized and ambiguous origins remain unresolved without product-based guessing', () => {
  const { payload, inventory } = costFixture();
  inventory.products[0].serialized = false;
  expect(costPurchaseInvoiceLinks(payload, inventory, () => {})[0]).toMatchObject({ sources: [], message: expect.stringContaining('待核实') });
  inventory.products[0].serialized = true;
  inventory.devices[0].sourceId = 'opening';
  expect(costPurchaseInvoiceLinks(payload, inventory, () => {})[0].sources).toEqual([]);
  inventory.devices[0].sourceId = 'purchase';
  inventory.documents[1].lines.push(structuredClone(inventory.documents[1].lines[0]));
  expect(costPurchaseInvoiceLinks(payload, inventory, () => {})[0].sources).toEqual([]);
});

it('cost procurement references require both customer cost and inventory source permissions', () => {
  for (const denied of ['invoiceLedgerView', 'clients', 'cost', 'inventoryDispatchView', 'inventoryPurchaseView', 'inventoryCost']) {
    const { payload, inventory } = costFixture();
    expect(costPurchaseInvoiceLinks(payload, inventory, key => { if (key === denied) throw new Error('FORBIDDEN'); })).toEqual([]);
  }
});

it('keeps different supplier origins separate and leaves only missing origins unresolved', () => {
  const { payload, inventory } = costFixture();
  const second = structuredClone(inventory.documents[1]);
  second.id = 'purchase-two';
  second.supplierId = 'supplier-two';
  second.lines[0].id = 'in-two';
  second.lines[0].receivedDeviceIds = ['device-two'];
  inventory.documents.push(second);
  inventory.devices.push({ id: 'device-two', productId: 'product', sourceId: second.id });
  inventory.documents[0].lines[0].quantity = 2;
  inventory.documents[0].lines[0].deviceIds = ['device', 'device-two'];
  const [complete] = costPurchaseInvoiceLinks(payload, inventory, () => {});
  expect(complete.sources).toMatchObject([
    { documentId: 'purchase', sourceId: 'in' },
    { documentId: 'purchase-two', sourceId: 'in-two' },
  ]);
  inventory.devices[1].sourceId = 'missing';
  const [partial] = costPurchaseInvoiceLinks(payload, inventory, () => {});
  expect(partial.sources).toMatchObject([{ documentId: 'purchase', sourceId: 'in' }]);
  expect(partial.message).toContain('待核实');
  expect(partial.message).toContain('不代表本笔成本全部有票');
});

it('inventory projection strips forged links and enforces ledger visibility at both read boundaries', () => {
  const { payload, inventory } = costFixture();
  const state = { ...payload, records: [], users: [{ id: 'reader', role: '操作员', permissionGroupId: 'reader' }],
    permissionGroups: [{ id: 'reader', permissions: ['inventory', 'invoiceLedgerView', 'clients', 'cost', 'inventoryDispatchView', 'inventoryPurchaseView', 'inventoryCost'] }],
    inventory: { ...inventory, categories: [], balances: [], movements: [], refunds: [], operations: {}, invoiceBusinessLinks: [{ sourceId: 'forged' }] } };
  expect(inventoryView(state, 'reader').invoiceBusinessLinks).toMatchObject([{ sourceId: 'cost', sources: [{ sourceId: 'in' }] }]);
  state.permissionGroups[0].permissions = ['inventory'];
  expect(inventoryView(state, 'reader')).not.toHaveProperty('invoiceBusinessLinks');
  expect(redactInventory({ invoiceBusinessLinks: [{ sourceId: 'forged' }] }, state, 'reader')).not.toHaveProperty('invoiceBusinessLinks');
});

it('rejects stale, ambiguous and mismatched record/document identities', () => {
  for (const field of ['clientId', 'feeDocId', 'mode', 'status'] as const) {
    const { payload, inventory } = fixture();
    inventory.documents[0][field] = 'other';
    expect(saleFeeInvoiceLinks(payload, inventory, () => {})).toEqual([]);
  }
  const { payload, inventory } = fixture();
  inventory.documents.push(structuredClone(inventory.documents[0]));
  expect(saleFeeInvoiceLinks(payload, inventory, () => {})).toEqual([]);
  inventory.documents.pop();
  payload.records.push(structuredClone(payload.records[0]));
  expect(saleFeeInvoiceLinks(payload, inventory, () => {})).toEqual([]);
});

it('keeps only uniquely identified invoice-required lines', () => {
  const { payload, inventory } = fixture();
  inventory.documents[0].lines[0].invoiceStatus = 'notRequired';
  expect(saleFeeInvoiceLinks(payload, inventory, () => {})[0].sources.map(item => item.sourceId)).toEqual(['line-b']);
  inventory.documents[0].lines.push(structuredClone(inventory.documents[0].lines[1]));
  expect(saleFeeInvoiceLinks(payload, inventory, () => {})).toEqual([]);
});

it('preserves customer permission from the inventory response through sale source selection', () => {
  const { payload, inventory } = fixture();
  const state = { ...payload, clients: [{ id: 'client', company: '客户' }],
    users: [{ id: 'reader', role: '操作员', permissionGroupId: 'reader' }],
    permissionGroups: [{ id: 'reader', permissions: ['inventory', 'invoiceLedgerView', 'invoiceLedgerCreate', 'clients', 'fee', 'inventoryDispatchView', 'inventorySalePrice'] }],
    inventory: { ...inventory, categories: [], balances: [], devices: [], movements: [], refunds: [], operations: {} } };
  const view = inventoryView(state, 'reader') as InventoryData;
  expect(view.permissions).toContain('clients');
  expect(businessInvoiceSource(view, view.invoiceBusinessLinks![0].sources[0])).toMatchObject({ direction: 'customer', partyId: 'client', remainingMinor: 10000 });
  state.permissionGroups[0].permissions = state.permissionGroups[0].permissions.filter(key => key !== 'clients');
  const denied = inventoryView(state, 'reader') as InventoryData;
  expect(denied.permissions).not.toContain('clients');
  expect(denied.invoiceBusinessLinks).toEqual([]);
  expect(businessInvoiceSource(denied, { sourceType: 'dispatchLine', documentId: 'dispatch', sourceId: 'line-a' })).toBeUndefined();
});
