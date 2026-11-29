import { expect, it } from 'vitest';
import type { InventoryData } from '../../src/types/inventory';
import { customerFeeInvoiceRows } from '../../src/services/customerFeeInvoiceRows';

it('includes only customer fees and subtracts active allocations with exact source identities', () => {
  const data = { permissions: ['invoiceLedgerView'], invoiceManualSources: [
    { sourceType: 'fee', sourceId: 'f', documentId: 'd', direction: 'customer', expectedMinor: 10000 },
    { sourceType: 'cost', direction: 'purchase' },
  ], invoiceModel: { invoices: [{ id: 'a', status: 'active' }, { id: 'v', status: 'voided' }], allocations: [
    { invoiceId: 'a', sourceType: 'fee', sourceId: 'f', documentId: 'd', amountMinor: 2500 },
    { invoiceId: 'v', sourceType: 'fee', sourceId: 'f', documentId: 'd', amountMinor: 3000 },
    { invoiceId: 'a', sourceType: 'fee', sourceId: 'f', documentId: 'other', amountMinor: 9000 },
  ] } } as InventoryData;
  expect(customerFeeInvoiceRows(data)).toMatchObject([{ registeredMinor: 2500, remainingMinor: 7500 }]);
  data.invoiceModel!.allocations[0].amountMinor = 10000;
  expect(customerFeeInvoiceRows(data)).toMatchObject([{ registeredMinor: 10000, remainingMinor: 0 }]);
  data.invoiceModel!.invoices[0].status = 'voided';
  expect(customerFeeInvoiceRows(data)).toMatchObject([{ registeredMinor: 0, remainingMinor: 10000 }]);
  data.permissions = [];
  expect(customerFeeInvoiceRows(data)).toEqual([]);
});
