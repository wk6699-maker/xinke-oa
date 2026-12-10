import { describe, expect, it } from 'vitest';
import { submitCostPaymentForReview, rejectCostPayment, costPaymentReviewView, protectCostPaymentReviews, savePaidCostForReview } from '../../server/cost-payment-review.mjs';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { publicPayload } from '../../server/access.mjs';

const proof = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };
const fixture = () => ({ users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }], clients: [{ id: 'client' }], records: [{ id: 'fee', docId: 'doc', clientId: 'client', fee: 1000, paid: 0 }], costs: [{ id: 'cost', clientId: 'client', docId: 'doc', amount: 30, supplier: 'Supplier', paymentStatus: 'unpaid', note: 'Cost', reimburser: 'Admin', costType: 'Hardware', attachments: [proof] }], funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [] }], entries: [], events: [], audit: [], operations: {} } });
const command = () => ({ operationId: 'payment', costIds: ['cost'], amount: 30, paymentDate: '2026-11-02', attachments: [proof], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 3000 }] } });
const allow = () => {};
const submit = (payload = fixture(), cmd = command()) => submitCostPaymentForReview(payload, 'admin', cmd, allow).payload;
const approval = (payload) => {
  const item = previewFundsHistory(payload).pending.find(item => item.sourceId === 'cost:payment');
  return { type: 'funds.reconcile', operationId: 'approve', version: payload.funds.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: 'Checked', reviewVersion: payload.funds.costPaymentReviews.payment.version, verificationAttachments: [proof], splits: [{ accountId: 'a', amountMinor: 3000 }] };
};

