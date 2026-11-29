import { expect, it } from 'vitest';
import { purchaseInvoiceStatus } from '../../src/services/purchaseInvoiceStatus';
import type { InventoryDocument } from '../../src/types/inventory';

it('reads distinct invoice choices from the purchase product lines', () => {
  const document = { lines: [{ invoiceStatus: 'vat13Special' }, { invoiceStatus: 'vat13Special' }, { invoiceStatus: 'excluded' }, {}] } as InventoryDocument;
  expect(purchaseInvoiceStatus(document)).toBe('13%专票 / 不含票 / 请选择');
  expect(purchaseInvoiceStatus({ ...document, lines: [] })).toBe('请选择');
});
