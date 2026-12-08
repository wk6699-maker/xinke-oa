import { describe, expect, it } from 'vitest';
import { submitCostPaymentForReview, rejectCostPayment } from '../../server/cost-payment-review.mjs';
import { fundsHistoryView, previewFundsHistory } from '../../server/funds-history.mjs';
import { rejectSubmittedPayment } from '../../server/funds-history.mjs';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { salaryFields } from '../../server/payroll.mjs';
import { deleteRejectedPayment, canDeleteRejected } from '../../server/rejected-payment-delete.mjs';

const proof = { id: 'proof', name: 'proof.png', url: '/uploads/proof', mime: 'image/png', size: 1 };
const allow = () => {};

function costFixture() {
  return {
    users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
    clients: [{ id: 'client' }],
    records: [{ id: 'fee', docId: 'doc', clientId: 'client', fee: 1000, paid: 0 }],
    costs: [{ id: 'cost', clientId: 'client', docId: 'doc', amount: 30, supplier: 'Supplier', paymentStatus: 'unpaid', note: 'Cost', reimburser: 'Admin', costType: 'Hardware', attachments: [proof] }],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'a', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, grants: [] }], entries: [], events: [], audit: [], operations: {} },
  };
}

function rejectedCost() {
  const submitted = submitCostPaymentForReview(costFixture(), 'admin', { operationId: 'payment', costIds: ['cost'], amount: 30, paymentDate: '2026-11-02', attachments: [proof], funds: { version: 1, method: '现金', splits: [{ accountId: 'a', amountMinor: 3000 }] } }, allow).payload;
  return rejectCostPayment(submitted, 'admin', { type: 'funds.cost.reject', operationId: 'reject', paymentId: 'payment', reviewVersion: 1, version: submitted.funds.version, reason: '账户有误' }).payload;
}

const deleteCost = (payload, extra = {}) => ({ type: 'funds.payment.delete', operationId: 'delete-cost', sourceType: 'costPayment', sourceId: 'cost:payment', reviewVersion: 2, version: payload.funds.version, ...extra });

