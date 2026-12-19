import { describe, expect, it } from 'vitest';
import { payCustomerCostsWithFunds, savePaidCostWithFunds } from '../../server/cost-payment-funds.mjs';
import { costPaymentReviewView, protectCostPaymentReviews } from '../../server/cost-payment-review.mjs';
import { fundsHistoryView, previewFundsHistory, protectReconciledFundsHistory, reconcileFundsHistory, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { payCustomerCosts } from '../../server/cost-payments.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { publicPayload } from '../../server/access.mjs';

const proof = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };
const fixture = () => ({ users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }], clients: [{ id: 'client' }], records: [{ id: 'fee', docId: 'doc', clientId: 'client', fee: 1000, paid: 0 }], costs: [{ id: 'cost', clientId: 'client', docId: 'doc', amount: 30, supplier: 'Supplier', paymentStatus: 'unpaid', note: 'Cost', reimburser: 'Admin', costType: 'Hardware', attachments: [proof] }], funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [] }], entries: [], events: [], audit: [], operations: {} } });
const command = () => ({ operationId: 'payment', costIds: ['cost'], amount: 30, paymentDate: '2026-11-02', attachments: [proof], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 3000 }] } });
const allow = () => {};
const submit = (payload = fixture(), cmd = command()) => payCustomerCostsWithFunds(payload, 'admin', cmd, allow);
// 历史待核实记录：业务上已登记付款但从未动资金，funds 里留有旧的 pending 核实字段。
const legacyPending = () => {
  const payload = payCustomerCosts(fixture(), 'admin', command(), allow).payload;
  payload.funds.costPaymentReviews = { payment: { status: 'pending', version: 1, accountId: 'a', rejectionReason: '', history: [] } };
  return payload;
};

