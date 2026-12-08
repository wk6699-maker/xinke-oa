import { createHash, randomUUID } from 'node:crypto';
import { dailyExpenseRevision } from '../shared/daily-expense-model.mjs';

function decimalToMinor(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('金额格式不正确');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('金额超出范围');
  return Number(result);
}

const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const permissions = ['dailyExpenses', 'dailyExpensePay'];

export function saveDailyExpenseForReview(payload, userId, command, { permits, paymentAttachments, requireFundsAccount }) {
  const data = command.data || {};
  for (const key of ['dailyExpenses', data.id ? 'dailyExpenseEdit' : 'dailyExpenseCreate', 'dailyExpensePay']) {
    if (!permits(payload, userId, key)) throw new Error('FORBIDDEN');
  }
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) throw new Error('操作ID不正确');
  const fingerprint = signature({ userId, type: command.type, data });
  const previous = payload.inventory?.operations?.[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  const existing = data.id ? (payload.dailyExpenses || []).find(item => item.id === data.id) : null;
  if (data.id && !existing) throw new Error('日常费用不存在，请刷新');
  const rejectedPayment = existing?.paymentRecords?.length === 1 && existing.paymentRecords[0].status === 'rejected' ? existing.paymentRecords[0] : null;
  if (existing?.paymentRecords?.length && !rejectedPayment) throw new Error('已登记付款的日常费用不可直接修改');
  if (rejectedPayment && payload.funds?.events?.some(event => event.sourceType === 'dailyExpensePayment' && event.sourceId === `expense:${existing.id}:${rejectedPayment.id}`)) throw new Error('已入账日常费用不可直接修改');
  if (existing && dailyExpenseRevision(existing) !== data.revision) throw new Error('费用已变化，请刷新后重新编辑');
  const amountMinor = decimalToMinor(data.amount);
  if (amountMinor <= 0) throw new Error('费用金额须大于零');
  if (typeof data.recordDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.recordDate) || !Number.isFinite(Date.parse(data.recordDate)) || new Date(data.recordDate).toISOString().slice(0, 10) !== data.recordDate) throw new Error('费用日期不正确');
  /** @type {[string, string, number][]} */
  const textFields = [['expenseType', '费用类型', 100], ['reimburser', '报销人', 100], ['note', '备注', 2000]];
  for (const [key, label, limit] of textFields) {
    if (typeof data[key] !== 'string' || data[key].length > limit || key !== 'note' && !data[key].trim()) throw new Error(`${label}不正确`);
  }
  const account = requireFundsAccount(payload, userId, data.accountId, 'post');
  const method = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind];
  if (data.method !== method) throw new Error('付款账户与付款方式不一致');
  if (data.recordDate < account.openingDate) throw new Error('费用日期不能早于账户期初日期');
  const attachments = paymentAttachments(data.attachments, '费用凭证');
  const operator = payload.users.find(item => item.id === userId);
  const at = new Date().toISOString();
  const metadata = { operatorId: userId, operatorName: operator.name || operator.username || userId, createdAt: at };
  const next = structuredClone(payload);
  next.dailyExpenses ||= [];
  const prefix = at.slice(0, 10).replaceAll('-', '');
  let sequence = 5000;
  while (next.dailyExpenses.some(item => item.docId === `${prefix}${sequence}`)) sequence++;
  const result = { ...(existing || {}), id: existing?.id || `de-${randomUUID()}`, docId: existing?.docId || `${prefix}${sequence}`,
    recordDate: data.recordDate, expenseType: data.expenseType.trim(), reimburser: data.reimburser.trim(), amount: amountMinor / 100,
    note: data.note.trim(), attachments, accountId: account.id, method, ...metadata,
    paymentRecords: [{ id: rejectedPayment?.id || command.operationId, amount: amountMinor / 100, date: data.recordDate, method, accountId: account.id,
      fundsSubmitted: true, status: 'pending', version: (rejectedPayment?.version || 0) + 1,
      ...(rejectedPayment ? { reviewHistory: [...(rejectedPayment.reviewHistory || []), { action: 'submitted', actorId: userId, at }] } : {}),
      note: data.note.trim(), attachments, ...metadata }] };
  if (existing) next.dailyExpenses[next.dailyExpenses.findIndex(item => item.id === existing.id)] = result;
  else next.dailyExpenses.push(result);
  next.inventory ||= {};
  next.inventory.operations ||= {};
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result, replay: false };
}

export function dailyExpensePaymentView(payload, userId, id, permits) {
  if (permits && !permissions.every(key => permits(payload, userId, key))) throw new Error('FORBIDDEN');
  const expense = (payload.dailyExpenses || []).find(item => item.id === id);
  if (!expense) throw new Error('日常费用不存在，请刷新');
  const amountMinor = decimalToMinor(String(expense.amount));
  const paidMinor = (expense.paymentRecords || []).reduce((sum, payment) => sum + decimalToMinor(String(payment.amount)), 0);
  if (!Number.isSafeInteger(paidMinor) || paidMinor < 0 || paidMinor > amountMinor) throw new Error('历史付款金额异常，请先核实');
  return { id, docId: expense.docId, amountMinor, paidMinor, remainingMinor: amountMinor - paidMinor, fingerprint: signature(expense), enabled: Boolean(payload.inventory?.financeWorkflow?.enabled) };
}

export function payDailyExpense(payload, userId, command, { permits, paymentAttachments }) {
  const context = dailyExpensePaymentView(payload, userId, command.data?.id, permits);
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) throw new Error('操作ID不正确');
  const fingerprint = signature({ userId, type: command.type, data: command.data });
  const previous = payload.inventory?.operations?.[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  const data = command.data;
  if (data.fingerprint !== context.fingerprint) throw new Error('费用或付款明细已变化，请刷新后重新登记');
  const amountMinor = decimalToMinor(data.amount);
  if (amountMinor <= 0 || amountMinor > context.remainingMinor) throw new Error('付款金额须大于零且不超过未付金额');
  if (typeof data.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Number.isFinite(Date.parse(data.date)) || new Date(data.date).toISOString().slice(0, 10) !== data.date) throw new Error('付款日期不正确');
  if (!['银行转账', '转账', '现金', '微信支付', '支付宝'].includes(data.method)) throw new Error('请选择实际付款方式');
  if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 500)) throw new Error('付款备注不能超过500字');
  const attachments = paymentAttachments(data.attachments);
  const operator = payload.users.find(item => item.id === userId);
  const result = { id: command.operationId, amount: amountMinor / 100, date: data.date, method: data.method, note: data.note || '', attachments, operatorId: userId, operatorName: operator.name || operator.username || userId, createdAt: new Date().toISOString() };
  const next = structuredClone(payload);
  const expense = next.dailyExpenses.find(item => item.id === context.id);
  expense.paymentRecords = [...(expense.paymentRecords || []), result];
  next.inventory ||= {};
  next.inventory.operations ||= {};
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result, replay: false };
}
