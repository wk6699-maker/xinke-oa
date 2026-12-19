// 付款状态一律由付款明细派生，记录自身不存状态字段：工资记录级状态与日常费用三态
// 共用这一份实现，服务端与前端不各算一遍（票 01）。
// 被驳回的明细不计入已付——它是一笔待更正的付款，钱还没有出去。

// 票 04：明细全部入账之后，还要实发金额被付清才算「已发放」——部分发放仍是未付清，
// 否则一笔 400 元付款会把 1000 元的工资显示成已发放。记录没带实发金额（老调用方只传
// paymentRecords）时退回只看明细状态，保持既有判定。
export function payrollRecordStatus(record) {
  const payments = Array.isArray(record?.paymentRecords) ? record.paymentRecords : [];
  if (!payments.length) return 'draft';
  if (!payments.every(payment => payment.status === 'verified')) return 'unpaid';
  const netMinor = Number.isFinite(record?.net) ? Math.round(record.net * 100) : null;
  if (netMinor === null) return 'paid';
  const paidMinor = payments.reduce((sum, payment) => sum + Math.round(Number(payment.amount) * 100), 0);
  return paidMinor >= netMinor ? 'paid' : 'unpaid';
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

// 三态，口径是「金额够了」与「全部核实了」两件事同时成立：
// 没有有效明细是未付款；明细合计不足费用金额，或还有待核实的明细，都是未付清；
// 金额够了且全部有效明细都已核实，才算已付款。钱登记了不等于钱出去了。
// 这里只判定不抛错：金额异常（例如历史明细超过费用金额）由服务端视图负责拦截——
// 那种情况下只要明细全都核实，仍判已付款。
export function dailyExpensePaymentTotals(expense) {
  const amountMinor = minor(expense?.amount);
  const payments = dailyExpensePayments(expense);
  const paidMinor = payments.reduce((sum, payment) => sum + minor(payment.amount), 0);
  const remainingMinor = amountMinor - paidMinor;
  // 空明细不能因为「没有待核实项」而跳到未付清：一笔都没付就是未付款。
  const status = !payments.length
    ? 'unpaid'
    : remainingMinor > 0 || !payments.every(payment => payment.status === 'verified')
      ? 'partial'
      : 'paid';
  return { amountMinor, paidMinor, remainingMinor, status };
}
