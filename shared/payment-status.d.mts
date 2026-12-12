export type PayrollStatus = 'draft' | 'unpaid' | 'paid';
export type DailyExpensePaymentStatus = 'unpaid' | 'partial' | 'paid';

export function payrollRecordStatus(record: { paymentRecords?: readonly { status?: string }[] } | null | undefined): PayrollStatus;

export function registeredPayments<T extends { status?: string }>(payments: readonly T[] | null | undefined): T[];

export function dailyExpensePayments<T extends { status?: string }>(expense: { paymentRecords?: readonly T[] } | null | undefined): T[];

export function dailyExpensePaymentTotals(expense: { amount?: number; paymentRecords?: readonly { amount?: number; status?: string }[] } | null | undefined): {
  amountMinor: number;
  paidMinor: number;
  remainingMinor: number;
  status: DailyExpensePaymentStatus;
};
