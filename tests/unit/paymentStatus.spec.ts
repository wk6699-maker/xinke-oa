import { describe, expect, it } from 'vitest';
import { dailyExpensePaymentTotals, dailyExpensePayments, payrollRecordStatus } from '../../shared/payment-status.mjs';
import { payrollRecordStatus as payrollRecordStatusFromPayroll } from '../../server/payroll.mjs';

const payment = (amount: number, status = 'pending') => ({ id: `p-${amount}-${status}`, amount, status });

describe('payment status derived from payment details', () => {
  it('returns 未付款 when an expense has no payment detail at all', () => {
    expect(dailyExpensePaymentTotals({ amount: 100 })).toEqual({ amountMinor: 10000, paidMinor: 0, remainingMinor: 10000, status: 'unpaid' });
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [] }).status).toBe('unpaid');
    expect(dailyExpensePaymentTotals({ amount: 100 }).status).toBe('unpaid');
  });

  it('returns 未付清 while the details add up to less than the expense', () => {
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [payment(60, 'verified')] })).toEqual({ amountMinor: 10000, paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [payment(60, 'verified'), payment(30)] }).status).toBe('partial');
  });

  it('returns 未付清 while a detail is still pending, even when the money already adds up', () => {
    // 钱登记了不等于钱出去了：金额到位但还有待核实的那一笔，仍是未付清。
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [payment(60, 'verified'), payment(40, 'pending')] })).toEqual({ amountMinor: 10000, paidMinor: 10000, remainingMinor: 0, status: 'partial' });
  });

  it('returns 已付款 once every detail adds up and is verified', () => {
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [payment(60, 'verified'), payment(40, 'verified')] })).toEqual({ amountMinor: 10000, paidMinor: 10000, remainingMinor: 0, status: 'paid' });
  });

  it('does not count a rejected payment as money already registered', () => {
    const rejected = { ...payment(100), status: 'rejected' };
    expect(dailyExpensePayments({ amount: 100, paymentRecords: [rejected] })).toEqual([]);
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [rejected] })).toMatchObject({ paidMinor: 0, status: 'unpaid' });
    // 被驳回的那一笔夹在有效明细中间也不影响合计。
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [payment(60, 'verified'), { ...payment(40), status: 'rejected' }] })).toMatchObject({ paidMinor: 6000, status: 'partial' });
  });

  it('rounds cents instead of accumulating float drift', () => {
    expect(dailyExpensePaymentTotals({ amount: 0.3, paymentRecords: [payment(0.1, 'verified'), payment(0.2, 'verified')] })).toMatchObject({ amountMinor: 30, paidMinor: 30, remainingMinor: 0, status: 'paid' });
  });

  it('judges without throwing so the server view stays the one place that rejects bad history', () => {
    // 历史明细合计超过费用金额：这里只算，不抛；拦截交给服务端视图。
    expect(dailyExpensePaymentTotals({ amount: 100, paymentRecords: [payment(120, 'verified')] })).toMatchObject({ paidMinor: 12000, remainingMinor: -2000, status: 'paid' });
    // 费用金额为 0、明细却有金额：只要明细全都核实，仍判已付款，不因金额异常改口。
    expect(dailyExpensePaymentTotals({ paymentRecords: [payment(50, 'verified')] })).toMatchObject({ amountMinor: 0, status: 'paid' });
    expect(dailyExpensePaymentTotals(null)).toEqual({ amountMinor: 0, paidMinor: 0, remainingMinor: 0, status: 'unpaid' });
  });

  it('shares one implementation with the payroll record status', () => {
    // 工资记录级三态与日常费用三态同住一份实现：server/payroll.mjs 只是转出同一个函数。
    expect(payrollRecordStatusFromPayroll).toBe(payrollRecordStatus);
    expect(payrollRecordStatus({ paymentRecords: [] })).toBe('draft');
    expect(payrollRecordStatus({ paymentRecords: [payment(50, 'pending')] })).toBe('unpaid');
    expect(payrollRecordStatus({ paymentRecords: [payment(50, 'verified')] })).toBe('paid');
    // 票 04：明细全部入账但没付清实发金额时仍是未付清（部分发放）。
    expect(payrollRecordStatus({ net: 100, paymentRecords: [payment(40, 'verified')] })).toBe('unpaid');
    expect(payrollRecordStatus({ net: 100, paymentRecords: [payment(40, 'verified'), payment(60, 'verified')] })).toBe('paid');
  });
});
