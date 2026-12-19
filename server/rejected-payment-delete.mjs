import { createHash } from 'node:crypto';
import { activeFundsEvent } from './funds-active-event.mjs';
import { voidFundsTrace } from './funds-void.mjs';
import { permits } from './inventory.mjs';
import { payrollRecordStatus } from './payroll.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;
const minor = value => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) : 0;
const signature = (userId, command) => createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');

// A rejected installment is still a business record, so deleting it needs the
// same permission its own editor already requires. Customer receipts keep their
// dedicated `funds.receipt.delete` command, so they are listed here only to keep
// the delete button's permission rule in one place.
const deletePermissions = {
  customerReceipt: 'paymentDelete',
  costPayment: 'costPaymentDelete',
  payrollPayment: 'payrollDelete',
  dailyExpensePayment: 'dailyExpensePay',
  borrowing: 'borrowingEdit',
};

// `funds.payment.delete` covers everything except customer receipts.
const commandPermissions = {
  costPayment: deletePermissions.costPayment,
  payrollPayment: deletePermissions.payrollPayment,
  dailyExpensePayment: deletePermissions.dailyExpensePayment,
  borrowing: deletePermissions.borrowing,
};

function account(payload, userId, sourceType) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  const permission = deletePermissions[sourceType];
  if (!user || !permission) fail('无删除付款记录权限', 403);
  if (user.role !== '管理员' && !permits(payload, userId, permission)) fail('无删除付款记录权限', 403);
  return user;
}

export function canDeleteRejected(payload, userId, sourceType, review) {
  const permission = deletePermissions[sourceType];
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  return Boolean(user && permission && review?.status === 'rejected' && (user.role === '管理员' || permits(payload, userId, permission)));
}

function recordChange(next, user, payment, summary) {
  next.auditLogs = [{ id: `rejected-delete-${payment.id}`, userId: user.id, username: user.username, action: 'delete', entity: '成本付款', entityId: payment.id, summary, createdAt: new Date().toISOString() }, ...(next.auditLogs || [])];
}

// A cost stays paid only while its surviving installments still cover it.
function costStatus(cost, paymentRecords) {
  const paid = paymentRecords.reduce((sum, record) => sum + minor(record.amount), 0);
  return paymentRecords.length && paid >= minor(cost.amount) ? 'paid' : 'unpaid';
}

function deleteCostPayment(payload, userId, command, reviewVersion) {
  account(payload, userId, 'costPayment');
  const paymentId = command.sourceId.slice('cost:'.length);
  const review = own(payload.funds?.costPaymentReviews, paymentId);
  if (!review || review.status !== 'rejected' || review.version !== reviewVersion || payload.funds.version !== command.version) fail('付款核实状态已变化，请刷新');
  if (activeFundsEvent(payload, 'costPayment', command.sourceId)) fail('已入账付款不能删除');
  const affected = (payload.costs || []).filter(cost => cost.paymentRecords?.some(record => record.id === paymentId));
  if (!affected.length) fail('付款记录不存在，请刷新后重试', 409);
  const user = payload.users.find(item => item.id === userId);
  const next = structuredClone(payload);
  const ids = new Set(affected.map(cost => cost.id));
  next.costs = next.costs.map(cost => {
    if (!ids.has(cost.id)) return cost;
    const paymentRecords = cost.paymentRecords.filter(record => record.id !== paymentId);
    return { ...cost, paymentRecords, paymentStatus: costStatus(cost, paymentRecords) };
  });
  next.funds = { ...next.funds, version: next.funds.version + 1, costPaymentReviews: { ...next.funds.costPaymentReviews, [paymentId]: { ...review, status: 'deleted', version: review.version + 1, history: [...(review.history || []), { action: 'deleted', actorId: userId, at: new Date().toISOString() }] } } };
  const original = affected[0].paymentRecords.find(record => record.id === paymentId);
  recordChange(next, user, original || { id: paymentId }, `删除已驳回的成本付款，金额 ${original?.totalAmount ?? original?.amount ?? ''}`);
  return next;
}

