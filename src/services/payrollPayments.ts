/**
 * 工资付款口径：未付金额、已登记金额与「复制到其他月份」的草稿构造。
 * 展示与门控都走这里，避免列表、弹窗各算一套。
 */
import { salaryLabels, type PayrollRecord, type SalaryAmounts } from '../types/payroll';

const salaryFields = Object.keys(salaryLabels) as (keyof SalaryAmounts)[];

// 被驳回的一笔没有付出去，不占未付金额——与服务端 payrollPaymentView 同口径。
export function payrollPaidMinor(record: PayrollRecord): number {
  return (record.paymentRecords || [])
    .filter(payment => payment.status !== 'rejected')
    .reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0);
}

export function payrollUnpaidMinor(record: PayrollRecord): number {
  return Math.max(0, Math.round(record.net * 100) - payrollPaidMinor(record));
}

export type PayrollDraft = SalaryAmounts & { employeeId: string; month: string; note: string };

// 复制到其他月份只带走工资数据：付款明细与记录级状态都由登记付款重新产生。
export function payrollCopyDraft(record: PayrollRecord, month: string): PayrollDraft {
  return {
    ...Object.fromEntries(salaryFields.map(key => [key, record[key]])) as SalaryAmounts,
    employeeId: record.employeeId, month, note: record.note,
  };
}