describe('cost payment staged verification', () => {
  function rejectedCorrection() {
    const saved = submit();
    const rejected = rejectCostPayment(saved, 'admin', { type: 'funds.cost.reject', operationId: 'reject', paymentId: 'payment', reviewVersion: 1, version: saved.funds.version, reason: 'Wrong account' }).payload;
    const before = rejected.costs[0];
    return { rejected, cmd: { ...command(), operationId: 'correct-cost', paymentId: 'payment', reviewVersion: 2, cost: { ...before, note: 'Corrected cost' }, expectedCost: before, funds: { ...command().funds, version: rejected.funds.version } } };
  }
  it('atomically saves rejected cost edits and resubmits the same payment once', () => {
    const { rejected, cmd } = rejectedCorrection();
    const snapshot = structuredClone(rejected);
    const result = savePaidCostForReview(rejected, 'admin', cmd, allow, (_, next) => structuredClone(next));
    expect(rejected).toEqual(snapshot);
    expect(result.payload.costs[0].note).toBe('Corrected cost');
    expect(result.payload.costs[0].paymentRecords).toHaveLength(1);
    expect(result.payload.costs[0].paymentRecords[0].id).toBe('payment');
    expect(result.payload.funds.costPaymentReviews.payment).toMatchObject({ status: 'pending', version: 3 });
    expect(result.payload.funds.entries).toEqual([]);
    expect(savePaidCostForReview(result.payload, 'admin', cmd, allow, (_, next) => next).replay).toBe(true);
    expect(() => savePaidCostForReview(result.payload, 'admin', { ...cmd, operationId: 'stale' }, allow, (_, next) => next)).toThrow();
  });
  it('allows changing a rejected single payment to unpaid while retaining its audit history', () => {
    const { rejected, cmd } = rejectedCorrection();
    cmd.cost.paymentStatus = 'unpaid';
    const result = savePaidCostForReview(rejected, 'admin', cmd, allow, (_, next) => structuredClone(next));
    expect(result.payload.costs[0]).toMatchObject({ paymentStatus: 'unpaid', note: 'Corrected cost', paymentRecords: [] });
    expect(result.payload.funds.costPaymentReviews.payment).toMatchObject({ status: 'withdrawn', version: 3 });
    expect(result.payload.funds.costPaymentReviews.payment.history.map(item => item.action)).toEqual(['submitted', 'rejected', 'withdrawn']);
    expect(fundsHistoryView(result.payload, 'admin').pending).toEqual([]);
    expect(result.payload.funds.entries).toEqual([]);
    expect(savePaidCostForReview(result.payload, 'admin', cmd, allow, (_, next) => next).replay).toBe(true);
  });
  it('resubmits or withdraws only the rejected installment without changing the other payment', () => {
    const first = { ...command(), amount: 10, funds: { ...command().funds, splits: [{ accountId: 'a', amountMinor: 1000 }] } };
    let payload = submit(fixture(), first);
    payload = submit(payload, { ...first, operationId: 'second', funds: { ...first.funds, version: payload.funds.version } });
    payload = rejectCostPayment(payload, 'admin', { type: 'funds.cost.reject', operationId: 'reject', paymentId: 'payment', reviewVersion: 1, version: payload.funds.version, reason: 'Wrong account' }).payload;
    const before = payload.costs[0];
    const other = before.paymentRecords[1];
    const cmd = { ...first, operationId: 'correct-installment', paymentId: 'payment', reviewVersion: 2, expectedCost: before, cost: { ...before, paymentStatus: 'paid' }, funds: { ...first.funds, version: payload.funds.version } };
    const resubmitted = savePaidCostForReview(payload, 'admin', cmd, allow, (_, next) => structuredClone(next)).payload;
    expect(resubmitted.costs[0].paymentStatus).toBe('unpaid');
    expect(resubmitted.costs[0].paymentRecords.find(item => item.id === 'second')).toEqual(other);
    expect(resubmitted.funds.costPaymentReviews.payment.status).toBe('pending');
    const withdrawn = savePaidCostForReview(payload, 'admin', { ...cmd, cost: { ...cmd.cost, paymentStatus: 'unpaid' } }, allow, (_, next) => structuredClone(next)).payload;
    expect(withdrawn.costs[0].paymentRecords).toEqual([other]);
    expect(withdrawn.funds.costPaymentReviews.payment.status).toBe('withdrawn');
    expect(withdrawn.funds.costPaymentReviews.second).toEqual(payload.funds.costPaymentReviews.second);
    expect(withdrawn.funds.entries).toEqual([]);
  });
  it('rejects stale, unauthorized or protected-field changes when correcting a rejected cost', () => {
    const { rejected, cmd } = rejectedCorrection();
    const normalize = (_, next) => structuredClone(next);
    expect(() => savePaidCostForReview(rejected, 'admin', { ...cmd, reviewVersion: 1 }, allow, normalize)).toThrow('已变化');
    expect(() => savePaidCostForReview(rejected, 'admin', { ...cmd, cost: { ...cmd.cost, amount: 1 } }, allow, normalize)).toThrow('不能更改');
    expect(() => savePaidCostForReview(rejected, 'admin', cmd, () => { throw new Error('FORBIDDEN'); }, normalize)).toThrow('FORBIDDEN');
    expect(() => savePaidCostForReview(rejected, 'admin', cmd, allow, () => { throw new Error('INVALID_COST'); })).toThrow('INVALID_COST');
    expect(costPaymentReviewView(rejected, 'payment').status).toBe('rejected');
  });
  it('saves business payment and pending review without posting, with exact replay', () => {
    const initial = fixture(); const saved = submit(initial);
    expect(initial.costs[0].paymentStatus).toBe('unpaid');
    expect(saved.costs[0].paymentStatus).toBe('paid');
    expect(saved.funds.entries).toEqual([]);
    expect(fundsBalanceMinor(saved, 'a')).toBe(10000);
    expect(fundsHistoryView(saved, 'admin').pending[0].receiptReview.status).toBe('pending');
    expect(submitCostPaymentForReview(saved, 'admin', command(), allow).replay).toBe(true);
  });
  it('requires proof, posts once and protects posted records', () => {
    const saved = submit(); const cmd = approval(saved);
    expect(() => reconcileFundsHistory(saved, 'admin', { ...cmd, verificationAttachments: [] })).toThrow('核实凭证');
    const verified = reconcileFundsHistory(saved, 'admin', cmd).payload;
    expect(fundsBalanceMinor(verified, 'a')).toBe(7000);
    expect(costPaymentReviewView(verified, 'payment').status).toBe('verified');
    expect(reconcileFundsHistory(verified, 'admin', cmd).replay).toBe(true);
    expect(() => submit(verified, { ...command(), operationId: 'edit', action: 'edit', paymentId: 'payment' })).toThrow('已入账');
  });
  it('allows rejecting a payment after its reconciliation was revoked', () => {
    const saved = submit();
    const verified = reconcileFundsHistory(saved, 'admin', approval(saved)).payload;
    const event = verified.funds.events.find(item => item.sourceId === 'cost:payment');
    const revoked = revokeFundsReconciliation(verified, 'admin', { type: 'funds.reconcile.revoke', operationId: 'revoke', version: verified.funds.version, eventId: event.id, eventVersion: event.version, reason: '重新核对' }).payload;
    expect(fundsBalanceMinor(revoked, 'a')).toBe(10000);
    expect(costPaymentReviewView(revoked, 'payment').status).toBe('pending');
    expect(fundsHistoryView(revoked, 'admin').pending.map(item => item.sourceId)).toContain('cost:payment');
    const rejected = rejectCostPayment(revoked, 'admin', { type: 'funds.cost.reject', operationId: 'reject-after-revoke', paymentId: 'payment', reviewVersion: revoked.funds.costPaymentReviews.payment.version, version: revoked.funds.version, reason: '撤销核实后驳回' }).payload;
    expect(costPaymentReviewView(rejected, 'payment').status).toBe('rejected');
  });
  it('retains payment on rejection and supports corrected resubmission', () => {
    const saved = submit();
    const rejected = rejectCostPayment(saved, 'admin', { type: 'funds.cost.reject', operationId: 'reject', paymentId: 'payment', reviewVersion: 1, version: saved.funds.version, reason: 'Wrong proof' }).payload;
    expect(rejected.costs).toEqual(saved.costs);
    expect(() => reconcileFundsHistory(rejected, 'admin', approval(rejected))).toThrow('已驳回');
    const payment = rejected.costs[0].paymentRecords[0];
    const corrected = submit(rejected, { ...command(), operationId: 'correct', action: 'edit', paymentId: 'payment', expectedUpdatedAt: payment.updatedAt || payment.createdAt, reviewVersion: 2, funds: { ...command().funds, version: rejected.funds.version } });
    expect(corrected.costs[0].paymentRecords).toHaveLength(1);
    expect(costPaymentReviewView(corrected, 'payment')).toMatchObject({ status: 'pending', version: 3, rejectionReason: '' });
  });
  it('hides unsubmitted legacy payments and blocks generic tampering', () => {
    const saved = submit(); const legacy = structuredClone(saved); delete legacy.funds.costPaymentReviews;
    expect(fundsHistoryView(legacy, 'admin').pending).toEqual([]);
    expect(() => reconcileFundsHistory(legacy, 'admin', approval(saved))).toThrow('选择账户并保存');
    expect(() => protectCostPaymentReviews(saved, { ...saved, costs: [] }, 'admin')).toThrow('不能直接修改或删除');
  });
  it('skips cost payments the user cannot see instead of rejecting every save', () => {
    // 没有成本查看权限的用户从 publicPayload 拿到的 costs 是空数组，
    // 保护逻辑要求它们原样带回会把该用户的每一次整包保存都判成篡改。
    const saved = submit();
    const payload = { ...saved, inventory: { documents: [] }, permissionGroups: [{ id: 'ops', name: '运维和技术', permissions: ['feeCreate'] }] };
    payload.users = [
      { id: 'admin', name: 'Admin', role: '管理员', status: '正常' },
      { id: 'ops', name: 'Ops', role: '运维和技术', permissionGroupId: 'ops', status: '正常' },
    ];
    const view = publicPayload(payload, 'ops');
    expect(view.costs).toEqual([]);
    const next = structuredClone(view);
    next.records = [...next.records, { id: 'new', clientId: 'client', docId: '202612100001', fee: 100, recordDate: '2026-12-10' }];
    expect(() => protectCostPaymentReviews(payload, next, 'ops')).not.toThrow();
    // 管理员看得见这条成本，仍然受保护。
    expect(() => protectCostPaymentReviews(payload, { ...payload, costs: [] }, 'admin')).toThrow('不能直接修改或删除');
  });
  it('enforces available balance on newly submitted payments', () => {
    const initial = fixture(); initial.funds.accounts[0].openingBalanceMinor = 100;
    const saved = submit(initial);
    expect(() => reconcileFundsHistory(saved, 'admin', approval(saved))).toThrow();
    expect(saved.funds.entries).toEqual([]);
  });
  it('atomically saves a paid cost, retries and rejects stale cost edits', () => {
    const initial = fixture(); const cost = { ...initial.costs[0], paymentStatus: 'paid' };
    const cmd = { ...command(), cost, expectedCost: initial.costs[0] };
    const saved = savePaidCostForReview(initial, 'admin', cmd, allow, (_, next) => structuredClone(next)).payload;
    expect(saved.costs[0].paymentRecords).toHaveLength(1);
    expect(saved.funds.entries).toEqual([]);
    expect(savePaidCostForReview(saved, 'admin', cmd, allow, (_, next) => next).replay).toBe(true);
    expect(() => savePaidCostForReview(initial, 'admin', { ...cmd, expectedCost: { ...cmd.expectedCost, amount: 40 } }, allow, (_, next) => next)).toThrow('已变更');
  });
});