// Salary and daily-expense payments keep their review state on the payment
// record itself, so the rejected record is what disappears.
function deleteSubmittedPayment(payload, userId, command, reviewVersion) {
  account(payload, userId, command.sourceType);
  if (activeFundsEvent(payload, command.sourceType, command.sourceId)) fail('已入账付款不能删除');
  const next = structuredClone(payload);
  if (command.sourceType === 'borrowing') {
    const recordId = command.sourceId.slice('borrowing:'.length);
    const record = (payload.funds?.borrowingRecords || []).find(item => item.id === recordId);
    if (!record || record.status !== 'rejected' || (record.version || 1) !== reviewVersion || payload.funds.version !== command.version) fail('借款记录状态已变化，请刷新');
    const user = payload.users.find(item => item.id === userId);
    next.funds = { ...next.funds, borrowingRecords: next.funds.borrowingRecords.filter(item => item.id !== recordId), version: next.funds.version + 1 };
    next.auditLogs = [{ id: `rejected-delete-${recordId}`, userId: user.id, username: user.username, action: 'delete', entity: '借款记录', entityId: recordId, summary: `删除已驳回的借款记录：${record.borrowerName}，金额 ${record.amountMinor}`, createdAt: new Date().toISOString() }, ...(next.auditLogs || [])];
    return next;
  }
  if (command.sourceType === 'payrollPayment') {
    // 工资付款是记录下的一笔笔明细，删除只抹掉那一笔，记录本身按剩余明细重算。
    const body = command.sourceId.slice('payroll:'.length);
    const split = body.lastIndexOf(':');
    const recordId = split > 0 ? body.slice(0, split) : '';
    const paymentId = split > 0 ? body.slice(split + 1) : '';
    const record = (payload.payroll?.records || []).find(item => item.id === recordId);
    const payment = (record?.paymentRecords || []).find(item => item.id === paymentId);
    if (!payment || payment.status !== 'rejected' || (payment.version || 1) !== reviewVersion || payload.funds.version !== command.version) fail('付款核实状态已变化，请刷新');
    const user = payload.users.find(item => item.id === userId);
    next.payroll = { ...next.payroll, records: next.payroll.records.map(item => {
      if (item.id !== recordId) return item;
      const paymentRecords = item.paymentRecords.filter(item => item.id !== paymentId);
      return { ...item, paymentRecords, status: payrollRecordStatus({ ...item, paymentRecords }) };
    }) };
    next.funds = { ...next.funds, version: next.funds.version + 1 };
    recordChange(next, user, payment, `删除已驳回的工资付款：${record.employeeName} ${record.month}，金额 ${payment.amount}`);
    return next;
  }
  const body = command.sourceId.slice('expense:'.length);
  const split = body.lastIndexOf(':');
  const expenseId = split > 0 ? body.slice(0, split) : '';
  const paymentId = split > 0 ? body.slice(split + 1) : '';
  const expense = (payload.dailyExpenses || []).find(item => item.id === expenseId);
  const payment = expense?.paymentRecords?.find(item => item.id === paymentId);
  if (!payment || !payment.fundsSubmitted || payment.status !== 'rejected' || (payment.version || 1) !== reviewVersion || payload.funds.version !== command.version) fail('付款核实状态已变化，请刷新');
  const user = payload.users.find(item => item.id === userId);
  next.dailyExpenses = next.dailyExpenses.map(item => item.id === expenseId ? { ...item, paymentRecords: item.paymentRecords.filter(record => record.id !== paymentId) } : item);
  next.funds = { ...next.funds, version: next.funds.version + 1 };
  recordChange(next, user, payment, `删除已驳回的日常费用付款：${expense.docId}，金额 ${payment.amount}`);
  return next;
}

// Deleting a rejected payment never has to unwind a posting: every branch
// refuses when an active funds event exists for that source.
export function deleteRejectedPayment(payload, userId, command) {
  if (command?.type !== 'funds.payment.delete') fail('删除请求不正确');
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('删除请求不正确');
  if (!own(commandPermissions, command.sourceType) || typeof command.sourceId !== 'string' || !command.sourceId) fail('该付款类型不支持删除');
  if (!Number.isSafeInteger(command.reviewVersion) || !Number.isSafeInteger(command.version)) fail('删除请求不正确');
  const previous = own(payload.funds?.rejectedDeletions, command.operationId);
  if (previous) {
    if (previous !== signature(userId, command)) fail('同一操作编号不能用于不同请求');
    return { payload, replay: true, result: undefined };
  }
  const next = command.sourceType === 'costPayment'
    ? deleteCostPayment(payload, userId, command, command.reviewVersion)
    : deleteSubmittedPayment(payload, userId, command, command.reviewVersion);
  // 业务对象删掉后，它的资金痕迹（那笔入账与它的冲销）也必须一起从账上消失，
  // 否则账户流水里留着一条指向已删记录的收支，本期实际收入/支出也就跟着错。
  const voided = voidFundsTrace(next, { sourceType: command.sourceType, sourceId: command.sourceId, actorId: userId, reason: `删除已驳回付款：${command.sourceId}` });
  if (voided.length) next.funds.audit = [...(next.funds.audit || []), { id: `void-${command.operationId}`, action: 'voided', actorId: userId, at: new Date().toISOString(), sourceType: command.sourceType, sourceId: command.sourceId, reason: `删除已驳回付款：${command.sourceId}`, eventIds: voided }];
  next.funds.rejectedDeletions = { ...next.funds.rejectedDeletions, [command.operationId]: signature(userId, command) };
  return { payload: next, replay: false, result: undefined };
}
