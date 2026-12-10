import { describe, expect, it } from 'vitest';
import { previewFundsHistory, reconcileFundsHistory, revokeFundsReconciliation, protectReconciledFundsHistory } from '../../server/funds-history.mjs';
import { fundsLedgerView } from '../../server/funds-report.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { rejectCustomerReceipt, deleteRejectedCustomerReceipt } from '../../server/customer-receipt-review.mjs';
import { submitCostPaymentForReview, rejectCostPayment } from '../../server/cost-payment-review.mjs';
import { deleteRejectedPayment } from '../../server/rejected-payment-delete.mjs';

const proof = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };
const allow = () => {};

function receiptFixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'accountant', role: '会计', status: '正常', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', permissions: ['fundsView', 'fundsReconcile', 'payment', 'paymentEdit'] }],
    payments: [{ id: 'p', amount: 12, paymentDate: '2026-11-02', method: '现金' }],
    funds: { schemaVersion: 1, version: 1, receiptReviews: { p: { status: 'pending', version: 1, accountId: 'a', history: [] } }, accounts: [{ id: 'a', version: 1, enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 100, grants: [{ userId: 'accountant', rights: ['reconcile'] }] }], entries: [], audit: [], operations: {} },
  };
}

function costFixture() {
  return {
    users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
    clients: [{ id: 'client' }],
    records: [{ id: 'fee', docId: 'doc', clientId: 'client', fee: 1000, paid: 0 }],
    costs: [{ id: 'cost', clientId: 'client', docId: 'doc', amount: 30, supplier: 'Supplier', paymentStatus: 'unpaid', note: 'Cost', reimburser: 'Admin', costType: 'Hardware', attachments: [proof] }],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [] }], entries: [], audit: [], operations: {} },
  };
}

// 核实 → 撤销核实 → 驳回 → 删除：删除入口要求这一笔先被驳回，驳回又要求它不在账上，
// 所以只有走完整条链路才能到达「业务对象已删、资金痕迹仍在」的状态。
function rejectedReceipt() {
  const verified = reconcileFundsHistory(receiptFixture(), 'accountant', {
    type: 'funds.reconcile', operationId: 'verify', version: 1, sourceVersion: 1,
    key: JSON.stringify(['customerReceipt', 'payment:p']),
    fingerprint: previewFundsHistory(receiptFixture()).pending[0].fingerprint,
    reason: '核对银行凭证', reviewVersion: 1,
    verificationAttachments: [{ id: 'proof', name: 'proof.png', url: '/uploads/proof' }],
    splits: [{ accountId: 'a', amountMinor: 1200 }],
  }).payload;
  const event = verified.funds.events[0];
  const revoked = revokeFundsReconciliation(verified, 'accountant', {
    type: 'funds.reconcile.revoke', operationId: 'revoke', version: verified.funds.version,
    eventId: event.id, eventVersion: event.version, reason: '金额录错',
  }).payload;
  return rejectCustomerReceipt(revoked, 'accountant', {
    type: 'funds.receipt.reject', operationId: 'reject', paymentId: 'p',
    version: revoked.funds.version, reviewVersion: revoked.funds.receiptReviews.p.version, reason: '凭证不符',
  }).payload;
}

function deleteReceipt(payload, operationId = 'delete') {
  const review = payload.funds.receiptReviews.p;
  return deleteRejectedCustomerReceipt(payload, 'admin', {
    type: 'funds.receipt.delete', operationId, paymentId: 'p',
    version: payload.funds.version, reviewVersion: review.version,
  }).payload;
}

