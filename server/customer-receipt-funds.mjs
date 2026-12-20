import { createHash } from 'node:crypto';
import { validateCustomerPayments } from './customer-payment-validation.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from './funds-history.mjs';
import { permits } from './inventory.mjs';

const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// The HTTP caller commits this candidate and its funds entries in one state CAS.
export function receiveCustomerPaymentWithFunds(payload, userId, command, requirePermission, businessPermission) {
  requirePermission(payload, userId, ['paymentCreate', 'feePayment']);
  if (!command || typeof command !== 'object' || Array.isArray(command)
    || Object.keys(command).some(key => !['operationId', 'payment', 'funds', 'reviewVersion'].includes(key))
    || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('收款请求不正确');
  const { payment, funds } = command;
  if (!payment || typeof payment !== 'object' || Array.isArray(payment)
    || Object.keys(payment).some(key => !['id', 'clientId', 'docId', 'paymentDate', 'expectedPaymentDate', 'method', 'amount', 'note', 'attachments'].includes(key))
    || typeof payment.clientId !== 'string' || !payment.clientId.trim()
    || typeof payment.docId !== 'string' || !payment.docId.trim() || typeof payment.note !== 'string'
    || typeof payment.amount !== 'number' || !Number.isFinite(payment.amount) || payment.amount <= 0
    || !Number.isSafeInteger(Math.round(payment.amount * 100)) || Math.abs(payment.amount * 100 - Math.round(payment.amount * 100)) > 0.000001) fail('收款信息不正确，金额须为正数且只允许两位小数');
  if (!funds || typeof funds !== 'object' || Array.isArray(funds)
    || Object.keys(funds).some(key => !['version', 'splits'].includes(key))) fail('请选择收款资金账户');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(payment.method)) fail('请选择实际收款方式');
  if (!Array.isArray(payment.attachments) || payment.attachments.some(file => !file || typeof file.id !== 'string'
    || !file.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || typeof file.name !== 'string' || !file.name.trim())) fail('收款附件不正确');
  const sourceId = `payment:${payment.id}`;
  const posted = (payload.funds?.events || []).some(event => event.sourceType === 'customerReceipt' && event.sourceId === sourceId);
  const existing = (payload.payments || []).find(item => item.id === payment.id);
  if (posted && !existing) fail('已入账收款来源缺失');
  if (!existing && payment.id !== command.operationId) fail('收款请求不正确');
  // 票 05：历史已驳回 / 待补录的回款没有入账分录，在来源页修改后重新保存即直接入账。
  if (existing && !posted && command.reviewVersion !== undefined) {
    const review = payload.funds?.receiptReviews?.[payment.id];
    if ((review?.version || 0) !== command.reviewVersion) fail('回款已变化，请刷新后重新编辑');
    if (review?.status === 'verified') fail('已核实回款不能重新登记入账');
  }
  let next = payload;
  const actor = payload.users?.find(item => item.id === userId);
  if (posted) {
    // 重放原请求：交给 postFundsEvent 的幂等校验（同编号同指纹才重放）。
  } else if (!existing) {
    if ((payload.clients || []).filter(item => item.id === payment.clientId).length !== 1) fail('收款客户不存在或身份不唯一');
    const saved = { ...structuredClone(payment), operatorId: userId, operatorName: actor?.name || actor?.username || '', operatorUpdatedAt: new Date().toISOString() };
    next = { ...payload, payments: [saved, ...(payload.payments || [])] };
  } else {
    const saved = { ...structuredClone(existing), ...structuredClone(payment), operatorId: userId, operatorName: actor?.name || actor?.username || existing.operatorName || '', operatorUpdatedAt: new Date().toISOString() };
    next = { ...payload, payments: (payload.payments || []).map(item => item.id === payment.id ? saved : item) };
  }
  if (!posted) {
    validateCustomerPayments(payload, next);
    // Match the existing settlement display without changing fee amounts or base receipts.
    next = { ...next, records: (payload.records || []).map(record => {
    if (record.clientId !== payment.clientId || record.docId !== payment.docId) return record;
    const linked = next.payments.filter(item => item.clientId === record.clientId && item.docId === record.docId);
    const collected = linked.reduce((sum, item) => sum + BigInt(Math.round(item.amount * 100)), BigInt(Math.round(record.paid * 100)));
    if (collected < BigInt(Math.round(record.fee * 100))) return record;
    const methods = [...new Set(linked.filter(item => item.amount > 0).map(item => item.method).filter(Boolean))];
      return methods.length ? { ...record, method: methods.length === 1 ? methods[0] : '多种方式', paymentDate: '' } : record;
    }) };
    if (existing) {
      // 重新登记入账：把历史驳回 / 待核实记录改记为已入账（驳回原因仍留在 history 里）。
      const review = payload.funds?.receiptReviews?.[payment.id];
      if (review) {
        next.funds = { ...next.funds, receiptReviews: { ...next.funds.receiptReviews, [payment.id]: { ...review, status: 'verified', version: (review.version || 0) + 1, verifiedBy: userId, verifiedAt: new Date().toISOString() } } };
      }
    }
    protectReconciledFundsHistory(payload, next);
  }
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'customerReceipt' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) fail('收款证据不完整，未执行资金入账');
  const permission = businessPermission || (permits(payload, userId, 'paymentCreate') ? 'paymentCreate' : 'feePayment');
  const result = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `customer-receipt:${payment.id}`, version: funds.version, sourceVersion: 1, splits: funds.splits,
  }, {
    type: 'customerReceipt', id: sourceId, version: 1, direction: 'in', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: evidence.method, permissions: [permission],
    allocations: [{ sourceId: payment.id, amountMinor: evidence.amountMinor }],
    evidenceFingerprint: evidence.fingerprint, requestFingerprint: fingerprint(command),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return { ...result, payment: result.payload.payments.find(item => item.id === payment.id) };
}