describe('cost payment direct posting', () => {
  it('posts a cost payment straight into the ledger and replays the same request once', () => {
    const initial = fixture();
    const result = submit(initial);
    expect(initial.costs[0].paymentStatus).toBe('unpaid');
    expect(initial.funds.entries).toEqual([]);
    expect(result.payload.costs[0].paymentStatus).toBe('paid');
    expect(result.payload.funds.entries).toHaveLength(1);
    expect(result.payload.funds.events).toHaveLength(1);
    expect(result.payload.funds.events[0]).toMatchObject({ sourceType: 'costPayment', sourceId: 'cost:payment', direction: 'out', amountMinor: 3000 });
    expect(fundsBalanceMinor(result.payload, 'a')).toBe(7000);
    expect(costPaymentReviewView(result.payload, 'payment')).toMatchObject({ status: 'verified', rejectionReason: '' });
    expect(fundsHistoryView(result.payload, 'admin').pending).toEqual([]);
    expect(fundsHistoryView(result.payload, 'admin').verified).toEqual([]);
    const replay = submit(result.payload);
    expect(replay.replay).toBe(true);
    expect(replay.payload.funds.entries).toHaveLength(1);
    expect(replay.payload.version).toBe(result.payload.version);
    expect(() => submit(result.payload, { ...command(), amount: 20 })).toThrow('不同请求');
  });

  it('requires a usable account and voucher and refuses an overdraft without touching the payload', () => {
    const initial = fixture();
    const snapshot = structuredClone(initial);
    expect(() => submit(initial, { ...command(), funds: undefined })).toThrow('付款资金分配格式不正确');
    expect(() => submit(initial, { ...command(), attachments: [{ id: '../evil', url: '/uploads/evil', name: 'x' }] })).toThrow('付款凭证');
    expect(() => submit(initial, { ...command(), funds: { ...command().funds, splits: [{ accountId: 'missing', amountMinor: 3000 }] } })).toThrow();
    expect(initial).toEqual(snapshot);
    const poor = fixture(); poor.funds.accounts[0].openingBalanceMinor = 100;
    expect(() => submit(poor)).toThrow('账户余额不足');
    expect(poor.funds.entries).toEqual([]);
    expect(poor.costs[0].paymentStatus).toBe('unpaid');
  });

  it('refuses the removed verification actions for cost payments', () => {
    const saved = submit().payload;
    const event = saved.funds.events[0];
    expect(() => reconcileFundsHistory(saved, 'admin', { type: 'funds.reconcile', operationId: 'verify', key: JSON.stringify(['costPayment', 'cost:payment']), fingerprint: 'x', version: saved.funds.version, sourceVersion: 1 })).toThrow('无需资金核实');
    expect(() => revokeFundsReconciliation(saved, 'admin', { type: 'funds.reconcile.revoke', operationId: 'revoke', version: saved.funds.version, eventId: event.id, eventVersion: event.version, reason: '核对' })).toThrow('不能撤销核实');
    expect(() => submit(saved, { ...command(), operationId: 'edit-payment', action: 'edit', paymentId: 'payment' })).toThrow('已入账付款不可直接修改或删除');
    expect(() => submit(saved, { ...command(), operationId: 'delete-payment', action: 'delete', paymentId: 'payment' })).toThrow('已入账付款不可直接修改或删除');
    expect(submit(saved).replay).toBe(true);
  });

  it('keeps legacy pending fields readable and out of the reconciliation view', () => {
    const legacy = legacyPending();
    expect(legacy.costs[0].paymentRecords[0].method).toBeUndefined();
    expect(costPaymentReviewView(legacy, 'payment')).toMatchObject({ status: 'pending', version: 1, accountId: 'a' });
    expect(previewFundsHistory(legacy).pending).toHaveLength(1);
    expect(fundsHistoryView(legacy, 'admin').pending).toEqual([]);
    expect(fundsHistoryView(legacy, 'admin').verified).toEqual([]);
    expect(legacy.funds.events).toEqual([]);
    expect(fundsBalanceMinor(legacy, 'a')).toBe(10000);
  });

  it('protects posted payments from generic payload tampering', () => {
    const saved = submit().payload;
    expect(() => protectReconciledFundsHistory(saved, { ...saved, costs: [{ ...saved.costs[0], paymentRecords: [] }] })).toThrow('已入账收付不可直接修改或删除');
    expect(() => protectReconciledFundsHistory(saved, { ...saved, funds: { ...saved.funds, version: saved.funds.version + 1 } })).not.toThrow();
  });

  it('skips legacy cost reviews the user cannot see instead of rejecting every save', () => {
    const legacy = legacyPending();
    const payload = { ...legacy, inventory: { documents: [] }, permissionGroups: [{ id: 'ops', name: '运维和技术', permissions: ['feeCreate'] }] };
    payload.users = [
      { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
      { id: 'ops', name: 'Ops', role: '运维和技术', permissionGroupId: 'ops', status: '正常' },
    ];
    expect(publicPayload(payload, 'ops').costs).toEqual([]);
    const view = publicPayload(payload, 'ops');
    const next = structuredClone(view);
    next.records = [...next.records, { id: 'new', clientId: 'client', docId: '202612100001', fee: 100, recordDate: '2026-12-10' }];
    expect(() => protectCostPaymentReviews(payload, next, 'ops')).not.toThrow();
    expect(() => protectCostPaymentReviews(payload, { ...payload, costs: [] }, 'admin')).toThrow('不能直接修改或删除');
  });

  it('atomically saves a paid cost with its first payment, retries and rejects stale cost edits', () => {
    const initial = fixture();
    const cost = { ...initial.costs[0], paymentStatus: 'paid' };
    const cmd = { ...command(), cost, expectedCost: initial.costs[0] };
    const result = savePaidCostWithFunds(initial, 'admin', cmd, allow, (_, next) => structuredClone(next));
    const saved = result.payload;
    expect(initial.costs[0].paymentStatus).toBe('unpaid');
    expect(saved.costs[0].paymentStatus).toBe('paid');
    expect(saved.costs[0].paymentRecords).toHaveLength(1);
    expect(saved.funds.entries).toHaveLength(1);
    expect(fundsBalanceMinor(saved, 'a')).toBe(7000);
    expect(savePaidCostWithFunds(saved, 'admin', cmd, allow, (_, next) => next).replay).toBe(true);
    expect(saved.funds.entries).toHaveLength(1);
    expect(() => savePaidCostWithFunds(initial, 'admin', { ...cmd, expectedCost: { ...cmd.expectedCost, amount: 40 } }, allow, (_, next) => next)).toThrow('已变更');
    expect(() => savePaidCostWithFunds(saved, 'admin', { ...cmd, paymentDate: '2026-11-03' }, allow, (_, next) => next)).toThrow('不同请求');
  });
});
