import { createHash, randomUUID } from 'node:crypto';
import { jsonEqual } from './json-compare.mjs';
import { receiveCustomerPaymentWithFunds } from './customer-receipt-funds.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';
import { permits } from './inventory.mjs';
import { activeFundsEvent } from './funds-history.mjs';
import { voidFundsTrace } from './funds-void.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;
const activeReceiptEvent = (payload, paymentId) => activeFundsEvent(payload, 'customerReceipt', `payment:${paymentId}`);
export function receiptReviewView(payload, paymentId) {
  const review = own(payload.funds?.receiptReviews, paymentId);
  return review ? { status: review.status, version: review.version, accountId: review.accountId, rejectionReason: review.rejectionReason || '' } : undefined;
}
function replay(payload, userId, command) {
  if (typeof command?.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('核实请求编号不正确');
  const old = own(payload.funds?.receiptReviewOperations, command.operationId);
  if (!old) return false;
  if (old !== hash({ userId, command })) fail('同一操作编号不能用于不同请求');
  return true;
}
function remember(next, userId, command) {
  next.funds.receiptReviewOperations = { ...next.funds.receiptReviewOperations, [command.operationId]: hash({ userId, command }) };
}

export function submitCustomerReceiptForReview(payload, userId, command, requirePermission) {
  const existing = payload.payments?.find(item => item.id === command?.payment?.id);
  const review = receiptReviewView(payload, existing?.id);
  requirePermission(payload, userId, existing ? ['paymentEdit'] : ['paymentCreate', 'feePayment']);
  if (receiptReviewView(payload, command?.payment?.id)?.status === 'deleted') fail('该回款已删除，请勿重新提交原请求');
  if (replay(payload, userId, command)) {
    requireFundsAccount(payload, userId, command.funds?.splits?.[0]?.accountId, 'post');
    return { payload, payment: existing, replay: true };
  }
  if (Object.keys(command).some(key => !['operationId', 'payment', 'funds', 'reviewVersion'].includes(key))) fail('回款请求字段不正确');
  if (activeReceiptEvent(payload, command.payment?.id)) fail('已入账回款不能重新提交');
  if (existing && ((review?.version || 0) !== command.reviewVersion || existing.docId !== command.payment.docId || existing.clientId !== command.payment.clientId)) fail('回款已变化，请刷新后重新编辑');
  if (!existing && (command.reviewVersion !== undefined || command.operationId !== command.payment?.id)) fail('新增回款请求不正确');
  if (command.funds?.splits?.length !== 1) fail('请选择一个收款账户');
  const account = requireFundsAccount(payload, userId, command.funds.splits[0].accountId, 'post');
  if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== command.payment.method) fail('收款方式与账户不匹配');
  // Reuse the existing strict receipt/account/amount validation on an isolated
  // candidate. Its posting is discarded: submission never persists cash entries.
  const base = { ...payload, payments: (payload.payments || []).filter(item => item.id !== command.payment.id) };
  const validated = receiveCustomerPaymentWithFunds(base, userId, { operationId: command.payment.id, payment: command.payment, funds: command.funds }, () => {}, existing ? 'paymentEdit' : undefined);
  const next = structuredClone(payload);
  next.payments = existing ? next.payments.map(item => item.id === existing.id ? { ...existing, ...validated.payment } : item) : [validated.payment, ...(next.payments || [])];
  next.records = validated.payload.records;
  next.funds = { ...next.funds, version: next.funds.version + 1 };
  const previous = own(next.funds.receiptReviews, command.payment.id);
  next.funds.receiptReviews = { ...next.funds.receiptReviews, [command.payment.id]: {
    status: 'pending', version: (previous?.version || 0) + 1, accountId: account.id,
    submittedBy: userId, submittedAt: new Date().toISOString(),
    history: [...(previous?.history || []), { action: 'submitted', actorId: userId, at: new Date().toISOString() }],
  } };
  remember(next, userId, command);
  return { payload: next, payment: next.payments.find(item => item.id === command.payment.id), replay: false };
}

