import { expect, it } from 'vitest';
import { businessInvoiceSource } from '../../src/services/businessInvoiceSources';
import type { InventoryData } from '../../src/types/inventory';

const source = { sourceType: 'purchaseLine' as const, documentId: 'purchase', sourceId: 'line' };
const data = (): InventoryData => ({ permissions: ['invoiceLedgerView', 'inventoryPurchaseView', 'inventoryCost'],
  products: [{ id: 'product', name: '商品', specification: '型号', precision: 0 }],
  documents: [{ id: 'purchase', kind: 'purchase', status: 'confirmed', version: 2, supplierId: 'supplier', lines: [
    { id: 'line', productId: 'product', quantity: 3, amount: 30000, invoiceStatus: 'vat13Special' },
  ] }], invoiceEntries: [{ id: 'legacy', documentId: 'purchase', lineId: 'line', productId: 'product', kind: 'purchase', amount: 100, quantity: 1 }],
} as InventoryData);

it('uses the exact inventory line and includes legacy registrations in the remaining quota', () => {
  expect(businessInvoiceSource(data(), source)).toMatchObject({ ...source, partyId: 'supplier', version: 2, expectedMinor: 30000, remainingMinor: 20000, remainingQuantity: 2 });
  expect(businessInvoiceSource(data(), { ...source, documentId: 'other' })).toBeUndefined();
  expect(businessInvoiceSource(data(), { ...source, sourceId: 'other' })).toBeUndefined();
});

it('does not infer a source from product or duplicate identities', () => {
  const inventory = data();
  inventory.documents[0].lines.push({ ...inventory.documents[0].lines[0] });
  expect(businessInvoiceSource(inventory, source)).toBeUndefined();
  inventory.documents.push({ ...inventory.documents[0] });
  expect(businessInvoiceSource(inventory, source)).toBeUndefined();
});

it('requires all source permissions, a confirmed document and invoice requirement', () => {
  for (const permission of data().permissions) {
    const inventory = data();
    inventory.permissions = inventory.permissions.filter(item => item !== permission);
    expect(businessInvoiceSource(inventory, source)).toBeUndefined();
  }
  const inventory = data();
  inventory.documents[0].status = 'draft';
  expect(businessInvoiceSource(inventory, source)).toBeUndefined();
  inventory.documents[0].status = 'confirmed';
  inventory.documents[0].lines[0].invoiceStatus = 'excluded';
  expect(businessInvoiceSource(inventory, source)).toBeUndefined();
});

it('dispatch sources require sale visibility and client permission, never cost permission alone', () => {
  const inventory = data();
  Object.assign(inventory.documents[0], { kind: 'dispatch', clientId: 'client' });
  const dispatch = { ...source, sourceType: 'dispatchLine' as const };
  expect(businessInvoiceSource(inventory, dispatch)).toBeUndefined();
  inventory.permissions = ['invoiceLedgerView', 'inventoryDispatchView', 'inventorySalePrice', 'clients'];
  expect(businessInvoiceSource(inventory, dispatch)).toMatchObject({ direction: 'customer', partyId: 'client' });
});

it('manual sources still require the exact type, document and record', () => {
  const inventory = data();
  inventory.invoiceManualSources = [{ sourceType: 'fee', documentId: 'purchase', sourceId: 'line', partyId: 'client', direction: 'customer', expectedMinor: 5000, version: 1, label: 'fee' }];
  expect(businessInvoiceSource(inventory, source)?.expectedMinor).toBe(30000);
  expect(businessInvoiceSource(inventory, { ...source, sourceType: 'fee' })?.expectedMinor).toBe(5000);
  expect(businessInvoiceSource(inventory, { ...source, sourceType: 'cost' })).toBeUndefined();
});
