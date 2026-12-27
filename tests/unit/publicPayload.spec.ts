import { describe, expect, it } from 'vitest';
import { publicPayload } from '../../server/access.mjs';

// 票 51：publicPayload 把逐笔 find 换成了一次构建的索引。这里钉住索引必须保持的语义：
// 已入账投影、作废事件不选中、同一来源多条事件取第一条、日常费用付款账户名解析。
const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
  payments: [],
  costs: [],
  dailyExpenses: [],
  funds: {
    accounts: [{ id: 'a', name: '现金账户' }, { id: 'b', name: '银行账户' }],
    events: [],
  },
});

describe('publicPayload 资金投影', () => {
  it('projects posted receipts and cost payments with fundsAccountId and review', () => {
    const payload = fixture();
    payload.payments = [{ id: 'r1', amount: 60 }];
    payload.costs = [{ id: 'c1', paymentRecords: [{ id: 'p1', amount: 30 }] }];
    payload.funds.events = [
      { id: 'e1', sourceType: 'customerReceipt', sourceId: 'payment:r1', splits: [{ accountId: 'b', amountMinor: 6000 }] },
      { id: 'e2', sourceType: 'costPayment', sourceId: 'cost:p1', splits: [{ accountId: 'a', amountMinor: 3000 }] },
    ];
    const view = publicPayload(payload, 'admin');
    expect(view.payments[0]).toMatchObject({
      fundsAccountId: 'b',
      receiptReview: { status: 'verified', version: 0, accountId: '', rejectionReason: '' },
    });
    expect(view.costs[0].paymentRecords[0]).toMatchObject({
      fundsAccountId: 'a',
      paymentReview: { status: 'verified', version: 0, rejectionReason: '' },
    });
  });

  it('skips voided events and takes the first live event for a source', () => {
    const payload = fixture();
    payload.payments = [{ id: 'r1' }, { id: 'r2' }];
    payload.costs = [{ id: 'c1', paymentRecords: [{ id: 'p1' }] }];
    payload.funds.events = [
      { id: 'voided', sourceType: 'customerReceipt', sourceId: 'payment:r1', voided: true, splits: [{ accountId: 'a' }] },
      { id: 'first', sourceType: 'customerReceipt', sourceId: 'payment:r1', splits: [{ accountId: 'b' }] },
      { id: 'second', sourceType: 'customerReceipt', sourceId: 'payment:r1', splits: [{ accountId: 'a' }] },
      { id: 'cost-voided', sourceType: 'costPayment', sourceId: 'cost:p1', voided: true, splits: [{ accountId: 'a' }] },
      { id: 'cost-first', sourceType: 'costPayment', sourceId: 'cost:p1', splits: [{ accountId: 'b' }] },
    ];
    const view = publicPayload(payload, 'admin');
    expect(view.payments[0].fundsAccountId).toBe('b');
    expect(view.payments[1]).not.toHaveProperty('fundsAccountId');
    expect(view.payments[1]).not.toHaveProperty('receiptReview');
    expect(view.costs[0].paymentRecords[0].fundsAccountId).toBe('b');
    expect(view.costs[0].paymentRecords[0].paymentReview).toMatchObject({ status: 'verified' });
  });

  it('does not project a payment whose only events are voided', () => {
    const payload = fixture();
    payload.payments = [{ id: 'r1' }];
    payload.costs = [{ id: 'c1', paymentRecords: [{ id: 'p1' }] }];
    payload.funds.events = [
      { id: 'e1', sourceType: 'customerReceipt', sourceId: 'payment:r1', voided: true, splits: [{ accountId: 'a' }] },
      { id: 'e2', sourceType: 'costPayment', sourceId: 'cost:p1', voided: true, splits: [{ accountId: 'a' }] },
    ];
    const view = publicPayload(payload, 'admin');
    expect(view.payments[0]).not.toHaveProperty('fundsAccountId');
    expect(view.payments[0]).not.toHaveProperty('receiptReview');
    expect(view.costs[0].paymentRecords[0]).not.toHaveProperty('fundsAccountId');
    expect(view.costs[0].paymentRecords[0]).not.toHaveProperty('paymentReview');
  });

  it('keeps a legacy receipt review ahead of the posted projection', () => {
    const payload = fixture();
    payload.payments = [{ id: 'r1' }];
    payload.funds.receiptReviews = { r1: { status: 'pending', version: 2, accountId: 'a', rejectionReason: '缺凭证' } };
    payload.funds.events = [{ id: 'e1', sourceType: 'customerReceipt', sourceId: 'payment:r1', splits: [{ accountId: 'b' }] }];
    const view = publicPayload(payload, 'admin');
    expect(view.payments[0].receiptReview).toEqual({ status: 'pending', version: 2, accountId: 'a', rejectionReason: '缺凭证' });
    expect(view.payments[0].fundsAccountId).toBe('b');
  });

  it('resolves the daily expense payment accountName and leaves unknown accounts untouched', () => {
    const payload = fixture();
    payload.dailyExpenses = [{
      id: 'd1',
      paymentRecords: [
        { id: 'p1', accountId: 'a' },
        { id: 'p2', accountId: 'missing' },
        { id: 'p3' },
      ],
    }, { id: 'd2', note: '没有付款记录' }];
    const view = publicPayload(payload, 'admin');
    expect(view.dailyExpenses[0].paymentRecords[0]).toMatchObject({ id: 'p1', accountName: '现金账户' });
    expect(view.dailyExpenses[0].paymentRecords[1]).toEqual({ id: 'p2', accountId: 'missing' });
    expect(view.dailyExpenses[0].paymentRecords[2]).toEqual({ id: 'p3' });
    expect(view.dailyExpenses[1]).toEqual({ id: 'd2', note: '没有付款记录' });
  });
});
