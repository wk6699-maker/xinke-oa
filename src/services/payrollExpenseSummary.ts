import type { PayrollRecord } from '../types/payroll';

export function payrollExpenseSummary(records: PayrollRecord[], start = '', end = '') {
  return records.reduce((sum, record) => {
    if (!['approved', 'paid'].includes(record.status) ||
      (start && record.month < start.slice(0, 7)) ||
      (end && record.month > end.slice(0, 7))) return sum;
    // Withheld personal contributions and tax remain part of the company's wage expense.
    return sum + Math.round(record.gross * 100) - Math.round(record.absence * 100);
  }, 0) / 100;
}
