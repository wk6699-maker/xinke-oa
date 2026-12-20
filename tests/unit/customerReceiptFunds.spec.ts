import { describe, expect, it } from 'vitest';
import { receiveCustomerPaymentWithFunds } from '../../server/customer-receipt-funds.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { protectReconciledFundsHistory } from '../../server/funds-history.mjs';

const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }, { id: 'cashier', role: '出纳', status: '正常', permissionGroupId: 'cashier' }],
  permissionGroups: [{ id: 'cashier', permissions: ['feePayment', 'fundsView', 'fundsPost'] }],
  clients: [{ id: 'client' }], records: [{ id: 'fee', clientId: 'client', docId: 'doc', fee: 100, paid: 0, method: '', paymentDate: '' }], payments: [],
  funds: { schemaVersion: 1, version: 1, accounts: ['a', 'b'].map(id => ({ id, version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 0, grants: [{ userId: 'cashier', rights: ['post'] }] })), entries: [], audit: [], operations: {} },
});
const command = () => ({ operationId: 'receipt', payment: { id: 'receipt', clientId: 'client', docId: 'doc', amount: 100, paymentDate: '2026-11-02', method: '现金', note: '', attachments: [] }, funds: { version: 1, splits: [{ accountId: 'a', amountMinor: 6000 }, { accountId: 'b', amountMinor: 4000 }] } });
const allow = () => {};

describe('atomic customer receipt funds candidate', () => {
  it('conserves split amounts, stamps operator, settles display and replays exactly once', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    const saved = receiveCustomerPaymentWithFunds(initial, 'admin', command(), allow);
    expect(initial).toEqual(before);
    expect(saved.payment.operatorId).toBe('admin');
    expect(saved.payload.records[0].method).toBe('现金');
    expect(saved.payload.funds.events).toHaveLength(1);
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(6000);
    expect(fundsBalanceMinor(saved.payload, 'b')).toBe(4000);
    expect(receiveCustomerPaymentWithFunds(JSON.parse(JSON.stringify(saved.payload)), 'admin', command(), allow).replay).toBe(true);
    expect(() => receiveCustomerPaymentWithFunds(saved.payload, 'admin', { ...command(), payment: { ...command().payment, note: 'changed' } }, allow)).toThrow('不同请求');
    const changed = structuredClone(saved.payload);
    changed.payments = [];
    expect(() => protectReconciledFundsHistory(saved.payload, changed)).toThrow('不可直接修改');
  });

  it('rejects overcollection, bad dates, noncash, precision, forged sources and split errors without mutation', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    for (const payment of [
      { amount: 101 }, { amount: 1.001 }, { amount: -1 }, { amount: 0 },
      { paymentDate: '2026-02-30' }, { paymentDate: '2026-10-31' },
      { method: '来往顶账' }, { sourceId: 'forged' }, { clientId: 'unknown' }, { docId: 'unknown' },
    ]) expect(() => receiveCustomerPaymentWithFunds(initial, 'admin', { ...command(), payment: { ...command().payment, ...payment } }, allow)).toThrow();
    for (const funds of [
      { ...command().funds, version: 2 },
      { ...command().funds, splits: [{ accountId: 'a', amountMinor: 9999 }] },
      { ...command().funds, splits: [{ accountId: 'a', amountMinor: 6000 }, { accountId: 'a', amountMinor: 4000 }] },
    ]) expect(() => receiveCustomerPaymentWithFunds(initial, 'admin', { ...command(), funds }, allow)).toThrow();
    expect(initial).toEqual(before);
  });

  it('requires business and account permissions again on replay', () => {
    const initial = fixture();
    const saved = receiveCustomerPaymentWithFunds(initial, 'cashier', command(), allow);
    saved.payload.permissionGroups[0].permissions = ['feePayment', 'fundsView'];
    expect(() => receiveCustomerPaymentWithFunds(saved.payload, 'cashier', command(), allow)).toThrow('权限');
    expect(() => receiveCustomerPaymentWithFunds(initial, 'cashier', command(), () => { throw new Error('FORBIDDEN'); })).toThrow('FORBIDDEN');
    initial.permissionGroups[0].permissions = ['fundsPost'];
    expect(() => receiveCustomerPaymentWithFunds(initial, 'cashier', command(), allow)).toThrow('权限');
  });

  it('posts a legacy pending receipt when edited from its source page and never converts cancelled fees into new income', () => {
    const initial = fixture();
    const legacy = { ...initial, payments: [command().payment], funds: { ...initial.funds, receiptReviews: { receipt: { status: 'pending', version: 1, accountId: 'a', history: [] } } } };
    const saved = receiveCustomerPaymentWithFunds(legacy, 'admin', { ...command(), reviewVersion: 1 }, allow);
    expect(saved.payload.funds.events).toHaveLength(1);
    expect(saved.payload.funds.receiptReviews.receipt.status).toBe('verified');
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(6000);
    expect(() => receiveCustomerPaymentWithFunds({ ...initial, records: [{ ...initial.records[0], reversed: true }] }, 'admin', command(), allow)).toThrow('撤销');
  });
});
