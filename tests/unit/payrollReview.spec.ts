import { expect, it } from 'vitest';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { payrollPaymentView } from '../../server/payroll-payments.mjs';
import { salaryFields } from '../../server/payroll.mjs';
import { fundsHistoryView, protectReconciledFundsHistory, rejectSubmittedPayment, reconcileFundsHistory } from '../../server/funds-history.mjs';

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

it('registering an installment posts it immediately and leaves nothing in the reconciliation list', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: salary() });
  const registered = payrollFundsCommand(saved.payload, 'admin', register(saved.payload, saved.result.id));
  expect(registered.result).toMatchObject({ status: 'verified', amount: 3500, accountId: 'cash' });
  expect(registered.payload.payroll.records[0].status).toBe('paid');
  expect(registered.payload.payroll.records[0].paymentRecords[0]).toMatchObject({ status: 'verified' });
  // 票 04：登记保存即入账，资金分录当场出现，余额当场减少。
  expect(registered.payload.funds.entries).toEqual([expect.objectContaining({ accountId: 'cash', kind: 'expense', amountMinor: -350000 })]);
  expect(registered.payload.funds.events).toEqual([expect.objectContaining({ sourceType: 'payrollPayment', direction: 'out', amountMinor: 350000, evidenceFingerprint: expect.any(String) })]);
  expect(fundsHistoryView(registered.payload, 'admin').pending).toEqual([]);
  expect(fundsHistoryView(registered.payload, 'admin').verified).toEqual([]);
  expect(() => protectReconciledFundsHistory(registered.payload, structuredClone(registered.payload))).not.toThrow();
});

it('refuses reconciliation and rejection of a posted salary payment and keeps the guard satisfied', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: salary() });
  const registered = payrollFundsCommand(saved.payload, 'admin', register(saved.payload, saved.result.id));
  const sourceId = `payroll:${saved.result.id}:${registered.result.id}`;
  const item = fundsHistoryView(registered.payload, 'admin').pending.find(row => row.sourceId === sourceId);
  // 已入账的工资付款不再进入核实清单，所以核实/驳回都无从发起。
  expect(item).toBeUndefined();
  const command = { type: 'funds.reconcile', operationId: 'salary-review', version: registered.payload.funds.version, sourceVersion: 1, key: JSON.stringify(['payrollPayment', sourceId]), fingerprint: 'x', reason: 'Checked salary', verificationAttachments: proof, splits: [{ accountId: 'cash', amountMinor: 350000 }] };
  expect(() => reconcileFundsHistory(registered.payload, 'admin', command)).toThrow('已登记即入账');
  expect(() => rejectSubmittedPayment(registered.payload, 'admin', { ...command, type: 'funds.payment.reject', reviewVersion: 1 })).toThrow('不再支持核实、驳回或撤销核实');
  expect(() => protectReconciledFundsHistory(registered.payload, registered.payload)).not.toThrow();
});

it('refuses to edit a salary that already has a posted installment', () => {
  const saved = payrollFundsCommand(fixture(), 'admin', { type: 'save', data: salary() });
  const registered = payrollFundsCommand(saved.payload, 'admin', register(saved.payload, saved.result.id));
  const recordId = registered.payload.payroll.records[0].id;
  expect(() => payrollFundsCommand(registered.payload, 'admin', { type: 'save', id: recordId, version: registered.payload.payroll.records[0].version, data: salary() })).toThrow('已登记付款');
});

it('legacy pending and approved salaries register installments without the old approval process', () => {
  for (const status of ['pending', 'approved']) {
    const state = fixture();
    state.payroll = { records: [{ id: 'salary', employeeId: 'admin', employeeName: 'Admin', month: '2026-11', status, version: 1, net: 3500 }] };
    const registered = payrollFundsCommand(state, 'admin', register(state, 'salary'));
    expect(registered.payload.payroll.records[0]).toMatchObject({ status: 'paid', version: 2 });
    expect(registered.payload.payroll.records[0].paymentRecords).toHaveLength(1);
    expect(registered.payload.funds.entries).toHaveLength(1);
    expect(fundsHistoryView(registered.payload, 'admin').pending).toHaveLength(0);
  }
});
