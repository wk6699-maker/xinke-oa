// 票 07：已入账的日常费用付款可以修改与删除。
//
// 修改：先把原资金事件与分录作废（余额变负会被拒），再按新值补记一笔；
// 删除：只作废。费用汇总与三态由 dailyExpensePaymentTotals 从明细实时派生，
// 明细改了/删了，已付、待付与状态自然重算。
import { createHash } from 'node:crypto';
import { dailyExpensePaymentTotals } from '../shared/payment-status.mjs';
import { requireFundsAccount, fundsAccountState } from './funds-accounts.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { replayCorrection, rememberCorrection, voidSourceFunds } from './funds-correction.mjs';

const methodsByKind = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };
const allowedMethods = ['银行转账', '转账', '现金', '微信支付', '支付宝'];
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function decimalToMinor(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) fail('金额格式不正确');
  const [whole, fraction = ''] = value.split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) fail('金额超出范围');
  return Number(result);
}

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

// 修改与删除沿用现有权限键：修改要日常费用域 + dailyExpenseEdit，删除要日常费用域 + dailyExpenseDelete。
function correctionPermissions(command) {
  return command.type === 'dailyExpense.payment.delete' ? ['dailyExpenses', 'dailyExpenseDelete'] : ['dailyExpenses', 'dailyExpenseEdit'];
}

export function requireDailyExpensePaymentCorrectionPermission(payload, userId, command, permits) {
  if (!correctionPermissions(command).every(key => permits(payload, userId, key))) fail('FORBIDDEN', 403);
}

export function correctDailyExpensePayment(payload, userId, command, { permits, paymentAttachments }) {
  if (!command || !['dailyExpense.payment.edit', 'dailyExpense.payment.delete'].includes(command.type)) fail('付款更正请求不正确');
  requireDailyExpensePaymentCorrectionPermission(payload, userId, command, permits);
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) fail('操作ID不正确');
  const data = command.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('付款更正请求不正确');
  const expense = (payload.dailyExpenses || []).find(item => item.id === data.id);
  if (!expense) fail('日常费用不存在，请刷新');
  if (replayCorrection(payload, userId, command)) {
    const { status } = dailyExpensePaymentTotals(expense);
    return { payload, replay: true, result: { id: expense.id, paymentId: data.paymentId, status } };
  }
  const payment = (expense.paymentRecords || []).find(item => item.id === data.paymentId);
  if (!payment) fail('付款记录不存在，请刷新后重试', 409);
  // 与登记同一把乐观锁：指纹按整条费用记录计算，读到的上下文过时就拒绝。
  if (data.fingerprint !== signature(expense)) fail('费用或付款明细已变化，请刷新后重试', 409);
  const sourceId = `expense:${expense.id}:${payment.id}`;
  const previous = activeFundsEvent(payload, 'dailyExpensePayment', sourceId);
  const candidate = structuredClone(payload);
  const targetExpense = candidate.dailyExpenses.find(item => item.id === expense.id);
  const targetPayment = targetExpense.paymentRecords.find(item => item.id === payment.id);
  const now = new Date().toISOString();
  if (command.type === 'dailyExpense.payment.delete') {
    // 先作废原资金事件（余额变负会在这里失败），再删业务明细。
    if (previous) voidSourceFunds(candidate, userId, { sourceType: 'dailyExpensePayment', sourceId, reason: '删除日常费用付款记录' });
    targetExpense.paymentRecords = targetExpense.paymentRecords.filter(item => item.id !== payment.id);
    rememberCorrection(candidate, userId, command);
    const { paidMinor, remainingMinor, status } = dailyExpensePaymentTotals(targetExpense);
    return { payload: candidate, replay: false, result: { id: targetExpense.id, paymentId: payment.id, paidMinor, remainingMinor, status } };
  }
  // 修改：新值必须仍满足登记的同一套约束（金额上限按「其它有效明细」重算）。
  const amountMinor = decimalToMinor(String(data.amount));
  if (amountMinor <= 0) fail('付款金额须大于零');
  const others = (targetExpense.paymentRecords || []).filter(item => item.id !== payment.id && item.status !== 'rejected')
    .reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
  const totalMinor = Math.round(Number(targetExpense.amount) * 100);
  if (amountMinor > totalMinor - others) fail('付款金额须大于零且不超过未付金额');
  if (!validDate(data.date)) fail('付款日期不正确');
  if (!allowedMethods.includes(data.method)) fail('请选择实际付款方式');
  if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 500)) fail('付款备注不能超过500字');
  const account = requireFundsAccount(payload, userId, data.accountId, 'post');
  if (methodsByKind[account.kind] !== data.method) fail('付款账户与付款方式不一致');
  if (data.date < account.openingDate) fail('付款日期不能早于账户期初日期');
  const attachments = paymentAttachments(data.attachments);
  if (previous) voidSourceFunds(candidate, userId, { sourceType: 'dailyExpensePayment', sourceId, reason: '修改日常费用付款记录' });
  Object.assign(targetPayment, {
    amount: amountMinor / 100, date: data.date, method: data.method, accountId: account.id, note: data.note || '',
    attachments, status: 'verified', version: (payment.version || 1) + 1, updatedBy: userId, updatedAt: now,
  });
  const evidence = previewFundsHistory(candidate, { includePosted: true, omitRecordNumbers: true })
    .pending.find(item => item.sourceType === 'dailyExpensePayment' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) fail('付款证据不完整，未执行资金入账');
  const sourceVersion = previous ? previous.sourceVersion + 1 : 1;
  const posted = postFundsEvent(candidate, userId, {
    type: 'funds.post', operationId: previous ? `daily-expense-payment:${payment.id}:${command.operationId}` : `daily-expense-payment:${payment.id}`,
    version: fundsAccountState(candidate).version, sourceVersion, splits: [{ accountId: account.id, amountMinor }],
  }, {
    type: 'dailyExpensePayment', id: sourceId, version: sourceVersion, direction: 'out', amountMinor,
    occurredOn: data.date, method: data.method, permissions: ['dailyExpenses', 'dailyExpenseEdit'],
    allocations: [{ sourceId: payment.id, amountMinor }], evidenceFingerprint: evidence.fingerprint,
  });
  if (!posted.replay) posted.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  rememberCorrection(posted.payload, userId, command);
  const { paidMinor, remainingMinor, status } = dailyExpensePaymentTotals(targetExpense);
  return { payload: posted.payload, replay: posted.replay, result: { id: targetExpense.id, paymentId: payment.id, paidMinor, remainingMinor, status } };
}
