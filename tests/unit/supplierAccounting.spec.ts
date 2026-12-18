import { expect, it } from 'vitest';
import { supplierAccounting } from '../../src/services/supplierAccounting';
import type { InventoryDocument } from '../../src/types/inventory';

const document = (patch: Partial<InventoryDocument>): InventoryDocument => ({
  id: 'test', kind: 'purchase', status: 'confirmed', date: '2026-10-16', version: 1,
  employee: '', note: '', lines: [{ productId: 'p', quantity: 1, amount: 10010, deviceIds: [], serials: [] }], ...patch,
});

it('separates payments and refunds, ignores unconfirmed and customer documents, and sums cents', () => {
  const documents = [
    document({ supplierPaidAmount: 20.05 }),
    document({ supplierPaymentStatus: 'paid' }),
    document({ kind: 'supplierReturn', receivable: 30.15, received: 10.05 }),
    document({ kind: 'supplierReturn', receivable: 0.2, received: 0.1 }),
    document({ status: 'draft' }), document({ status: 'cancelled' }), document({ status: 'reversed' }),
    document({ kind: 'dispatch' }), document({ kind: 'customerReturn', receivable: 999 }),
  ];
  expect(supplierAccounting(documents)).toEqual({ purchases: 2, returns: 2, expenses: 0, payable: 200.2, paid: 120.15, unpaid: 80.05, refundable: 30.35, received: 10.15, unreceived: 20.2, unknownPayments: 0, purchaseOffsets: 0, returnOffsets: 0 });
});

it('marks legacy unknown payment states instead of assuming unpaid', () => {
  expect(supplierAccounting([document({})])).toMatchObject({ payable: 100.1, paid: 0, unpaid: 0, unknownPayments: 1 });
  expect(supplierAccounting([])).toMatchObject({ purchases: 0, payable: 0, refundable: 0 });
});
