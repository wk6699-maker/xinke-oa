import { expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { salaryFields } from '../../server/payroll.mjs';
import { fundsHistoryView, reconcileFundsHistory, protectReconciledFundsHistory, rejectSubmittedPayment } from '../../server/funds-history.mjs';

function fixture(): any {
  return { users: [{ id: 'admin', name: 'Admin', role: '管理员', status: '正常' }], employees: ['Admin'],
    funds: { schemaVersion: 1, version: 1, accounts: ['cash', 'other'].map(id => ({ id, name: id, kind: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, grants: [] })), events: [], entries: [], audit: [], operations: {} } };
}
const salary = () => ({ employeeId: 'admin', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 3500 });
const proofId = 'upload-11111111-1111-1111-1111-111111111111.txt';
const proof = [{ id: proofId, name: 'salary.txt', url: `/uploads/${proofId}` }];
const register = (payload: any, recordId: string, extra: Record<string, unknown> = {}) => ({
  type: 'payroll.payment.register', operationId: `op-${Math.random().toString(36).slice(2)}`,
  data: { id: recordId, fingerprint: payrollPaymentView(payload, 'admin', recordId).fingerprint, amount: 3500, date: '2026-11-26', method: '现金', accountId: 'cash', note: '', attachments: proof, ...extra },
});

it('saving wages never produces a payment installment or a verification item', () => {
  const state = fixture();
  const before = structuredClone(state);
  const saved = payrollFundsCommand(state, 'admin', { type: 'save', data: salary() });
  expect(saved.result).toMatchObject({ status: 'draft', paymentRecords: [] });
  expect(saved.payload.funds).toEqual(before.funds);
  expect(fundsHistoryView(saved.payload, 'admin').pending).toEqual([]);
  // 记录上的资金字段与旧审批入口都不存在了。
  for (const type of ['submit', 'approve', 'reject', 'pay']) expect(() => payrollFundsCommand(state, 'admin', { type })).toThrow('FORBIDDEN');
  expect(state).toEqual(before);
});

it('registering an installment produces exactly one pending verification item for that installment', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: salary() });
  const registered = payrollFundsCommand(saved.payload, 'admin', register(saved.payload, saved.result.id));
  const pending = fundsHistoryView(registered.payload, 'admin').pending;
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({
    sourceType: 'payrollPayment', sourceId: `payroll:${saved.result.id}:${registered.result.id}`,
    amountMinor: 350000, status: 'pending', counterpartyName: 'Admin',
  });
  expect(registered.payload.payroll.records[0].status).toBe('unpaid');
  expect(registered.payload.funds.entries).toEqual([]);
});

it('verifying one installment posts it, marks only that installment verified and keeps the guard satisfied', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: salary() });
  const registered = payrollFundsCommand(saved.payload, 'admin', register(saved.payload, saved.result.id));
  const item = fundsHistoryView(registered.payload, 'admin').pending[0];
  const request = {
    type: 'funds.reconcile', operationId: 'salary-review', version: 1, sourceVersion: 1,
    key: item.key, fingerprint: item.fingerprint, reason: 'Checked salary',
    splits: [{ accountId: 'cash', amountMinor: 350000 }],
  };
  expect(() => reconcileFundsHistory(registered.payload, 'admin', request)).toThrow('凭证');
  expect(() => reconcileFundsHistory(registered.payload, 'admin', { ...request, verificationAttachments: proof, splits: [{ accountId: 'other', amountMinor: 350000 }] })).toThrow('账户');
  const command = { ...request, verificationAttachments: proof };
  const verified = reconcileFundsHistory(registered.payload, 'admin', command);
  expect(verified.payload.payroll.records[0].status).toBe('paid');
  expect(verified.payload.payroll.records[0].paymentRecords[0]).toMatchObject({ status: 'verified', verifiedBy: 'admin' });
  expect(verified.payload.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', kind: 'expense', amountMinor: -350000 })]);
  expect(fundsHistoryView(verified.payload, 'admin').verified).toHaveLength(1);
  expect(reconcileFundsHistory(verified.payload, 'admin', command).replay).toBe(true);
  expect(() => protectReconciledFundsHistory(verified.payload, verified.payload)).not.toThrow();
  const recordId = verified.payload.payroll.records[0].id;
  expect(() => payrollFundsCommand(verified.payload, 'admin', { type: 'save', id: recordId, version: verified.payload.payroll.records[0].version, data: salary() })).toThrow('已登记付款');
});

it('rejecting an installment records the reason on that installment and allows a corrected registration', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: salary() });
  const registered = payrollFundsCommand(saved.payload, 'admin', register(saved.payload, saved.result.id));
  const item = fundsHistoryView(registered.payload, 'admin').pending[0];
  const command = { type: 'funds.payment.reject', operationId: 'reject-wages', version: registered.payload.funds.version, key: item.key, fingerprint: item.fingerprint, reviewVersion: item.receiptReview.version, reason: '账户有误' };
  expect(() => rejectSubmittedPayment(registered.payload, 'admin', { ...command, reason: '' })).toThrow('原因');
  expect(() => rejectSubmittedPayment(registered.payload, 'admin', { ...command, fingerprint: 'old' })).toThrow('已变化');
  expect(() => rejectSubmittedPayment(registered.payload, 'missing', command)).toThrow('权限');
  const rejected = rejectSubmittedPayment(registered.payload, 'admin', command);
  expect(rejected.payload.funds.entries).toEqual([]);
  expect(rejected.payload.funds.events).toEqual([]);
  expect(rejected.payload.payroll.records[0].paymentRecords[0]).toMatchObject({ status: 'rejected', rejectionReason: '账户有误' });
  expect(rejected.payload.payroll.records[0].status).toBe('unpaid');
  expect(rejectSubmittedPayment(rejected.payload, 'admin', command).replay).toBe(true);
  const rejectedItem = fundsHistoryView(rejected.payload, 'admin').pending[0];
  expect(rejectedItem.receiptReview).toMatchObject({ status: 'rejected', rejectionReason: '账户有误' });
  expect(() => reconcileFundsHistory(rejected.payload, 'admin', { ...command, type: 'funds.reconcile', fingerprint: rejectedItem.fingerprint, verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: 350000 }] })).toThrow('已驳回');
  // 更正后重新登记一笔：记录回到「有未核实明细」，旧驳回原因不跟着走。
  const corrected = payrollFundsCommand(rejected.payload, 'admin', register(rejected.payload, rejected.payload.payroll.records[0].id, { accountId: 'other' }));
  expect(corrected.payload.payroll.records[0].status).toBe('unpaid');
  expect(corrected.result).toMatchObject({ accountId: 'other', status: 'pending' });
  expect(corrected.result.rejectionReason).toBeUndefined();
  expect(fundsHistoryView(corrected.payload, 'admin').pending.map((row: { receiptReview: { status: string } }) => row.receiptReview.status).sort()).toEqual(['pending', 'rejected']);
});

it('legacy pending and approved salaries register installments without the old approval process', () => {
  for (const status of ['pending', 'approved']) {
    const state = fixture();
    state.payroll = { records: [{ id: 'salary', employeeId: 'admin', employeeName: 'Admin', month: '2026-11', status, version: 1, net: 3500 }] };
    const registered = payrollFundsCommand(state, 'admin', register(state, 'salary'));
    expect(registered.payload.payroll.records[0]).toMatchObject({ status: 'unpaid', version: 2 });
    expect(registered.payload.payroll.records[0].paymentRecords).toHaveLength(1);
    expect(fundsHistoryView(registered.payload, 'admin').pending).toHaveLength(1);
  }
});
