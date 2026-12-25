import { expect, it } from 'vitest';
import { costHasPostedPayment, costPaymentSummary, costPaymentStatus, costRemainingAmount } from '../../src/services/costPaymentSummary';
import type { CostItem } from '../../src/types/domain';

it('uses installment amounts, legacy paid status and keeps unknown states separate', () => {
  const cost = (patch: Partial<CostItem>): CostItem => ({ id: 'c', docId: 'd', clientId: 'client', amount: 100, createdAt: '2026-11-16', note: '', attachments: [], ...patch });
  expect(costPaymentSummary([
    cost({ paymentStatus: 'unpaid', paymentRecords: [{ amount: 30.12 }, { amount: 10.01 }] as CostItem['paymentRecords'] }),
    cost({ amount: 20.1, paymentStatus: 'paid' }),
    cost({ amount: 5.05 }),
  ])).toEqual({ total: 125.15, paid: 60.23, unpaid: 59.87, unknown: 5.05 });
  expect(costPaymentSummary([])).toEqual({ total: 0, paid: 0, unpaid: 0, unknown: 0 });
});

it('counts linked inventory costs and reversals as paid without changing records', () => {
  const cost = (patch: Partial<CostItem>): CostItem => ({ id: 'c', docId: 'd', clientId: 'client', amount: 100, createdAt: '2026-11-16', note: '', sourceId: 'inventory-doc', costType: '商品出库', ...patch });
  const dispatch = cost({ paymentStatus: 'unpaid' });
  expect(costPaymentStatus(dispatch)).toBe('paid');
  expect(costRemainingAmount(dispatch)).toBe(0);
  expect(costPaymentSummary([
    dispatch,
    cost({ amount: -30, costType: '商品退货' }),
    cost({ amount: 10, costType: '商品退货撤销' }),
    cost({ amount: -20, adjustment: true }),
    cost({ amount: 5, sourceId: undefined }),
  ])).toEqual({ total: 65, paid: 60, unpaid: 0, unknown: 5 });
  expect(dispatch.paymentStatus).toBe('unpaid');
  expect(dispatch.paymentRecords).toBeUndefined();
});

it('marks a cost as having a posted payment only when a payment is verified', () => {
  const review = (status: 'verified' | 'pending' | 'rejected', version: number) => ({ status, version, accountId: 'account', rejectionReason: '' });
  const cost = (patch: Partial<CostItem>): Pick<CostItem, 'paymentRecords'> => ({ paymentRecords: patch.paymentRecords });
  expect(costHasPostedPayment(undefined)).toBe(false);
  expect(costHasPostedPayment({})).toBe(false);
  expect(costHasPostedPayment(cost({ paymentRecords: [] }))).toBe(false);
  expect(costHasPostedPayment(cost({ paymentRecords: [{ paymentReview: review('verified', 0) } as never] }))).toBe(true);
  expect(costHasPostedPayment(cost({ paymentRecords: [{ paymentReview: review('verified', 2) } as never] }))).toBe(true);
  expect(costHasPostedPayment(cost({ paymentRecords: [{ paymentReview: review('pending', 0) } as never, { paymentReview: review('rejected', 1) } as never] }))).toBe(false);
  expect(costHasPostedPayment(cost({ paymentRecords: [{ paymentReview: undefined } as never] }))).toBe(false);
});
