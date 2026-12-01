/**
 * 工资费用汇总：按月区间累计已审批/已发放工资的应发减缺勤，代扣与个税仍计入费用。
 */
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
