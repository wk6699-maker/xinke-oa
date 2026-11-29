import { expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { salaryFields } from '../../server/payroll.mjs';
import { fundsHistoryView, reconcileFundsHistory, protectReconciledFundsHistory, rejectSubmittedPayment } from '../../server/funds-history.mjs';

function fixture(): any {
  return { users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }], employees: ['Admin'],
    funds: { schemaVersion: 1, version: 1, accounts: ['cash', 'other'].map(id => ({ id, name: id, kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, grants: [] })), events: [], entries: [], audit: [], operations: {} } };
}
const data = () => ({ employeeId: 'admin', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 3500, accountId: 'cash', method: '现金', paymentDate: '2026-11-26' });
const proof = [{ id: 'salary.txt', name: 'salary.txt', url: '/uploads/salary.txt' }];

it('saving wages with an account submits pending verification without posting or salary approval', () => {
  const state = fixture();
  const before = structuredClone(state);
  for (const type of ['submit', 'approve', 'reject']) expect(() => payrollFundsCommand(state, 'admin', { type })).toThrow();
  expect(() => payrollFundsCommand(state, 'admin', { type: 'save', data: { ...data(), accountId: '' } })).toThrow();
  expect(state).toEqual(before);
  const saved = payrollFundsCommand(state, 'admin', { type: 'save', data: data() });
  expect(saved.result).toMatchObject({ status: 'pending', fundsSubmitted: true, accountId: 'cash' });
  expect(saved.payload.funds.entries).toEqual([]);
  const item = fundsHistoryView(saved.payload, 'admin').pending[0];
  expect(item).toMatchObject({ sourceType: 'payrollPayment', accountIds: ['cash'], amountMinor: 350000, status: 'pending', counterpartyName: 'Admin' });
  const request = { type: 'funds.reconcile', operationId: 'salary-review', version: 1, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: 'Checked salary', splits: [{ accountId: 'cash', amountMinor: 350000 }] };
  expect(() => reconcileFundsHistory(saved.payload, 'admin', request)).toThrow('凭证');
  expect(() => reconcileFundsHistory(saved.payload, 'admin', { ...request, verificationAttachments: proof, splits: [{ accountId: 'other', amountMinor: 350000 }] })).toThrow('账户');
  const command = { ...request, verificationAttachments: proof };
  const verified = reconcileFundsHistory(saved.payload, 'admin', command);
  expect(verified.payload.payroll.records[0].status).toBe('paid');
  expect(verified.payload.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', kind: 'expense', amountMinor: -350000 })]);
  expect(fundsHistoryView(verified.payload, 'admin').verified).toHaveLength(1);
  expect(reconcileFundsHistory(verified.payload, 'admin', command).replay).toBe(true);
  expect(() => protectReconciledFundsHistory(verified.payload, verified.payload)).not.toThrow();
  expect(() => payrollFundsCommand(verified.payload, 'admin', { type: 'save', id: saved.result.id, version: saved.result.version, data: data() })).toThrow();
});

it('rejects wages without posting, preserves reasons and allows corrected resubmission', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: data() });
  const item = fundsHistoryView(saved.payload, 'admin').pending[0];
  const command = { type: 'funds.payment.reject', operationId: 'reject-wages', version: saved.payload.funds.version, key: item.key, fingerprint: item.fingerprint, reviewVersion: item.receiptReview.version, reason: '账户有误' };
  expect(() => rejectSubmittedPayment(saved.payload, 'admin', { ...command, reason: '' })).toThrow('原因');
  expect(() => rejectSubmittedPayment(saved.payload, 'admin', { ...command, fingerprint: 'old' })).toThrow('已变化');
  expect(() => rejectSubmittedPayment(saved.payload, 'missing', command)).toThrow('权限');
  const rejected = rejectSubmittedPayment(saved.payload, 'admin', command);
  expect(rejected.payload.funds.entries).toEqual([]);
  expect(rejected.payload.funds.events).toEqual([]);
  expect(rejectSubmittedPayment(rejected.payload, 'admin', command).replay).toBe(true);
  expect(fundsHistoryView(rejected.payload, 'admin').pending[0].receiptReview).toMatchObject({ status: 'rejected', rejectionReason: '账户有误' });
  const rejectedItem = fundsHistoryView(rejected.payload, 'admin').pending[0];
  expect(() => reconcileFundsHistory(rejected.payload, 'admin', { ...command, type: 'funds.reconcile', fingerprint: rejectedItem.fingerprint })).toThrow('已驳回');
  const record = rejected.payload.payroll.records[0];
  const resubmitted = payrollFundsCommand(rejected.payload, 'admin', { type: 'save', id: record.id, version: record.version, data: { ...data(), accountId: 'other' } });
  expect(resubmitted.result).toMatchObject({ status: 'pending', accountId: 'other' });
  expect(resubmitted.result.rejectionReason).toBeUndefined();
  expect(resubmitted.result.reviewHistory).toHaveLength(2);
  expect(fundsHistoryView(resubmitted.payload, 'admin').pending[0].receiptReview.status).toBe('pending');
  expect(() => rejectSubmittedPayment(resubmitted.payload, 'admin', { ...command, operationId: 'old-request' })).toThrow('已变化');
});

it('legacy pending and approved salaries can select accounts and submit without the old approval process', () => {
  for (const status of ['pending', 'approved']) {
    const state = fixture();
    state.payroll = { records: [{ ...data(), id: 'salary', employeeName: 'Admin', status, version: 1, net: 3500 }] };
    const saved = payrollFundsCommand(state, 'admin', { type: 'save', id: 'salary', version: 1, data: data() });
    expect(saved.result).toMatchObject({ status: 'pending', fundsSubmitted: true, version: 2 });
    expect(fundsHistoryView(saved.payload, 'admin').pending).toHaveLength(1);
  }
});
