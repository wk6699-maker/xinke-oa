import { createHash } from 'node:crypto';
import { validateCustomerPayments } from './customer-payment-validation.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from './funds-history.mjs';
import { replayCorrection, replayPosting, rememberCorrection, rememberPosting, voidSourceFunds } from './funds-correction.mjs';
import { permits } from './inventory.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const paymentKeys = ['id', 'clientId', 'docId', 'paymentDate', 'expectedPaymentDate', 'method', 'amount', 'note', 'attachments'];
const commandKeys = ['operationId', 'payment', 'funds', 'reviewVersion', 'action', 'paymentId'];

function assertPayment(payment) {
  if (!payment || typeof payment !== 'object' || Array.isArray(payment)
    || Object.keys(payment).some(key => !paymentKeys.includes(key))
    || typeof payment.clientId !== 'string' || !payment.clientId.trim()
    || typeof payment.docId !== 'string' || !payment.docId.trim() || typeof payment.note !== 'string'
    || typeof payment.amount !== 'number' || !Number.isFinite(payment.amount) || payment.amount <= 0
    || !Number.isSafeInteger(Math.round(payment.amount * 100)) || Math.abs(payment.amount * 100 - Math.round(payment.amount * 100)) > 0.000001) fail('收款信息不正确，金额须为正数且只允许两位小数');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(payment.method)) fail('请选择实际收款方式');
  if (!Array.isArray(payment.attachments) || payment.attachments.some(file => !file || typeof file.id !== 'string'
    || !file.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || typeof file.name !== 'string' || !file.name.trim())) fail('收款附件不正确');
}

function assertFunds(funds) {
  if (!funds || typeof funds !== 'object' || Array.isArray(funds)
    || Object.keys(funds).some(key => !['version', 'splits'].includes(key))) fail('请选择收款资金账户');
  if (!Array.isArray(funds.splits) || !funds.splits.length
    || funds.splits.some(split => !split || typeof split.accountId !== 'string' || !split.accountId || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0)) fail('请选择收款资金账户');
}

// 回款会改变单据的收款方式/日期展示；金额与欠款仍以 payments 汇总为准。
function resyncRecordMethods(payload, next, payment) {
  return { ...next, records: (payload.records || []).map(record => {
    if (record.clientId !== payment.clientId || record.docId !== payment.docId) return record;
    const linked = (next.payments || []).filter(item => item.clientId === record.clientId && item.docId === record.docId);
    const collected = linked.reduce((sum, item) => sum + BigInt(Math.round(item.amount * 100)), BigInt(Math.round(record.paid * 100)));
    if (collected < BigInt(Math.round(record.fee * 100))) return record;
    const methods = [...new Set(linked.filter(item => item.amount > 0).map(item => item.method).filter(Boolean))];
    return methods.length ? { ...record, method: methods.length === 1 ? methods[0] : '多种方式', paymentDate: '' } : record;
  }) };
}

function deleteCustomerPaymentWithFunds(payload, userId, command, requirePermission) {
  requirePermission(payload, userId, ['paymentDelete']);
  if (Object.keys(command).some(key => !commandKeys.includes(key))
    || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100
    || typeof command.paymentId !== 'string' || !command.paymentId) fail('删除收款请求不正确');
  const payment = (payload.payments || []).find(item => item.id === command.paymentId);
  // 同一删除请求重发：记录已经删掉，直接按重放返回。
  if (!payment) return { payload, replay: true, payment: null };
  const next = structuredClone(payload);
  // 作废这笔回款的全部资金痕迹；作废一笔收入让余额变负时整个删除失败。
  voidSourceFunds(next, userId, { sourceType: 'customerReceipt', sourceId: `payment:${payment.id}`, reason: '删除回款记录' });
  next.payments = (next.payments || []).filter(item => item.id !== payment.id);
  const review = next.funds?.receiptReviews?.[payment.id];
  if (review) next.funds = { ...next.funds, receiptReviews: { ...next.funds.receiptReviews, [payment.id]: { ...review, status: 'deleted' } } };
  return { payload: next, replay: false, payment: null };
}

