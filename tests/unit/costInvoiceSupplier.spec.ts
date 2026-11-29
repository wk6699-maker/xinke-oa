import { describe, expect, it } from 'vitest';
import { costInvoiceSupplierId } from '../../src/services/costInvoiceSupplier';

describe('Cost invoice supplier uses the selected business supplier', () => {
  const suppliers = [{ id: 'supplier', name: 'Supplier', archived: false }];
  it('uses one exact active match without a second supplier selector', () => {
    expect(costInvoiceSupplierId('Supplier', suppliers)).toBe('supplier');
    expect(costInvoiceSupplierId('Other', suppliers)).toBeUndefined();
    expect(costInvoiceSupplierId('Supp', suppliers)).toBeUndefined();
  });
  it('does not guess between duplicate or archived suppliers', () => {
    expect(costInvoiceSupplierId('Supplier', [...suppliers, { ...suppliers[0], id: 'duplicate' }])).toBeUndefined();
    expect(costInvoiceSupplierId('Supplier', [{ ...suppliers[0], archived: true }])).toBeUndefined();
  });
  it('preserves existing invoice attribution unless the business supplier changes', () => {
    const existing = { supplier: 'Supplier', invoiceSupplierId: 'original' };
    expect(costInvoiceSupplierId('Supplier', suppliers, existing)).toBe('original');
    expect(costInvoiceSupplierId('Other', suppliers, existing)).toBeUndefined();
  });
});
