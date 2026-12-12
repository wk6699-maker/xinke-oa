// 付款状态一律由付款明细派生，记录自身不存状态字段：工资记录级状态与日常费用三态
// 共用这一份实现，服务端与前端不各算一遍（票 01）。
// 被驳回的明细不计入已付——它是一笔待更正的付款，钱还没有出去。

export function payrollRecordStatus(record) {
  const payments = Array.isArray(record?.paymentRecords) ? record.paymentRecords : [];
  if (!payments.length) return 'draft';
  return payments.every(payment => payment.status === 'verified') ? 'paid' : 'unpaid';
}

// 有效明细：被驳回的那一笔不算已付，其余（待核实与已核实）都算钱已登记。
// 工资侧与日常费用侧都用这一条过滤，前端不再各写一份 `.filter(status !== 'rejected')`。
export function registeredPayments(payments) {
  const list = Array.isArray(payments) ? payments : [];
  return list.filter(payment => payment && payment.status !== 'rejected');
}

export function dailyExpensePayments(expense) {
  return registeredPayments(expense?.paymentRecords);
}

const minor = value => Number.isFinite(value) ? Math.round(value * 100) : 0;

// 三态：没有有效明细为未付款、明细合计小于费用金额为未付清、等于为已付款。
// 这里只判定不抛错：金额异常（例如历史明细超过费用金额）由服务端视图负责拦截。
export function dailyExpensePaymentTotals(expense) {
  const amountMinor = minor(expense?.amount);
  const paidMinor = dailyExpensePayments(expense).reduce((sum, payment) => sum + minor(payment.amount), 0);
  const remainingMinor = amountMinor - paidMinor;
  const status = paidMinor <= 0 ? 'unpaid' : remainingMinor > 0 ? 'partial' : 'paid';
  return { amountMinor, paidMinor, remainingMinor, status };
}