describe('voiding funds traces of a deleted rejected receipt', () => {
  it('removes the posting and its reversal from the ledger while keeping the audit trail', () => {
    const rejected = rejectedReceipt();
    expect(fundsBalanceMinor(rejected, 'a')).toBe(100);
    const before = fundsLedgerView(rejected, 'admin', { accountId: 'a' });
    expect(before).toMatchObject({ incomeMinor: 1200, reversalMinor: -1200, netMinor: 0, closingMinor: 100 });
    expect(before.entries).toHaveLength(2);

    const deleted = deleteReceipt(rejected);
    const after = fundsLedgerView(deleted, 'admin', { accountId: 'a' });
    expect(after).toMatchObject({ incomeMinor: 0, reversalMinor: 0, netMinor: 0, closingMinor: 100, openingMinor: 100 });
    expect(after.entries).toEqual([]);
    expect(fundsBalanceMinor(deleted, 'a')).toBe(100);
    expect(fundsLedgerView(deleted, 'admin', {})).toMatchObject({ incomeMinor: 0, reversalMinor: 0, netMinor: 0 });

    // 作废是标记，不是物理删除：事件与分录都还在，审计链不断。
    expect(deleted.funds.events).toHaveLength(2);
    expect(deleted.funds.entries).toHaveLength(2);
    expect(deleted.funds.events.every(event => event.voided === true)).toBe(true);
    expect(deleted.funds.events.every(event => event.voidedBy === 'admin' && event.voidedAt)).toBe(true);
    expect(deleted.funds.entries.every(entry => entry.voided === true)).toBe(true);
  });

  it('no longer treats the voided posting as verified evidence', () => {
    const deleted = deleteReceipt(rejectedReceipt());
    expect(() => protectReconciledFundsHistory(deleted, structuredClone(deleted))).not.toThrow();
    const changed = structuredClone(deleted);
    changed.funds.events = [];
    expect(() => protectReconciledFundsHistory(deleted, changed)).not.toThrow();
  });

  it('replays the deletion instead of voiding twice', () => {
    const rejected = rejectedReceipt();
    const command = { type: 'funds.receipt.delete', operationId: 'delete-once', paymentId: 'p', version: rejected.funds.version, reviewVersion: rejected.funds.receiptReviews.p.version };
    const once = deleteRejectedCustomerReceipt(rejected, 'admin', command);
    const twice = deleteRejectedCustomerReceipt(once.payload, 'admin', command);
    expect(twice.replay).toBe(true);
    expect(twice.payload.funds.events).toEqual(once.payload.funds.events);
    expect(once.payload.funds.audit.at(-1)).toMatchObject({ action: 'voided', actorId: 'admin', sourceType: 'customerReceipt', sourceId: 'payment:p', eventIds: once.payload.funds.events.filter(event => event.voided).map(event => event.id) });
  });
});

describe('voiding funds traces of a deleted rejected cost payment', () => {
  it('removes the cost posting and its reversal from the ledger', () => {
    const submitted = submitCostPaymentForReview(costFixture(), 'admin', { operationId: 'payment', costIds: ['cost'], amount: 30, paymentDate: '2026-11-02', attachments: [proof], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 3000 }] } }, allow).payload;
    const verified = reconcileFundsHistory(submitted, 'admin', {
      type: 'funds.reconcile', operationId: 'verify-cost', version: submitted.funds.version, sourceVersion: 1,
      key: JSON.stringify(['costPayment', 'cost:payment']),
      fingerprint: previewFundsHistory(submitted).pending.find(item => item.sourceId === 'cost:payment').fingerprint,
      reason: '核对现金', reviewVersion: submitted.funds.costPaymentReviews.payment.version,
      verificationAttachments: [{ id: 'proof', name: 'proof.png', url: '/uploads/proof' }],
      splits: [{ accountId: 'a', amountMinor: 3000 }],
    }).payload;
    const event = verified.funds.events[0];
    const revoked = revokeFundsReconciliation(verified, 'admin', { type: 'funds.reconcile.revoke', operationId: 'revoke-cost', version: verified.funds.version, eventId: event.id, eventVersion: event.version, reason: '账户录错' }).payload;
    const rejected = rejectCostPayment(revoked, 'admin', { type: 'funds.cost.reject', operationId: 'reject-cost', paymentId: 'payment', reviewVersion: revoked.funds.costPaymentReviews.payment.version, version: revoked.funds.version, reason: '账户有误' }).payload;
    expect(fundsLedgerView(rejected, 'admin', { accountId: 'a' })).toMatchObject({ incomeMinor: 0, expenseMinor: 3000, reversalMinor: 3000, closingMinor: 10000 });

    const deleted = deleteRejectedPayment(rejected, 'admin', { type: 'funds.payment.delete', operationId: 'delete-cost', sourceType: 'costPayment', sourceId: 'cost:payment', reviewVersion: rejected.funds.costPaymentReviews.payment.version, version: rejected.funds.version }).payload;
    expect(fundsLedgerView(deleted, 'admin', { accountId: 'a' })).toMatchObject({ incomeMinor: 0, expenseMinor: 0, reversalMinor: 0, netMinor: 0, closingMinor: 10000 });
    expect(fundsLedgerView(deleted, 'admin', { accountId: 'a' }).entries).toEqual([]);
    expect(fundsBalanceMinor(deleted, 'a')).toBe(10000);
    expect(deleted.funds.events.every(item => item.voided === true)).toBe(true);
  });
});
