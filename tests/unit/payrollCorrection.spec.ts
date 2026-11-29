import { expect, it } from 'vitest';
import { calculateSalary, salaryFields } from '../../server/payroll.mjs';
import { payrollFundsCommand } from '../../server/payroll-funds-command.mjs';
import { supplierPaymentCorrection } from '../../server/supplier-payment-correction.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';
import { financeApprovalView } from '../../server/finance-approvals.mjs';

const amounts = (base = 60) => ({ ...Object.fromEntries(salaryFields.map((field: string) => [field, 0])), base });
function fixture() {
  const state = {
    users: ['maker', 'reviewer', 'approver', 'cashier'].map(id => ({ id, name: id, role: '管理员', status: '正常' })),
    payroll: { records: [{ id: 'salary', employeeId: 'employee', employeeName: 'Fixture', month: '2026-11', status: 'approved', version: 3, ...calculateSalary(amounts()) }] },
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
  };
  return payrollFundsCommand(state, 'maker', { type: 'pay', id: 'salary', version: 3, paymentDate: '2026-11-15', method: '现金', operationId: 'salary-pay', funds: { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] } }).payload;
}
function command(type: string, data: unknown, funds?: unknown) {
  return { type, operationId: crypto.randomUUID(), data, ...(funds ? { funds } : {}) };
}

it('recalculates approved salary items and atomically replaces the paid salary and ledger', () => {
  let state = fixture();
  const before = structuredClone(state);
  const request = command('correction.request', { eventId: state.funds.events[0].id, eventVersion: 1, amountMinor: 7000, reason: 'Verified bonus', salaryAmounts: { ...amounts(), bonus: 10 } });
  let result = supplierPaymentCorrection(state, 'maker', request);
  expect(state).toEqual(before);
  state = result.payload;
  expect(state.payroll).toEqual(before.payroll);
  for (const [type, user] of [['correction.review', 'reviewer'], ['correction.approve', 'approver']]) {
    result = supplierPaymentCorrection(state, user, command(type, { id: result.result.id, version: result.result.version, pass: true }));
    state = result.payload;
    expect(fundsBalanceMinor(state, 'cash')).toBe(14000);
  }
  const execute = command('correction.execute', { id: result.result.id, version: result.result.version }, { version: state.funds.version, splits: [{ accountId: 'cash', amountMinor: 7000 }] });
  expect(() => supplierPaymentCorrection(state, 'maker', execute)).toThrow('岗位未分离');
  result = supplierPaymentCorrection(state, 'cashier', execute);
  expect(result.payload.payroll.records).toHaveLength(1);
  expect(result.payload.payroll.records[0]).toMatchObject({ base: 60, bonus: 10, gross: 70, deduction: 0, net: 70, status: 'paid', paymentDate: '2026-11-15', method: '现金', employeeId: 'employee', month: '2026-11', operatorId: 'cashier', version: 5 });
  expect(result.result.afterPayment.net).toBe(70);
  expect(fundsBalanceMinor(result.payload, 'cash')).toBe(13000);
  expect(result.payload.funds.entries).toHaveLength(3);
  expect(supplierPaymentCorrection(result.payload, 'cashier', execute).replay).toBe(true);
});

it('rejects arbitrary net, absent salary items and overdeductions without changing state', () => {
  const state = fixture();
  const before = structuredClone(state);
  for (const salaryAmounts of [undefined, { ...amounts(), extra: 10 }, amounts(), { ...amounts(), tax: 61 }]) {
    expect(() => supplierPaymentCorrection(state, 'maker', command('correction.request', { eventId: state.funds.events[0].id, eventVersion: 1, amountMinor: 7000, reason: 'Invalid', salaryAmounts }))).toThrow();
    expect(state).toEqual(before);
  }
});

it('does not disclose salary correction snapshots to finance-only viewers', () => {
  const payload = { inventory: { financeApprovals: [{ id: 'salary', type: 'payrollPayment.correct' }, { id: 'purchase', type: 'supplierPayment.correct' }] } };
  expect(financeApprovalView(payload, 'viewer', (_: unknown, _id: string, right: string) => right === 'financeApprovalView').requests).toEqual([{ id: 'purchase', type: 'supplierPayment.correct' }]);
});
