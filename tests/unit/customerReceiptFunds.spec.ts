import { describe, expect, it } from 'vitest';
import { receiveCustomerPaymentWithFunds } from '../../server/customer-receipt-funds.mjs';
import { fundsBalanceMinor, transferFunds } from '../../server/funds-ledger.mjs';
import { protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { requireAnyPermission } from '../../server/access.mjs';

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

  it('voids the original posting when a posted receipt is edited or deleted and refuses negative balances', () => {
    const saved = receiveCustomerPaymentWithFunds(fixture(), 'admin', command(), allow);
    expect(saved.payload.payments[0]).toMatchObject({ amount: 100 });
    expect(fundsBalanceMinor(saved.payload, 'a')).toBe(6000);
    expect(fundsBalanceMinor(saved.payload, 'b')).toBe(4000);
    // 修改：金额 100 → 60，分摊改为 a 2000 / b 4000；原分录作废、按新值补记。
    const edited = receiveCustomerPaymentWithFunds(saved.payload, 'admin', {
      ...command(), operationId: 'edit-receipt', action: 'edit', payment: { ...command().payment, amount: 60 },
      funds: { version: saved.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 2000 }, { accountId: 'b', amountMinor: 4000 }] },
    }, allow);
    expect(edited.replay).toBe(false);
    expect(edited.payload.payments).toHaveLength(1);
    expect(edited.payload.payments[0].amount).toBe(60);
    expect(edited.payload.funds.events.map(event => [event.voided === true, event.amountMinor])).toEqual([[true, 10000], [false, 6000]]);
    expect(fundsBalanceMinor(edited.payload, 'a')).toBe(2000);
    expect(fundsBalanceMinor(edited.payload, 'b')).toBe(4000);
    // 同一修改请求重发按重放返回，不再作废新分录。
    const replayed = receiveCustomerPaymentWithFunds(edited.payload, 'admin', {
      ...command(), operationId: 'edit-receipt', action: 'edit', payment: { ...command().payment, amount: 60 },
      funds: { version: saved.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 2000 }, { accountId: 'b', amountMinor: 4000 }] },
    }, allow);
    expect(replayed.replay).toBe(true);
    expect(fundsBalanceMinor(replayed.payload, 'a')).toBe(2000);
    expect(() => receiveCustomerPaymentWithFunds(edited.payload, 'admin', {
      ...command(), operationId: 'edit-receipt', action: 'edit', payment: { ...command().payment, amount: 70 },
      funds: { version: edited.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 3000 }, { accountId: 'b', amountMinor: 4000 }] },
    }, allow)).toThrow('不同请求');
    // 编辑后超出欠款被拒。
    expect(() => receiveCustomerPaymentWithFunds(edited.payload, 'admin', {
      ...command(), operationId: 'edit-over', action: 'edit', payment: { ...command().payment, amount: 101 },
      funds: { version: edited.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 6100 }, { accountId: 'b', amountMinor: 4000 }] },
    }, allow)).toThrow('剩余欠款');
    // 删除：只作废不补记，余额回到登记前。
    const deleted = receiveCustomerPaymentWithFunds(edited.payload, 'admin', { operationId: 'delete-receipt', action: 'delete', paymentId: 'receipt' }, allow);
    expect(deleted.payload.payments).toEqual([]);
    expect(fundsBalanceMinor(deleted.payload, 'a')).toBe(0);
    expect(fundsBalanceMinor(deleted.payload, 'b')).toBe(0);
    expect(deleted.payload.funds.events.every(event => event.voided === true)).toBe(true);
    expect(receiveCustomerPaymentWithFunds(deleted.payload, 'admin', { operationId: 'delete-receipt', action: 'delete', paymentId: 'receipt' }, allow).replay).toBe(true);
  });

  it('refuses a receipt edit or deletion that would push an account balance below zero', () => {
    const saved = receiveCustomerPaymentWithFunds(fixture(), 'admin', command(), allow);
    // 把 a 里的 6000 全转到 b，a 余额归零；此时作废回款收入会让 a 变负。
    const transferred = transferFunds(saved.payload, 'admin', {
      type: 'funds.transfer', operationId: 'move-out', version: saved.payload.funds.version,
      data: { fromAccountId: 'a', toAccountId: 'b', amountMinor: 6000, feeMinor: 0, occurredOn: '2026-11-03', note: '' },
    });
    expect(fundsBalanceMinor(transferred.payload, 'a')).toBe(0);
    const before = structuredClone(transferred.payload);
    expect(() => receiveCustomerPaymentWithFunds(transferred.payload, 'admin', { operationId: 'delete-receipt', action: 'delete', paymentId: 'receipt' }, allow)).toThrow('余额不足，不能修改或删除');
    expect(() => receiveCustomerPaymentWithFunds(transferred.payload, 'admin', {
      ...command(), operationId: 'edit-receipt', action: 'edit', payment: { ...command().payment, amount: 60 },
      funds: { version: transferred.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 2000 }, { accountId: 'b', amountMinor: 4000 }] },
    }, allow)).toThrow('余额不足，不能修改或删除');
    expect(transferred.payload).toEqual(before);
  });

  it('requires delete permission for deletion and keeps edit and delete permissions separate', () => {
    const initial = fixture();
    // 走真实的 requireAnyPermission 边界：cashier 只有 feePayment/fundsPost。
    const saved = receiveCustomerPaymentWithFunds(initial, 'cashier', command(), requireAnyPermission);
    expect(() => receiveCustomerPaymentWithFunds(saved.payload, 'cashier', { operationId: 'delete-receipt', action: 'delete', paymentId: 'receipt' }, requireAnyPermission)).toThrow('FORBIDDEN');
    // 只给删除权限、不给收款权限时，编辑仍被拒。
    const deleteOnly = structuredClone(saved.payload);
    deleteOnly.permissionGroups[0].permissions = ['fundsView', 'fundsPost', 'paymentDelete'];
    expect(() => receiveCustomerPaymentWithFunds(deleteOnly, 'cashier', {
      ...command(), operationId: 'edit-receipt', action: 'edit', payment: { ...command().payment, amount: 60 },
      funds: { version: saved.payload.funds.version, splits: [{ accountId: 'a', amountMinor: 6000 }] },
    }, requireAnyPermission)).toThrow('FORBIDDEN');
    saved.payload.permissionGroups[0].permissions = ['feePayment', 'fundsView', 'fundsPost', 'paymentDelete'];
    const deleted = receiveCustomerPaymentWithFunds(saved.payload, 'cashier', { operationId: 'delete-receipt', action: 'delete', paymentId: 'receipt' }, requireAnyPermission);
    expect(deleted.payload.payments).toEqual([]);
    expect(fundsBalanceMinor(deleted.payload, 'a')).toBe(0);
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