export function rejectCustomerReceipt(payload, userId, command) {
  const actor = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!actor || actor.role !== '管理员' && !permits(payload, userId, 'fundsHistoryView')) throw Object.assign(new Error('无回款核实权限'), { status: 403 });
  if (replay(payload, userId, command)) {
    requireFundsAccount(payload, userId, own(payload.funds?.receiptReviews, command.paymentId)?.accountId, 'reconcile');
    return { payload, replay: true };
  }
  if (command.type !== 'funds.receipt.reject' || typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) fail('请填写驳回原因（最多500字）');
  const review = own(payload.funds?.receiptReviews, command.paymentId);
  if (!review || review.status !== 'pending' || review.version !== command.reviewVersion || payload.funds.version !== command.version) fail('回款核实状态已变化，请刷新');
  requireFundsAccount(payload, userId, review.accountId, 'reconcile');
  if (activeReceiptEvent(payload, command.paymentId)) fail('已入账回款不能驳回');
  const next = structuredClone(payload);
  next.funds.version++;
  next.funds.receiptReviews[command.paymentId] = { ...review, status: 'rejected', version: review.version + 1, rejectionReason: command.reason.trim(), history: [...review.history, { action: 'rejected', actorId: userId, at: new Date().toISOString(), reason: command.reason.trim() }] };
  remember(next, userId, command);
  return { payload: next, replay: false };
}

export function deleteRejectedCustomerReceipt(payload, userId, command) {
  const actor = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!actor || actor.role !== '管理员' && !['fundsReconcile', 'payment', 'paymentDelete'].every(key => permits(payload, userId, key))) throw Object.assign(new Error('无删除回款权限'), { status: 403 });
  if (replay(payload, userId, command)) return { payload, replay: true };
  const review = own(payload.funds?.receiptReviews, command.paymentId);
  if (command.type !== 'funds.receipt.delete' || !review || review.status !== 'rejected' || review.version !== command.reviewVersion || payload.funds.version !== command.version || !payload.payments?.some(item => item.id === command.paymentId)) fail('回款状态已变化，请刷新');
  requireFundsAccount(payload, userId, review.accountId, 'reconcile');
  if (activeReceiptEvent(payload, command.paymentId)) fail('已入账回款不能删除');
  const next = structuredClone(payload);
  next.payments = next.payments.filter(item => item.id !== command.paymentId);
  next.funds.version++;
  next.funds.receiptReviews[command.paymentId] = { ...review, status: 'deleted', version: review.version + 1, history: [...review.history, { action: 'deleted', actorId: userId, at: new Date().toISOString() }] };
  // 这一笔曾经入账又被撤销核实时，它的实际收入与冲销记录要跟着记录一起消失，
  // 否则账户流水会留下两条无主痕迹，本期实际收入与冲销净额也照旧把它们算进去。
  const voided = voidFundsTrace(next, { sourceType: 'customerReceipt', sourceId: `payment:${command.paymentId}`, actorId: userId, reason: `删除已驳回回款：${command.paymentId}` });
  if (voided.length) next.funds.audit = [...(next.funds.audit || []), { id: randomUUID(), action: 'voided', actorId: userId, at: new Date().toISOString(), sourceType: 'customerReceipt', sourceId: `payment:${command.paymentId}`, reason: `删除已驳回回款：${command.paymentId}`, eventIds: voided }];
  remember(next, userId, command);
  return { payload: next, replay: false };
}

// 当前用户能看到的回款：与 publicPayload 的隐藏规则保持一致。看不到的条目
// 不可能被前端原样带回，交给 protectInventorySync 用服务端原值补回即可，
// 在这里要求它们必须出现只会把每一次整包保存都判成篡改。
function visiblePaymentIds(current, userId) {
  const hidden = new Set();
  if (!current.inventory || permits(current, userId, 'inventorySalePrice')) return hidden;
  const hiddenDocs = new Set((current.records || []).filter(item => item.sourceId).map(item => item.docId));
  for (const payment of current.payments || []) if (hiddenDocs.has(payment.docId)) hidden.add(payment.id);
  return hidden;
}

export function protectReceiptReviews(current, next, userId) {
  next.payments = (next.payments || []).map(({ receiptReview, ...payment }) => payment);
  if (next.payments.some(payment => own(current.funds?.receiptReviews, payment.id)?.status === 'deleted')) fail('回款已删除，请刷新后重试');
  const hidden = visiblePaymentIds(current, userId);
  for (const payment of current.payments || []) {
    if (hidden.has(payment.id)) continue;
    if (!receiptReviewView(current, payment.id)) continue;
    const candidate = next.payments.find(item => item.id === payment.id);
    if (!candidate && receiptReviewView(current, payment.id)?.status === 'rejected' && !current.funds?.events?.some(event => event.sourceType === 'customerReceipt' && event.sourceId === `payment:${payment.id}`)) continue;
    // 按 JSON 语义深比较，不能用 JSON.stringify 直接比：它把键顺序也算进相等性，
    // 前端重建一遍对象（值全同、键序不同）就会被判成篡改，整包保存全被拒。
    if (!jsonEqual(candidate, payment)) fail('待核实回款请通过修改回款重新提交，不能直接修改或删除');
  }
}
