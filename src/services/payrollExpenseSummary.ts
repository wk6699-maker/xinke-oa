/**
 * 工资费用汇总：按月区间累计草稿以外全部工资的应发减缺勤，代扣与个税仍计入费用；
 * 已发放工资则只累计已核实的付款明细，部分发放如实显示。
 */
import type { PayrollRecord } from '../types/payroll';

export function payrollExpenseSummary(records: PayrollRecord[], start = '', end = '') {
  return records.reduce((sum, record) => {
    if (record.status === 'draft' ||
      (start && record.month < start.slice(0, 7)) ||
      (end && record.month > end.slice(0, 7))) return sum;
    // 口径是应发减缺勤：代扣项（个人社保、公积金、个税）已经在实发里扣过一次，
    // 不能再从费用里扣第二次，所以这里只用 gross - absence。
    return sum + Math.round(record.gross * 100) - Math.round(record.absence * 100);
  }, 0) / 100;
}

export function payrollPaidSummary(records: PayrollRecord[]) {
  return records.reduce(
    (sum, record) =>
      sum + record.paymentRecords.reduce(
        (paid, payment) => paid + (payment.status === 'verified' ? Math.round(payment.amount * 100) : 0),
        0,
      ),
    0,
  ) / 100;
}
