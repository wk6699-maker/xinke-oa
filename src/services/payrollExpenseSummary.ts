/**
 * 工资费用汇总：按月区间累计草稿以外全部工资的应发减缺勤，代扣与个税仍计入费用；
 * 已发放工资则只累计已入账的付款明细，部分发放如实显示。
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
  return records.reduce((sum, record) => sum + paidMinor(record), 0) / 100;
}

// 分单位版本：列表汇总行按分累加，避免先除后乘的浮点误差。
export function payrollVerifiedPaidMinor(record: PayrollRecord): number {
  return paidMinor(record);
}

// 票 25：工资登记付款列表的「已发工资 / 未发工资」两列。
// 已发工资 = 已入账（verified）的付款明细之和，与顶部「已发放工资」汇总同一口径；
// 未发工资 = 实发工资 − 已发工资，不少于 0。旧模型无明细但记录级已发放的按实发金额计。
export function payrollPaidAndUnpaidMinor(record: PayrollRecord): { paidMinor: number; unpaidMinor: number } {
  const netMinor = Math.round(record.net * 100);
  const paidMinorValue = paidMinor(record);
  return { paidMinor: paidMinorValue, unpaidMinor: Math.max(0, netMinor - paidMinorValue) };
}

// 已入账明细之和。旧模型记录没有 paymentRecords（发放事实落在记录自己的
// paymentDate / method / accountId / paidBy 上），此时按记录级「已发放」的实发金额计：
// 钱当年确实发出去了，返回 0 就是漏算。服务端读路径已补归一化，这里是第二道防线——
// 缓存或旧接口送来的老形状数据也不会被静默漏掉。
// 口径与服务端归一化补出的 legacy 明细一致（那一笔的金额就是 record.net），
// 所以无论数据是否已被归一化，这里算出的数相同，不会重复计。
function paidMinor(record: PayrollRecord): number {
  const payments = record.paymentRecords || [];
  if (!payments.length) return record.status === 'paid' ? Math.round(record.net * 100) : 0;
  return payments.reduce(
    (paid, payment) => paid + (payment.status === 'verified' ? Math.round(payment.amount * 100) : 0),
    0,
  );
}