// The HTTP caller commits this candidate and its funds entries in one state CAS.
export function receiveCustomerPaymentWithFunds(payload, userId, command, requirePermission, businessPermission) {
  if (command?.action === 'delete') return deleteCustomerPaymentWithFunds(payload, userId, command, requirePermission);
  requirePermission(payload, userId, ['paymentCreate', 'feePayment', 'paymentEdit']);
  if (!command || typeof command !== 'object' || Array.isArray(command)
    || Object.keys(command).some(key => !commandKeys.includes(key))
    || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('收款请求不正确');
  const { payment, funds } = command;
  assertPayment(payment);
  assertFunds(funds);
  const sourceId = `payment:${payment.id}`;
  const previous = activeFundsEvent(payload, 'customerReceipt', sourceId);
  const existing = (payload.payments || []).find(item => item.id === payment.id);
  if (previous && !existing) fail('已入账收款来源缺失');
  if (!existing && payment.id !== command.operationId) fail('收款请求不正确');
  // 前端编辑已入账回款时用新的请求编号、沿用原记录编号；这是「修改」而不是重放。
  const editing = command.action === 'edit' || (!command.action && Boolean(existing) && Boolean(previous) && payment.id !== command.operationId);
  if (editing && !existing) fail('收款记录不存在，请刷新后重试', 409);
  // 登记请求（新建或历史待核实重登记）重放时直接返回上次结果，不再触发一次入账。
  if (!editing) {
    const replayed = replayPosting(payload, userId, command);
    if (replayed) {
      for (const split of funds.splits || []) requireFundsAccount(payload, userId, split.accountId, 'post');
      return { payload, replay: true, payment: (payload.payments || []).find(item => item.id === payment.id) };
    }
  }
  // 票 05：历史已驳回 / 待补录的回款没有入账分录，在来源页修改后重新保存即直接入账。
  if (existing && !previous && command.reviewVersion !== undefined) {
    const review = payload.funds?.receiptReviews?.[payment.id];
    if ((review?.version || 0) !== command.reviewVersion) fail('回款已变化，请刷新后重新编辑');
    if (review?.status === 'verified') fail('已核实回款不能重新登记入账');
  }
  let next = payload;
  const actor = payload.users?.find(item => item.id === userId);
  const stamp = { operatorId: userId, operatorName: actor?.name || actor?.username || '', operatorUpdatedAt: new Date().toISOString() };
  if (editing) {
    // 同一修改请求重发时直接返回上次结果，避免再次作废已经补记的新事件。
    if (replayCorrection(payload, userId, command)) return { payload, replay: true, payment: existing };
    const candidate = structuredClone(payload);
    // 先作废原分录（余额不足会在这里失败），再按新值补记一条。
    voidSourceFunds(candidate, userId, { sourceType: 'customerReceipt', sourceId, reason: '修改回款记录' });
    next = candidate;
  }
  if (!existing) {
    if ((payload.clients || []).filter(item => item.id === payment.clientId).length !== 1) fail('收款客户不存在或身份不唯一');
    next = { ...next, payments: [{ ...structuredClone(payment), ...stamp }, ...(next.payments || [])] };
  } else {
    const saved = { ...structuredClone(existing), ...structuredClone(payment), ...stamp };
    next = { ...next, payments: (next.payments || []).map(item => item.id === payment.id ? saved : item) };
  }
  validateCustomerPayments(payload, next);
  next = resyncRecordMethods(payload, next, payment);
  if (existing && !previous) {
    // 重新登记入账：把历史驳回 / 待核实记录改记为已入账（驳回原因仍留在 history 里）。
    const review = payload.funds?.receiptReviews?.[payment.id];
    if (review) {
      next.funds = { ...next.funds, receiptReviews: { ...next.funds.receiptReviews, [payment.id]: { ...review, status: 'verified', version: (review.version || 0) + 1, verifiedBy: userId, verifiedAt: new Date().toISOString() } } };
    }
    protectReconciledFundsHistory(payload, next);
  }
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'customerReceipt' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) fail('收款证据不完整，未执行资金入账');
  const permission = businessPermission || (permits(payload, userId, 'paymentCreate') ? 'paymentCreate' : 'feePayment');
  const sourceVersion = previous ? previous.sourceVersion + 1 : 1;
  const operationId = previous ? `customer-receipt:${payment.id}:${command.operationId}` : `customer-receipt:${payment.id}`;
  const result = postFundsEvent(next, userId, {
    type: 'funds.post', operationId, version: funds.version, sourceVersion, splits: funds.splits,
  }, {
    type: 'customerReceipt', id: sourceId, version: sourceVersion, direction: 'in', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: evidence.method, permissions: [permission],
    allocations: [{ sourceId: payment.id, amountMinor: evidence.amountMinor }],
    evidenceFingerprint: evidence.fingerprint, requestFingerprint: fingerprint(command),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  const outcome = { ...result, payment: result.payload.payments.find(item => item.id === payment.id) };
  if (editing) rememberCorrection(outcome.payload, userId, command);
  else rememberPosting(outcome.payload, userId, command);
  return outcome;
}
