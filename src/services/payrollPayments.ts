/**
 * 工资付款口径：未付金额、已登记金额与「复制到其他月份」的草稿构造。
 * 展示与门控都走这里，避免列表、弹窗各算一套。
 */
import { registeredPayments } from '../../shared/payment-status.mjs';
import { salaryLabels, type PayrollPayment, type PayrollRecord, type SalaryAmounts } from '../types/payroll';

const salaryFields = Object.keys(salaryLabels) as (keyof SalaryAmounts)[];

// 被驳回的一笔没有付出去，不占未付金额——与服务端 payrollPaymentView 同口径。
// 「哪些明细算已登记」不在这里自己写：与日常费用三态共用 shared/payment-status 的一份实现。
export function payrollPaidMinor(record: PayrollRecord): number {
  return registeredPayments(record.paymentRecords)
    .reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0);
}

export function payrollUnpaidMinor(record: PayrollRecord): number {
  return Math.max(0, Math.round(record.net * 100) - payrollPaidMinor(record));
}

// 批次状态文案：明细是唯一的状态来源，记录级三态由它们重算。
export const payrollPaymentStatusLabels: Record<PayrollPayment['status'], string> = {
  pending: '待核实', verified: '已核实', rejected: '已驳回',
};

// 记录级三态文案：列表、详情与工资条打印共用这一份，不再各自硬编码。
export const payrollStatusLabels: Record<PayrollRecord['status'], string> = {
  draft: '草稿', unpaid: '未付清', paid: '已发放',
};

// 展示口径的批次顺序：日期新的在前，同一天按登记时间新的在前，最后用 id 兜底保证稳定。
// 被驳回的一笔没有付出去，但它仍是一次真实动作，笔数与最近日期都照实显示。
export function sortPayrollPayments(payments: PayrollPayment[]): PayrollPayment[] {
  return [...payments].sort((left, right) =>
    right.date.localeCompare(left.date) ||
    String(right.createdAt || '').localeCompare(String(left.createdAt || '')) ||
    right.id.localeCompare(left.id));
}

export function payrollPaymentBatches(record: PayrollRecord): PayrollPayment[] {
  return sortPayrollPayments(record.paymentRecords || []);
}

// 列表的发放日期列：最近一笔日期与笔数；没有明细就是占位符，不显示「共 0 笔」。
export function payrollPaymentDateLabel(record: PayrollRecord): string {
  const batches = payrollPaymentBatches(record);
  if (!batches.length) return '—';
  return `${batches[0].date} · 共 ${batches.length} 笔`;
}

export type PayrollDraft = SalaryAmounts & { employeeId: string; month: string; note: string };

// 登记工资时的款项状态二选一：只在这一刻选一次，编辑已有记录时不再出现。
// unpaid 只存工资数据，paid 在同一次提交里接着记一笔待核实明细。
export type PayrollPaymentMode = 'unpaid' | 'paid';

// 复制到其他月份只带走工资数据：付款明细与记录级状态都由登记付款重新产生。
export function payrollCopyDraft(record: PayrollRecord, month: string): PayrollDraft {
  return {
    ...Object.fromEntries(salaryFields.map(key => [key, record[key]])) as SalaryAmounts,
    employeeId: record.employeeId, month, note: record.note,
  };
}