describe('rejected payment deletion', () => {
  it('offers deletion only for rejected, permitted records', () => {
    const rejected = rejectedCost();
    const pending = previewFundsHistory(rejected).pending.find(item => item.sourceId === 'cost:payment');
    expect(pending).toBeTruthy();
    const view = fundsHistoryView(rejected, 'admin').pending.find(item => item.sourceId === 'cost:payment');
    expect(view.canDeleteRejected).toBe(true);
    expect(view.receiptReview).toMatchObject({ status: 'rejected', rejectionReason: '账户有误' });
    expect(canDeleteRejected(rejected, 'admin', 'costPayment', { status: 'pending' })).toBe(false);
    const restricted = { ...rejected, users: [...rejected.users, { id: 'clerk', name: 'Clerk', role: '财务', status: '正常', permissionGroupId: 'clerk-group' }], permissionGroups: [{ id: 'clerk-group', name: '财务组', permissions: ['costPaymentStatistics', 'costPaymentEdit'] }] };
    expect(canDeleteRejected(restricted, 'clerk', 'costPayment', { status: 'rejected' })).toBe(false);
    expect(() => deleteRejectedPayment(restricted, 'clerk', deleteCost(restricted))).toThrow('权限');
  });

  it('deletes the rejected cost installment, recomputes the cost and keeps the ledger untouched', () => {
    const rejected = rejectedCost();
    const before = structuredClone(rejected);
    expect(() => deleteRejectedPayment(rejected, 'admin', deleteCost(rejected, { reviewVersion: 1 }))).toThrow('已变化');
    expect(() => deleteRejectedPayment(rejected, 'admin', deleteCost(rejected, { version: rejected.funds.version + 5 }))).toThrow('已变化');
    expect(rejected).toEqual(before);
    const result = deleteRejectedPayment(rejected, 'admin', deleteCost(rejected));
    expect(result.replay).toBe(false);
    expect(result.payload.costs[0]).toMatchObject({ paymentStatus: 'unpaid', paymentRecords: [] });
    expect(result.payload.funds.entries).toEqual([]);
    expect(result.payload.funds.version).toBe(rejected.funds.version + 1);
    expect(result.payload.funds.costPaymentReviews.payment).toMatchObject({ status: 'deleted', version: 3 });
    expect(result.payload.funds.costPaymentReviews.payment.history.at(-1).action).toBe('deleted');
    expect(result.payload.auditLogs[0]).toMatchObject({ action: 'delete', entity: '成本付款' });
    expect(fundsHistoryView(result.payload, 'admin').pending).toEqual([]);
    expect(deleteRejectedPayment(result.payload, 'admin', deleteCost(rejected)).replay).toBe(true);
    expect(() => deleteRejectedPayment(result.payload, 'admin', { ...deleteCost(rejected), operationId: 'second' })).toThrow('已变化');
  });

  it('refuses to delete a record that still carries an active posting, and allows it once that posting is reversed', () => {
    const rejected = rejectedCost();
    const posted = structuredClone(rejected);
    posted.funds.events = [{ id: 'posted-event', type: 'fundsReconciliation', version: 1, sourceType: 'costPayment', sourceId: 'cost:payment' }];
    expect(() => deleteRejectedPayment(posted, 'admin', deleteCost(posted))).toThrow('已入账付款不能删除');
    const reversed = structuredClone(posted);
    reversed.funds.events = [...posted.funds.events, { id: 'reversal-event', type: 'fundsReconciliationReversal', version: 1, reversesEventId: 'posted-event' }];
    const deleted = deleteRejectedPayment(reversed, 'admin', deleteCost(reversed));
    expect(deleted.payload.costs[0]).toMatchObject({ paymentStatus: 'unpaid', paymentRecords: [] });
  });

  it('deletes the rejected salary installment only and recomputes the record', () => {
    const data = { employeeId: 'admin', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 3500 };
    const state = {
      users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }], employees: ['Admin'],
      funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', name: 'cash', kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, grants: [] }], events: [], entries: [], audit: [], operations: {} },
    };
    const saved = payrollFundsCommand(state, 'admin', { type: 'save', data });
    const recordId = saved.result.id;
    const proofId = 'upload-22222222-2222-2222-2222-222222222222.png';
    const registered = payrollFundsCommand(saved.payload, 'admin', { type: 'payroll.payment.register', operationId: 'wage-payment', data: { id: recordId, fingerprint: payrollPaymentView(saved.payload, 'admin', recordId).fingerprint, amount: 3500, date: '2026-11-26', method: '现金', accountId: 'cash', note: '', attachments: [{ id: proofId, name: 'proof.png', url: `/uploads/${proofId}` }] } });
    const item = fundsHistoryView(registered.payload, 'admin').pending[0];
    const rejected = rejectSubmittedPayment(registered.payload, 'admin', { type: 'funds.payment.reject', operationId: 'reject-wages', version: registered.payload.funds.version, key: item.key, fingerprint: item.fingerprint, reviewVersion: item.receiptReview.version, reason: '账户有误' }).payload;
    const view = fundsHistoryView(rejected, 'admin').pending[0];
    expect(view.canDeleteRejected).toBe(true);
    const command = { type: 'funds.payment.delete', operationId: 'delete-wages', sourceType: 'payrollPayment', sourceId: view.sourceId, reviewVersion: view.receiptReview.version, version: rejected.funds.version };
    expect(() => deleteRejectedPayment(rejected, 'admin', { ...command, reviewVersion: 1 })).toThrow('已变化');
    const deleted = deleteRejectedPayment(rejected, 'admin', command);
    // 只抹掉那一笔，工资记录本身按剩余明细重算：没有明细就回到草稿。
    expect(deleted.payload.payroll.records).toHaveLength(1);
    expect(deleted.payload.payroll.records[0]).toMatchObject({ id: recordId, status: 'draft', paymentRecords: [] });
    expect(deleted.payload.funds.entries).toEqual([]);
    expect(fundsHistoryView(deleted.payload, 'admin').pending).toEqual([]);
    expect(deleteRejectedPayment(deleted.payload, 'admin', command).replay).toBe(true);
  });

  it('deletes the rejected daily expense payment only', () => {
    const payload = {
      users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
      dailyExpenses: [{ id: 'expense', docId: 'DAY-1', amount: 100, reimburser: '张三', paymentRecords: [{ id: 'pay', amount: 60, date: '2026-11-15', method: '现金', fundsSubmitted: true, status: 'rejected', version: 2 }, { id: 'other', amount: 10, date: '2026-11-16', method: '现金' }] }],
      funds: { schemaVersion: 1, version: 5, accounts: [], entries: [], events: [], audit: [], operations: {} },
    };
    const command = { type: 'funds.payment.delete', operationId: 'delete-expense', sourceType: 'dailyExpensePayment', sourceId: 'expense:expense:pay', reviewVersion: 2, version: 5 };
    expect(() => deleteRejectedPayment(payload, 'admin', { ...command, sourceId: 'expense:expense:other' })).toThrow('已变化');
    const deleted = deleteRejectedPayment(payload, 'admin', command);
    expect(deleted.payload.dailyExpenses[0].paymentRecords.map((record: any) => record.id)).toEqual(['other']);
    expect(deleted.payload.funds.version).toBe(6);
    expect(payload.dailyExpenses[0].paymentRecords).toHaveLength(2);
  });

  it('deletes a rejected borrowing record and refuses stale versions', () => {
    const payload = {
      users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }],
      funds: { schemaVersion: 1, version: 5, accounts: [], entries: [], events: [], audit: [], operations: {}, borrowers: [{ id: 'b1', name: '李伟', phone: '', cardNumber: '', status: '启用', version: 1 }], borrowingRecords: [{ id: 'r1', version: 1, type: '借出', borrowerId: 'b1', borrowerName: '李伟', amountMinor: 150000, accountId: 'a', occurredOn: '2026-11-23', note: '部分归还', status: 'rejected' }] },
    };
    const view = fundsHistoryView(payload, 'admin').pending.find(item => item.sourceId === 'borrowing:r1');
    expect(view.canDeleteRejected).toBe(true);
    const command = { type: 'funds.payment.delete', operationId: 'delete-borrowing', sourceType: 'borrowing', sourceId: 'borrowing:r1', reviewVersion: 1, version: 5 };
    expect(() => deleteRejectedPayment(payload, 'admin', { ...command, reviewVersion: 2 })).toThrow('已变化');
    const deleted = deleteRejectedPayment(payload, 'admin', command);
    expect(deleted.payload.funds.borrowingRecords).toEqual([]);
    expect(deleted.payload.funds.version).toBe(6);
    expect(payload.funds.borrowingRecords).toHaveLength(1);
  });
});
