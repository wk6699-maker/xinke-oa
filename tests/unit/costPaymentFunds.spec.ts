import { describe, expect, it } from 'vitest';
import { payCustomerCostsWithFunds } from '../../server/cost-payment-funds.mjs';
import { protectReconciledFundsHistory, previewFundsHistory } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

const fixture = () => ({
  users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }, { id: 'cashier', role: '出纳', status: '正常', permissionGroupId: 'cashier' }],
  permissionGroups: [{ id: 'cashier', permissions: ['costPaymentCreate', 'fundsView', 'fundsPost'] }],
  costs: ['a', 'b'].map(id => ({ id, amount: 30, supplier: 'Supplier', paymentStatus: 'unpaid' })),
  funds: { schemaVersion: 1, version: 1, accounts: ['a', 'b'].map(id => ({ id, version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [{ userId: 'cashier', rights: ['post'] }] })), entries: [], audit: [], operations: {} },
});
const command = () => ({ operationId: 'cost-payment', costIds: ['a', 'b'], amount: 50, paymentDate: '2026-11-02', attachments: [{ id: 'voucher', name: 'Voucher', url: '/uploads/voucher' }], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 2000 }, { accountId: 'b', amountMinor: 3000 }] } });
const allow = () => {};

describe('atomic cost payment funds candidate', () => {
  it('posts a grouped payment once, conserving business allocations and account splits', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    const result = payCustomerCostsWithFunds(initial, 'admin', command(), allow);
    expect(initial).toEqual(before);
    expect(result.payload.costs.map(cost => cost.paymentRecords[0].amount)).toEqual([30, 20]);
    expect(result.payload.funds.events).toHaveLength(1);
    expect(result.payload.funds.events[0].allocations).toEqual([{ sourceId: 'a', amountMinor: 3000 }, { sourceId: 'b', amountMinor: 2000 }]);
    expect(result.payload.funds.entries).toHaveLength(2);
    expect(fundsBalanceMinor(result.payload, 'a')).toBe(8000);
    expect(fundsBalanceMinor(result.payload, 'b')).toBe(7000);
    const restored = JSON.parse(JSON.stringify(result.payload));
    expect(payCustomerCostsWithFunds(restored, 'admin', command(), allow).replay).toBe(true);
    expect(previewFundsHistory(restored).pending).toEqual([]);
    expect(() => payCustomerCostsWithFunds(restored, 'admin', { ...command(), amount: 49 }, allow)).toThrow('不同请求');
    expect(() => payCustomerCostsWithFunds(restored, 'admin', { ...command(), funds: undefined }, allow)).toThrow('原资金请求');
  });

  it('rejects authorization, stale versions, unbalanced splits and overdrafts without changing business records', () => {
    const initial = fixture();
    const before = structuredClone(initial);
    for (const funds of [
      { ...command().funds, version: 2 },
      { ...command().funds, splits: [{ accountId: 'a', amountMinor: 4999 }] },
      { ...command().funds, method: '来往顶账' },
    ]) expect(() => payCustomerCostsWithFunds(initial, 'admin', { ...command(), funds }, allow)).toThrow();
    initial.funds.accounts[0].openingBalanceMinor = 0;
    expect(() => payCustomerCostsWithFunds(initial, 'admin', command(), allow)).toThrow('余额不足');
    initial.funds.accounts[0].openingBalanceMinor = 10000;
    expect(initial).toEqual(before);
    const result = payCustomerCostsWithFunds(initial, 'cashier', command(), allow);
    result.payload.permissionGroups[0].permissions = ['costPaymentCreate', 'fundsView'];
    expect(() => payCustomerCostsWithFunds(result.payload, 'cashier', command(), allow)).toThrow('权限');
    expect(() => payCustomerCostsWithFunds(initial, 'cashier', command(), () => { throw new Error('FORBIDDEN'); })).toThrow('FORBIDDEN');
  });

  it('protects posted sources against direct edits, deletes and generic sync', () => {
    const result = payCustomerCostsWithFunds(fixture(), 'admin', command(), allow).payload;
    for (const action of ['edit', 'delete']) expect(() => payCustomerCostsWithFunds(result, 'admin', { ...command(), action, paymentId: 'cost-payment' }, allow)).toThrow('先撤销核实');
    const changed = structuredClone(result);
    changed.costs[0].paymentRecords[0].amount = 29;
    expect(() => protectReconciledFundsHistory(result, changed)).toThrow('不可直接修改');
    expect(() => protectReconciledFundsHistory(result, structuredClone(result))).not.toThrow();
  });

  it('keeps legacy payments pending instead of retroactively posting them as new', () => {
    const legacy = payCustomerCostsWithFunds(fixture(), 'admin', { ...command(), funds: undefined }, allow).payload;
    expect(legacy.funds.entries).toEqual([]);
    expect(previewFundsHistory(legacy).pending).toHaveLength(1);
    expect(() => payCustomerCostsWithFunds(legacy, 'admin', command(), allow)).toThrow('历史资金核实');
    expect(() => payCustomerCostsWithFunds(fixture(), 'admin', { ...command(), amount: 1.001 }, allow)).toThrow('两位小数');
  });
});
