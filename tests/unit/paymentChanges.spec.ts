import { describe, expect, it } from 'vitest';
import { matchesPayment, syncCompletedPaymentInfo, upsertPaymentItems } from '../../src/services/paymentChanges';
import type { PaymentItem, RecordItem } from '../../src/types/domain';

const payment: PaymentItem = { id: 'payment', clientId: 'client', docId: 'doc', amount: 50, method: 'cash', paymentDate: '2026-11-21', note: 'receipt' };
const record: RecordItem = { id: 'fee', clientId: 'client', docId: 'doc', fee: 100, paid: 0, start: '', end: '', recordDate: '', paymentDate: '2026-12-01', method: 'unpaid', feeType: '', note: '' };

describe('confirmed payment changes', () => {
  it('retries the same identity without adding another receipt', () => {
    const first = upsertPaymentItems([], payment);
    expect(upsertPaymentItems(first, { ...payment, amount: 60 })).toEqual([{ ...payment, amount: 60 }]);
    expect(first[0].amount).toBe(50);
  });

  it('does not settle another customer with the same document number', () => {
    const other = { ...payment, id: 'other', clientId: 'other', amount: 100 };
    expect(syncCompletedPaymentInfo([payment, other], [record])).toEqual([record]);
  });

  it('updates completed payment methods without changing the fee or receipt amounts', () => {
    const receipts = [payment, { ...payment, id: 'second', method: 'bank' }];
    expect(syncCompletedPaymentInfo(receipts, [record])[0]).toEqual({ ...record, method: '多种方式', paymentDate: '' });
    expect(receipts.map(item => item.amount)).toEqual([50, 50]);
  });

  it('requires the acknowledged identity and values to match', () => {
    expect(matchesPayment(undefined, payment)).toBe(false);
    expect(matchesPayment({ ...payment, amount: 40 }, payment)).toBe(false);
    expect(matchesPayment({ ...payment, operatorId: 'operator' }, payment)).toBe(true);
  });
});
