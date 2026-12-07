import { describe, expect, it } from 'vitest';
import { payrollExpenseSummary } from '../../src/services/payrollExpenseSummary';
import type { PayrollRecord } from '../../src/types/payroll';

const record = (overrides: Partial<PayrollRecord> = {}): PayrollRecord => ({
  id: 'salary', version: 1, employeeId: 'employee', employeeName: '员工',
  month: '2026-11', note: '', base: 1000, performance: 0, allowance: 0,
  bonus: 0, other: 0, absence: 100, insurance: 50, housingFund: 50, tax: 20,
  gross: 1000, deduction: 220, net: 780, status: 'approved', operatorName: '财务', ...overrides,
});

describe('总览工资费用', () => {
  it('仅计入已审核和已发放，不把实发与代扣金额重复相加', () => {
    expect(payrollExpenseSummary([record(), record({ status: 'paid' }), record({ status: 'draft' }), record({ status: 'pending' })])).toBe(1800);
  });
  it('按工资所属月份筛选，不使用发放日期；月内日期包含该月工资', () => {
    const records = [record({ month: '2026-10' }), record({ status: 'paid', paymentDate: '2026-12-01' }), record({ month: '2026-12' })];
    expect(payrollExpenseSummary(records, '2026-11-15', '2026-11-17')).toBe(900);
    expect(payrollExpenseSummary(records, '', '2026-10-31')).toBe(900);
    expect(payrollExpenseSummary(records, '2027-01-01')).toBe(0);
  });
  it('空数据为零，金额按分累计', () => {
    expect(payrollExpenseSummary([])).toBe(0);
    expect(payrollExpenseSummary([record({ gross: 0.3, absence: 0.1 }), record({ gross: 0.2, absence: 0.1 })])).toBe(0.3);
  });
});
