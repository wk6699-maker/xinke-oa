import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { payCustomerCosts } from './cost-payments.mjs';
import { requireFundsAccount, fundsAccountState } from './funds-accounts.mjs';
import { previewFundsHistory, activeFundsEvent } from './funds-history.mjs';
import { permits } from './inventory.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;
const hash = (userId, command) => createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');
const posted = (payload, id) => Boolean(activeFundsEvent(payload, 'costPayment', `cost:${id}`));
export function costPaymentReviewView(payload, id) {
  const review = own(payload.funds?.costPaymentReviews, id);
  return review ? { status: review.status, version: review.version, accountId: review.accountId, rejectionReason: review.rejectionReason || '' }
    : posted(payload, id) ? { status: 'verified', version: 0, accountId: '', rejectionReason: '' } : undefined;
}
function replay(payload, userId, command) {
  if (typeof command?.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('付款请求编号不正确');
  const previous = own(payload.funds?.costReviewOperations, command.operationId);
  if (!previous) return false;
  if (previous !== hash(userId, command)) fail('同一付款操作编号不能用于不同请求');
  return true;
}
function remember(payload, userId, command) {
  payload.funds.costReviewOperations = { ...payload.funds.costReviewOperations, [command.operationId]: hash(userId, command) };
}

export function submitCostPaymentForReview(payload, userId, command, requirePermission) {
  requirePermission(payload, userId, [command.action === 'delete' ? 'costPaymentDelete' : command.action === 'edit' ? 'costPaymentEdit' : 'costPaymentCreate']);
  if (replay(payload, userId, command)) {
    if (command.funds) requireFundsAccount(payload, userId, command.funds.splits?.[0]?.accountId, 'post');
    return { payload, costs: payload.costs.filter(cost => command.costIds?.includes(cost.id)), replay: true };
  }
  if (Object.keys(command).some(key => !['operationId', 'costIds', 'amount', 'paymentDate', 'attachments', 'action', 'paymentId', 'expectedUpdatedAt', 'funds', 'reviewVersion'].includes(key))) fail('付款请求字段不正确');
  const id = command.action ? command.paymentId : command.operationId;
  const review = own(payload.funds?.costPaymentReviews, id);
  if (posted(payload, id)) fail('已入账付款不可直接修改或删除，请先撤销核实后再修改');
  if (command.action === 'delete') {
    if (review) fail('已提交核实的付款不能删除，请更正后重新提交');
    return payCustomerCosts(payload, userId, command, requirePermission);
  }
  if (command.action === 'edit' && (review?.version || 0) !== command.reviewVersion) fail('付款核实状态已变化，请刷新后修改');
  if (!command.action && (payload.costs || []).some(cost => cost.paymentRecords?.some(payment => payment.id === id))) fail('已有付款记录请通过修改付款选择账户并保存');
  const funds = command.funds;
  if (!funds || Object.keys(funds).some(key => !['version', 'method', 'splits'].includes(key)) || funds.splits?.length !== 1) fail('请选择一个付款账户');
  const account = requireFundsAccount(payload, userId, funds.splits[0].accountId, 'post');
  if (funds.version !== fundsAccountState(payload).version) fail('资金账户已变化，请刷新后重试');
  if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== funds.method) fail('付款方式与账户不匹配');
  if (typeof command.amount !== 'number' || !Number.isFinite(command.amount) || !Number.isSafeInteger(Math.round(command.amount * 100)) || Math.abs(command.amount * 100 - Math.round(command.amount * 100)) > 0.000001 || funds.splits[0].amountMinor !== Math.round(command.amount * 100)) fail('付款金额或账户分配不正确');
  const executed = payCustomerCosts(payload, userId, command, requirePermission);
  const next = structuredClone(executed.payload);
  next.costs = next.costs.map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => payment.id === id ? { ...payment, method: funds.method } : payment) } : {}) }));
  const evidence = previewFundsHistory(next, { includePosted: true }).pending.find(item => item.sourceType === 'costPayment' && item.sourceId === `cost:${id}`);
  if (!evidence || evidence.issues.length || evidence.amountMinor !== funds.splits[0].amountMinor) fail('付款分摊证据不完整');
  next.funds = { ...fundsAccountState(payload), version: fundsAccountState(payload).version + 1 };
  const at = new Date().toISOString();
  next.funds.costPaymentReviews = { ...next.funds.costPaymentReviews, [id]: { status: 'pending', version: (review?.version || 0) + 1, accountId: account.id, submittedBy: userId, submittedAt: at, history: [...(review?.history || []), { action: 'submitted', actorId: userId, at }] } };
  remember(next, userId, command);
  return { payload: next, costs: next.costs.filter(cost => command.costIds.includes(cost.id)), replay: false };
}

