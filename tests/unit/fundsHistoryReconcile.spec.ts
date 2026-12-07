import { expect, it } from 'vitest';
import { fundsHistoryView, previewFundsHistory, reconcileFundsHistory, protectReconciledFundsHistory, revokeFundsReconciliation } from '../../server/funds-history.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { fundsAccountsView, requireFundsAccount, saveFundsAccount } from '../../server/funds-accounts.mjs';
import { rejectCustomerReceipt, deleteRejectedCustomerReceipt } from '../../server/customer-receipt-review.mjs';

function fixture() {
  return {
    users: [{ id: 'admin', role: '管理员', status: '正常' }, { id: 'accountant', role: '会计', status: '正常', permissionGroupId: 'finance' }],
    permissionGroups: [{ id: 'finance', permissions: ['fundsView', 'fundsReconcile', 'payment', 'paymentEdit'] }],
    payments: [{ id: 'p', amount: 12, paymentDate: '2026-11-02', method: '现金' }],
    // Explicitly submitted receipts are eligible for account verification.
    funds: { schemaVersion: 1, version: 1, receiptReviews: { p: { status: 'pending', version: 1, accountId: 'a', history: [] } }, accounts: [{ id: 'a', version: 1, enabled: true, openingDate: '2026-11-01', openingBalanceMinor: 100, grants: [{ userId: 'accountant', rights: ['reconcile'] }] }], entries: [], audit: [], operations: {} },
  };
}
function command(payload: ReturnType<typeof fixture>) {
  const item = previewFundsHistory(payload).pending[0];
  return { type: 'funds.reconcile', operationId: 'verify', version: 1, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: '核对银行凭证', reviewVersion: 1, verificationAttachments: [{ id: 'proof', name: 'proof.png', url: '/uploads/proof' }], splits: [{ accountId: 'a', amountMinor: 1200 }] };
}

it('allows independent verification and rejection without granting business or sibling operations', () => {
  const payload = fixture();
  payload.permissionGroups[0].permissions = ['fundsHistoryView'];
  Object.assign(payload, { clients: [{ id: 'client', company: '独立核实客户' }] });
  Object.assign(payload.payments[0], { clientId: 'client', docId: '2026110200001', note: '核实备注' });
  expect(fundsHistoryView(payload, 'accountant').pending[0]).toMatchObject({ counterpartyName: '独立核实客户', note: '核实备注' });
  expect(fundsAccountsView(payload, 'accountant').accounts[0].effectiveRights).toEqual(['reconcile']);
  for (const right of ['post', 'transfer', 'correct', 'view']) expect(() => requireFundsAccount(payload, 'accountant', 'a', right)).toThrow('权限');
  expect(() => saveFundsAccount(payload, 'accountant', {})).toThrow('权限');
  const verified = reconcileFundsHistory(payload, 'accountant', command(payload)).payload;
  expect(verified.funds.entries).toHaveLength(1);
  const event = verified.funds.events[0];
  const revoked = revokeFundsReconciliation(verified, 'accountant', { type: 'funds.reconcile.revoke', operationId: 'revoke', version: verified.funds.version, eventId: event.id, eventVersion: event.version, reason: '重新核对' }).payload;
  expect(fundsBalanceMinor(revoked, 'a')).toBe(100);
  const rejected = rejectCustomerReceipt(payload, 'accountant', { type: 'funds.receipt.reject', operationId: 'reject', paymentId: 'p', version: 1, reviewVersion: 1, reason: '凭证不符' }).payload;
  expect(rejected.funds.receiptReviews.p.status).toBe('rejected');
  expect(() => deleteRejectedCustomerReceipt(rejected, 'accountant', {})).toThrow('权限');
});

it('exposes exact business links and explicit account identities without changing evidence', () => {
  const payload = fixture();
  Object.assign(payload, { clients: [{ id: 'client', name: '客户联系人', company: '测试客户' }] });
  Object.assign(payload.payments[0], { clientId: 'client', docId: 'sale-2026112510001-1', note: '设备回款' });
  const before = structuredClone(payload);
  const raw = previewFundsHistory(payload).pending[0];
  const item = fundsHistoryView(payload, 'admin').pending[0];
  expect(item.source).toMatchObject({ type: 'customerReceipt', id: 'payment:p', records: [{ id: 'p', documentId: 'sale-2026112510001-1', paymentId: 'p', clientId: 'client' }] });
  expect(item.accountIds).toEqual(['a']);
  expect(item.counterpartyName).toBe('测试客户');
  expect(item.note).toBe('设备回款');
  expect(item.fingerprint).toBe(raw.fingerprint);
  const saved = reconcileFundsHistory(payload, 'admin', command(payload)).payload;
  expect(fundsHistoryView(saved, 'admin').verified[0].accountIds).toEqual(['a']);
  expect(fundsHistoryView(saved, 'admin').verified[0]).toMatchObject({ counterpartyName: '测试客户', note: '设备回款' });
  expect(payload).toEqual(before);
});

