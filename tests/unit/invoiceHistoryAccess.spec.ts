import { describe, expect, it } from 'vitest';
import { canReadInvoiceHistory } from '../../server/invoice-access.mjs';

function fixture() {
  const purchase = { sourceType: 'purchaseLine', documentId: 'purchase', sourceId: 'line' };
  const dispatch = { sourceType: 'dispatchLine', documentId: 'dispatch', sourceId: 'line' };
  const inventory = {
    documents: [{ id: 'purchase', kind: 'purchase', lines: [{ id: 'line' }] }, { id: 'dispatch', kind: 'dispatch', lines: [{ id: 'line' }] }],
    invoiceRegistry: { model: { invoices: [{ id: 'invoice' }], allocations: [{ ...purchase, invoiceId: 'invoice' }] }, legacyEntries: [] },
  };
  const event = { before: { allocations: [dispatch] }, snapshot: { invoice: { id: 'invoice' }, allocations: [purchase] } };
  return { inventory, event };
}

describe('Invoice history source authorization', () => {
  it('requires both current and previous source permissions', () => {
    const { inventory, event } = fixture();
    expect(canReadInvoiceHistory(inventory, event, () => true)).toBe(true);
    for (const denied of ['invoiceLedgerView', 'inventoryPurchaseView', 'inventoryCost', 'inventoryDispatchView', 'inventorySalePrice', 'clients']) {
      expect(canReadInvoiceHistory(inventory, event, key => key !== denied)).toBe(false);
    }
  });

  it('rejects missing current invoices and source lines', () => {
    const { inventory, event } = fixture();
    expect(canReadInvoiceHistory(inventory, { ...event, snapshot: { invoice: { id: 'missing' } } }, () => true)).toBe(false);
    inventory.documents[1].lines = [];
    expect(canReadInvoiceHistory(inventory, event, () => true)).toBe(false);
  });

  it('allows initial records without a previous snapshot but not unallocated snapshots', () => {
    const { inventory, event } = fixture();
    expect(canReadInvoiceHistory(inventory, { snapshot: event.snapshot }, () => true)).toBe(true);
    expect(canReadInvoiceHistory(inventory, { snapshot: { ...event.snapshot, allocations: [] } }, () => true)).toBe(false);
  });
});