export function rejectCostPayment(payload, userId, command) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!user || user.role !== '管理员' && !permits(payload, userId, 'fundsHistoryView')) fail('无成本付款核实权限', 403);
  const review = own(payload.funds?.costPaymentReviews, command.paymentId);
  if (replay(payload, userId, command)) {
    requireFundsAccount(payload, userId, review?.accountId, 'reconcile');
    return { payload, replay: true };
  }
  if (command.type !== 'funds.cost.reject' || typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) fail('请填写驳回原因（最多500字）');
  if (!review || review.status !== 'pending' || review.version !== command.reviewVersion || payload.funds.version !== command.version) fail('付款核实状态已变化，请刷新');
  if (posted(payload, command.paymentId)) fail('已入账付款不能驳回');
  requireFundsAccount(payload, userId, review.accountId, 'reconcile');
  const next = structuredClone(payload);
  next.funds.version++;
  next.funds.costPaymentReviews[command.paymentId] = { ...review, status: 'rejected', version: review.version + 1, rejectionReason: command.reason.trim(), history: [...review.history, { action: 'rejected', actorId: userId, at: new Date().toISOString(), reason: command.reason.trim() }] };
  remember(next, userId, command);
  return { payload: next, replay: false };
}

// 与 publicPayload 一致：没有成本查看权限的用户拿到的 costs 是空数组，
// 这些成本记录本就不可能被前端原样带回，交给 protectInventorySync 补回。
const costVisible = (current, userId) => !current.inventory || ['cost', 'clientProfitAnalysis', 'inventoryCost', 'costPaymentStatistics'].some(permission => permits(current, userId, permission));

export function protectCostPaymentReviews(current, next, userId) {
  next.costs = (next.costs || []).map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(({ paymentReview, ...payment }) => payment) } : {}) }));
  if (!costVisible(current, userId)) return;
  for (const cost of current.costs || []) {
    if (!cost.paymentRecords?.some(payment => own(current.funds?.costPaymentReviews, payment.id))) continue;
    const candidate = next.costs.find(item => item.id === cost.id);
    if (!candidate || ['amount', 'supplier', 'docId', 'clientId', 'paymentStatus', 'paymentRecords'].some(key => !isDeepStrictEqual(candidate[key], cost[key]))) fail('已提交核实的成本付款请通过修改付款重新提交，不能直接修改或删除');
  }
}