it('does not substitute a contact when the customer company name is missing', () => {
  const payload = fixture();
  Object.assign(payload, { clients: [{ id: 'client', name: '客户联系人', company: ' ' }] });
  Object.assign(payload.payments[0], { clientId: 'client' });
  expect(fundsHistoryView(payload, 'admin').pending[0].counterpartyName).toBe('');
});

it('shows the supplier rather than the customer for cost payments without changing evidence', () => {
  const payload = { ...fixture(), clients: [{ id: 'client', name: '客户甲' }], costs: [
    { id: 'cost-a', clientId: 'client', supplier: '供应商甲', note: '配件费', paymentRecords: [{ id: 'pay-cost', amount: 10, totalAmount: 10, paymentDate: '2026-11-02', method: '现金' }] },
  ] };
  Object.assign(payload.funds, { costPaymentReviews: { 'pay-cost': { status: 'pending', version: 1, accountId: 'a', history: [] } } });
  const before = structuredClone(payload);
  const raw = previewFundsHistory(payload).pending.find(item => item.sourceType === 'costPayment');
  const item = fundsHistoryView(payload, 'admin').pending.find(item => item.sourceType === 'costPayment');
  expect(item).toMatchObject({ counterpartyName: '供应商甲', note: '配件费', fingerprint: raw.fingerprint });
  expect(payload).toEqual(before);
  payload.costs[0].supplier = '';
  expect(fundsHistoryView(payload, 'admin').pending.find(item => item.sourceType === 'costPayment').counterpartyName).toBe('');
  payload.costs[0].supplier = '供应商甲';
  Object.assign(payload.costs[0].paymentRecords[0], { supplier: '付款供应商' });
  expect(fundsHistoryView(payload, 'admin').pending.find(item => item.sourceType === 'costPayment').counterpartyName).toBe('付款供应商');
  expect(before.costs[0].supplier).toBe('供应商甲');
});

it('rebuilds historical facts, posts once and preserves verification evidence', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  const request = command(payload);
  const saved = reconcileFundsHistory(payload, 'accountant', request);
  expect(payload).toEqual(before);
  expect(fundsBalanceMinor(saved.payload, 'a')).toBe(1300);
  expect(saved.payload.funds.events[0].verificationReason).toBe(request.reason);
  expect(saved.payload.funds.events[0].evidenceFingerprint).toBe(request.fingerprint);
  expect(fundsHistoryView(saved.payload, 'accountant').pending).toEqual([]);
  expect(fundsHistoryView(saved.payload, 'accountant').verified).toEqual([
    expect.objectContaining({ sourceType: 'customerReceipt', sourceId: 'payment:p', status: 'verified', amountMinor: 1200, occurredOn: '2026-11-02', issues: [] }),
  ]);
  expect(reconcileFundsHistory(JSON.parse(JSON.stringify(saved.payload)), 'accountant', request).replay).toBe(true);
  expect(() => reconcileFundsHistory(saved.payload, 'accountant', { ...request, operationId: 'again', version: 2 })).toThrow('已经入账');
  payload.payments[0].amount = 13;
  expect(() => reconcileFundsHistory(payload, 'accountant', request)).toThrow('证据已变化');
});

it('applies opening date boundary and retains real historical negative balances', () => {
  const payload = fixture();
  payload.payments[0].paymentDate = '2026-10-31';
  expect(() => reconcileFundsHistory(payload, 'admin', command(payload))).toThrow('期初');
  // Unmanaged historical refunds retain the pre-opening assignment behavior.
  payload.payments[0].amount = -12;
  const older = reconcileFundsHistory(payload, 'admin', command(payload));
  expect(fundsBalanceMinor(older.payload, 'a')).toBe(100);
  expect(older.payload.funds.entries[0].affectsBalance).toBe(false);
  payload.payments[0].paymentDate = '2026-11-01';
  payload.payments[0].amount = -12;
  const negative = reconcileFundsHistory(payload, 'admin', command(payload));
  expect(fundsBalanceMinor(negative.payload, 'a')).toBe(-1100);
});

