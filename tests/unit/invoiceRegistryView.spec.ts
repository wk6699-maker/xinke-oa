import { describe, expect, it } from 'vitest';
import { invoiceRegistryEntries, invoiceRegistryModel } from '../../shared/invoice-registry-view.mjs';
import { invoiceModelTotals } from '../../shared/invoice-model.mjs';
import { bootstrapInvoiceRegistry, refreshInvoiceRegistryLegacy } from '../../server/invoice-registry.mjs';
import { invoiceCommand } from '../../server/invoice-ledger.mjs';

function fixture() {
  const inventory = {
    products: [{ id: 'product', precision: 0 }], invoiceEntries: [],
    documents: [{ id: 'doc', kind: 'purchase', status: 'confirmed', version: 1, lines: [
      { id: 'line', productId: 'product', amount: 10000, quantity: 10, invoiceStatus: 'included' },
    ] }],
  };
  const registry = bootstrapInvoiceRegistry(inventory);
  registry.model.invoices.push({ id: 'native', direction: 'purchase', status: 'active', amountMinor: 8000, number: 'N-1', createdBy: 'actor' });
  registry.model.allocations.push({ id: 'allocation', invoiceId: 'native', documentId: 'doc', sourceType: 'purchaseLine', sourceId: 'line', amountMinor: 8000, quantityUnits: 8000, quantityPrecision: 3 });
  return { ...inventory, invoiceRegistry: registry };
}

describe('Legacy and native invoice read compatibility', () => {
  it('projects allocations without mutating raw entries or counting master twice', () => {
    const inventory = fixture();
    const before = structuredClone(inventory);
    expect(invoiceRegistryEntries(inventory)[0]).toMatchObject({ id: 'allocation', registryInvoiceId: 'native', amount: 80, quantity: 8, lineId: 'line' });
    expect(invoiceModelTotals(invoiceRegistryModel(inventory)).purchaseMinor).toBe(8000);
    expect(inventory).toEqual(before);
  });

  it('refreshes legacy history while preserving native identity, audit and operations', () => {
    const inventory = fixture();
    inventory.invoiceEntries.push({ id: 'old', kind: 'purchase', documentId: 'doc', lineId: 'line', productId: 'product', number: 'O-1', amount: 10, quantity: 1 });
    refreshInvoiceRegistryLegacy(inventory);
    expect(inventory.invoiceRegistry.version).toBe(2);
    expect(invoiceRegistryEntries(inventory)).toHaveLength(2);
    expect(invoiceModelTotals(inventory.invoiceRegistry.model).purchaseMinor).toBe(9000);
    expect(inventory.invoiceRegistry.model.allocations.find(item => item.invoiceId === 'old')).toMatchObject({ quantityUnits: 1000, quantityPrecision: 3 });
    expect(inventory.invoiceEntries).toHaveLength(1);
  });

  it('blocks old status changes and over-registration against native allocations', () => {
    const inventory = fixture();
    const helpers = { requirePermission: () => {}, validDate: () => true, scaled: (value, digits) => Number(value) * 10 ** digits };
    expect(() => invoiceCommand(inventory, 'actor', 'invoice.status', { documentId: 'doc', productId: 'product', lineId: 'line', version: 1, invoiceStatus: 'excluded' }, helpers)).toThrow('先作废');
    expect(() => invoiceCommand(inventory, 'actor', 'invoice.add', { documentId: 'doc', productId: 'product', lineId: 'line', version: 1, quantity: 1, amount: 30, note: 'note', number: 'new' }, helpers)).toThrow('累计发票金额');
    expect(inventory.invoiceEntries).toEqual([]);
  });

  it('ignores voided native allocations for legacy limits', () => {
    const inventory = fixture();
    Object.assign(inventory.invoiceRegistry.model.invoices[0], { status: 'voided', voidedAt: '2026-11-21' });
    expect(invoiceRegistryEntries(inventory)[0].voidedAt).toBe('2026-11-21');
    expect(invoiceModelTotals(invoiceRegistryModel(inventory)).purchaseMinor).toBe(0);
  });
});