// Save the cost and its first payment in one state transaction. Legacy paid
// summaries become evidence-backed records only after explicit account selection.
export function savePaidCostForReview(payload, userId, command, requirePermission, normalize) {
  if (command?.paymentId) return saveRejectedCostForReview(payload, userId, command, requirePermission, normalize);
  if (typeof command?.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('成本请求编号不正确');
  const cost = command.cost;
  if (!cost || typeof cost.id !== 'string' || !cost.id || Object.keys(command).some(key => !['operationId', 'cost', 'expectedCost', 'costIds', 'amount', 'paymentDate', 'attachments', 'funds'].includes(key)) || command.costIds?.length !== 1 || command.costIds[0] !== cost.id || command.amount !== cost.amount || !isDeepStrictEqual(cost.attachments, command.attachments)) fail('成本保存请求不正确');
  const before = (payload.costs || []).find(item => item.id === cost.id);
  requirePermission(payload, userId, [command.expectedCost ? 'costEdit' : 'costCreate']);
  const savedHash = own(payload.funds?.costDraftOperations, command.operationId);
  if (savedHash) {
    if (savedHash !== hash(userId, command)) fail('同一成本请求编号不能用于不同请求');
    requireFundsAccount(payload, userId, command.funds?.splits?.[0]?.accountId, 'post');
    return { payload, costs: (payload.costs || []).filter(item => item.id === cost.id), replay: true };
  }
  if (!isDeepStrictEqual(before, command.expectedCost)) fail('成本记录已变更，请刷新后保存', 409);
  if (cost.paymentStatus !== 'paid' || before?.paymentRecords?.length || cost.paymentRecords?.length || cost.sourceId || before?.sourceId || (payload.funds?.events || []).some(event => event.sourceType === 'costPayment' && event.sourceId === `summary:${cost.id}`)) fail('此成本请通过原付款记录处理，不可重复提交');
  if (!['docId', 'clientId', 'supplier', 'reimburser', 'costType', 'note'].every(key => typeof cost[key] === 'string' && cost[key].trim()) || !(payload.records || []).some(record => record.docId === cost.docId && record.clientId === cost.clientId)) fail('请填写有效的成本信息及客户费用单据');
  const candidate = normalize(payload, { ...payload, costs: before ? payload.costs.map(item => item.id === cost.id ? cost : item) : [...(payload.costs || []), cost] }, userId);
  candidate.costs = candidate.costs.map(item => item.id === cost.id ? { ...item, paymentStatus: 'unpaid' } : item);
  const executed = submitCostPaymentForReview(candidate, userId, { operationId: command.operationId, costIds: [cost.id], amount: cost.amount, paymentDate: command.paymentDate, attachments: command.attachments, funds: command.funds }, requirePermission);
  executed.payload.funds.costDraftOperations = { ...executed.payload.funds.costDraftOperations, [command.operationId]: hash(userId, command) };
  return executed;
}

function saveRejectedCostForReview(payload, userId, command, requirePermission, normalize) {
  requirePermission(payload, userId, ['costEdit']);
  requirePermission(payload, userId, ['costPaymentEdit']);
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('成本请求编号不正确');
  if (Object.keys(command).some(key => !['operationId', 'cost', 'expectedCost', 'costIds', 'amount', 'paymentDate', 'attachments', 'funds', 'paymentId', 'reviewVersion'].includes(key))) fail('成本请求字段不正确');
  const savedHash = own(payload.funds?.costDraftOperations, command.operationId);
  if (savedHash) {
    if (savedHash !== hash(userId, command)) fail('同一成本请求编号不能用于不同请求');
    requireFundsAccount(payload, userId, command.funds?.splits?.[0]?.accountId, 'post');
    return { payload, costs: payload.costs.filter(item => item.id === command.cost?.id), replay: true };
  }
  const before = payload.costs?.find(item => item.id === command.cost?.id);
  const clean = cost => cost && { ...cost, paymentRecords: cost.paymentRecords?.map(({ paymentReview, ...payment }) => payment) };
  if (!before || !isDeepStrictEqual(clean(before), clean(command.expectedCost))) fail('成本记录已变更，请刷新后保存', 409);
  const review = own(payload.funds?.costPaymentReviews, command.paymentId);
  const original = before.paymentRecords?.find(item => item.id === command.paymentId);
  if (!original || review?.status !== 'rejected' || review.version !== command.reviewVersion || posted(payload, command.paymentId)) fail('付款核实状态已变化，请刷新后修改');
  const cost = clean(command.cost);
  if (!isDeepStrictEqual(cost.paymentRecords, before.paymentRecords) || cost.amount !== before.amount || cost.supplier !== before.supplier || cost.docId !== before.docId || cost.clientId !== before.clientId || cost.sourceId !== before.sourceId) fail('已登记付款的成本不能更改金额、供应商或关联单据');
  if (!['paid', 'unpaid'].includes(cost.paymentStatus) || !['reimburser', 'costType', 'note'].every(key => typeof cost[key] === 'string' && cost[key].trim()) || !isDeepStrictEqual(cost.attachments, command.attachments)) fail('请填写有效的成本信息');
  if (!isDeepStrictEqual(command.costIds, original.costIds) || command.amount !== original.totalAmount || command.paymentDate !== original.paymentDate) fail('原付款记录不匹配');
  const account = requireFundsAccount(payload, userId, command.funds?.splits?.[0]?.accountId, 'post');
  if (command.funds.version !== fundsAccountState(payload).version) fail('资金账户已变化，请刷新后重试');
  if (command.funds.splits.length !== 1 || command.funds.splits[0].amountMinor !== Math.round(original.totalAmount * 100) || { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== command.funds.method) fail('付款账户分配不正确');
  const withdrawing = cost.paymentStatus === 'unpaid';
  if (withdrawing && original.costIds.length !== 1) fail('合并付款请在客户零星付款管理中处理');
  // Normalize editable cost fields without bypassing protection for other payments.
  const stripped = { ...before, paymentRecords: before.paymentRecords.filter(item => item.id !== original.id) };
  const base = { ...payload, costs: payload.costs.map(item => item.id === before.id ? stripped : item) };
  const candidateCost = { ...cost, paymentRecords: stripped.paymentRecords, paymentStatus: before.paymentStatus };
  const candidate = normalize(base, { ...base, costs: base.costs.map(item => item.id === cost.id ? candidateCost : item) }, userId);
  candidate.costs = candidate.costs.map(item => item.id === cost.id ? { ...item, paymentRecords: before.paymentRecords } : item);
  let executed;
  if (withdrawing) {
    executed = payCustomerCosts(candidate, userId, { operationId: command.operationId, action: 'delete', paymentId: original.id, expectedUpdatedAt: original.updatedAt || original.createdAt }, () => {});
    executed.payload.funds = structuredClone(payload.funds);
    executed.payload.funds.version++;
    executed.payload.funds.costPaymentReviews[original.id] = { ...review, status: 'withdrawn', version: review.version + 1, history: [...review.history, { action: 'withdrawn', actorId: userId, at: new Date().toISOString() }] };
    executed.payload.auditLogs[0].summary = `撤回被驳回的成本付款，改为未付款，金额 ${original.totalAmount}`;
  } else {
    executed = submitCostPaymentForReview(candidate, userId, {
      operationId: command.operationId, action: 'edit', paymentId: original.id,
      expectedUpdatedAt: original.updatedAt || original.createdAt, reviewVersion: command.reviewVersion,
      costIds: original.costIds, amount: original.totalAmount, paymentDate: original.paymentDate,
      attachments: command.attachments.length ? command.attachments : original.attachments, funds: command.funds,
    }, requirePermission);
  }
  executed.payload.funds.costDraftOperations = { ...executed.payload.funds.costDraftOperations, [command.operationId]: hash(userId, command) };
  return executed;
}