it('requires source rights and account grant even on replay and hides inaccessible source types', () => {
  const payload = fixture();
  const request = command(payload);
  const saved = reconcileFundsHistory(payload, 'accountant', request).payload;
  saved.funds.accounts[0].grants = [];
  expect(reconcileFundsHistory(saved, 'accountant', request).replay).toBe(true);
  saved.permissionGroups[0].permissions = ['fundsView', 'payment', 'paymentEdit'];
  expect(() => reconcileFundsHistory(saved, 'accountant', request)).toThrow('权限');
  saved.permissionGroups[0].permissions = ['fundsReconcile'];
  expect(() => fundsHistoryView(saved, 'accountant')).toThrow('权限');
  payload.permissionGroups[0].permissions = ['fundsReconcile'];
  expect(() => fundsHistoryView(payload, 'accountant')).toThrow('权限');
  expect(() => reconcileFundsHistory(payload, 'accountant', request)).toThrow('权限');
  payload.permissionGroups[0].permissions = [];
  expect(() => fundsHistoryView(payload, 'accountant')).toThrow('权限');
});

it('rejects missing evidence, forged totals, offsets and stale versions without mutation', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  const request = command(payload);
  expect(() => reconcileFundsHistory(payload, 'admin', { ...request, reason: '' })).toThrow('依据');
  expect(() => reconcileFundsHistory(payload, 'admin', { ...request, version: 2 })).toThrow('版本');
  expect(() => reconcileFundsHistory(payload, 'admin', { ...request, splits: [{ accountId: 'a', amountMinor: 999 }] })).toThrow('总额不一致');
  expect(payload).toEqual(before);
  payload.payments[0].method = '';
  expect(() => reconcileFundsHistory(payload, 'admin', command(payload))).toThrow('不完整');
  payload.payments[0].method = '来往顶账';
  expect(() => reconcileFundsHistory(payload, 'admin', request)).toThrow();
});

it('freezes verified source evidence across every persistence path', () => {
  const original = fixture();
  const saved = reconcileFundsHistory(original, 'admin', command(original)).payload;
  expect(() => protectReconciledFundsHistory(saved, structuredClone(saved))).not.toThrow();
  const changed = structuredClone(saved);
  changed.payments[0].amount = 100;
  expect(() => protectReconciledFundsHistory(saved, changed)).toThrow('不可直接修改或删除');
  changed.payments = [];
  expect(() => protectReconciledFundsHistory(saved, changed)).toThrow('不可直接修改或删除');
  expect(() => protectReconciledFundsHistory(original, saved)).not.toThrow();
});

it('attests missing date and method without rewriting original evidence and replays exactly once', () => {
  const payload = fixture();
  payload.payments[0].paymentDate = '';
  payload.payments[0].method = '';
  const before = structuredClone(payload);
  const request = { ...command(payload), supplement: { occurredOn: '2026-11-02', method: '银行转账' } };
  const saved = reconcileFundsHistory(payload, 'accountant', request);
  expect(payload).toEqual(before);
  expect(saved.payload.payments).toEqual(before.payments);
  expect(fundsBalanceMinor(saved.payload, 'a')).toBe(1300);
  expect(saved.payload.funds.events[0]).toMatchObject({ occurredOn: '2026-11-02', method: '银行转账', evidenceSupplement: request.supplement, verificationReason: request.reason });
  expect(reconcileFundsHistory(saved.payload, 'accountant', request).replay).toBe(true);
  expect(() => reconcileFundsHistory(saved.payload, 'accountant', { ...request, supplement: { ...request.supplement, occurredOn: '2026-11-03' } })).toThrow('不同请求');
  expect(() => protectReconciledFundsHistory(saved.payload, structuredClone(saved.payload))).not.toThrow();
});

it('rejects attestation overwrites, invalid dates, offsets, missing amount and unexpected fields', () => {
  const payload = fixture();
  const before = structuredClone(payload);
  expect(() => reconcileFundsHistory(payload, 'admin', { ...command(payload), supplement: { occurredOn: '2026-11-03' } })).toThrow('已有');
  payload.payments[0].paymentDate = '';
  for (const supplement of [{ occurredOn: '2026-02-30' }, { occurredOn: '2026-11-03', amountMinor: 1200 }, { occurredOn: '2026-11-03', method: '来往顶账' }]) {
    expect(() => reconcileFundsHistory(payload, 'admin', { ...command(payload), supplement })).toThrow();
  }
  payload.payments[0].amount = 0;
  expect(() => reconcileFundsHistory(payload, 'admin', { ...command(payload), supplement: { occurredOn: '2026-11-03' } })).toThrow('不完整');
  expect(before.funds.entries).toEqual([]);
  expect(payload.funds.entries).toEqual([]);
});

it('allows revoking a verified reconciliation without tripping the reconciliation guard', () => {
  const payload = fixture();
  const verified = reconcileFundsHistory(payload, 'accountant', command(payload)).payload;
  const event = verified.funds.events[0];
  const revoked = revokeFundsReconciliation(verified, 'accountant', { type: 'funds.reconcile.revoke', operationId: 'revoke-guard', version: verified.funds.version, eventId: event.id, eventVersion: event.version, reason: '重新核对' }).payload;
  expect(() => protectReconciledFundsHistory(verified, revoked)).not.toThrow();
});