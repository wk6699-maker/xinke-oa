import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { payCustomerCosts } from './cost-payments.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { voidSourceFunds } from './funds-correction.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;
const hash = (userId, command) => createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function replayOf(payload, userId, command) {
  if (typeof command?.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('付款请求编号不正确');
  const previous = own(payload.funds?.costReviewOperations, command.operationId);
  if (!previous) return false;
  if (previous !== hash(userId, command)) fail('同一付款操作编号不能用于不同请求');
  return true;
}

function remember(payload, userId, command) {
  payload.funds.costReviewOperations = { ...payload.funds.costReviewOperations, [command.operationId]: hash(userId, command) };
}

// 票 03：成本付款登记即入账。业务记录与资金分录在同一个候选载荷里交给调用方做一次 CAS；
// 入账证据、余额非负和账户权限仍走 postFundsEvent 的既有校验。修改/删除已入账付款属于票 06，本票不做。
export function payCustomerCostsWithFunds(payload, userId, command, requirePermission) {
  if (command?.action === 'edit' || command?.action === 'delete') return correctCostPaymentWithFunds(payload, userId, command, requirePermission);
  if (command?.paymentId && !command.action && command.reviewVersion !== undefined) return resubmitRejectedCostPayment(payload, userId, command, requirePermission);
  requirePermission(payload, userId, ['costPaymentCreate']);
  if (replayOf(payload, userId, command)) {
    for (const split of command.funds?.splits || []) requireFundsAccount(payload, userId, split.accountId, 'post');
    return { payload, costs: (payload.costs || []).filter(cost => command.costIds?.includes(cost.id)), replay: true };
  }
  if (Object.keys(command).some(key => !['operationId', 'costIds', 'amount', 'paymentDate', 'attachments', 'funds'].includes(key))) fail('付款请求字段不正确');
  const funds = command.funds;
  if (!funds || typeof funds !== 'object' || Array.isArray(funds) || Object.keys(funds).some(key => !['version', 'method', 'splits'].includes(key)) || !Array.isArray(funds.splits) || !funds.splits.length) fail('付款资金分配格式不正确');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(funds.method)) fail('请选择实际付款方式');
  if (command.amount !== undefined && (!Number.isSafeInteger(Math.round(command.amount * 100)) || Math.abs(command.amount * 100 - Math.round(command.amount * 100)) > 0.000001)) fail('付款金额只允许两位小数');
  for (const split of funds.splits) requireFundsAccount(payload, userId, split.accountId, 'post');
  const id = command.operationId;
  if ((payload.costs || []).some(cost => cost.paymentRecords?.some(payment => payment.id === id))) fail('该付款记录已存在，不能重复登记');
  const executed = payCustomerCosts(payload, userId, command, requirePermission);
  const next = structuredClone(executed.payload);
  next.costs = next.costs.map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => payment.id === id ? { ...payment, method: funds.method } : payment) } : {}) }));
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'costPayment' && item.sourceId === `cost:${id}`);
  if (!evidence || evidence.issues.length) fail('付款分摊证据不完整，未执行资金入账');
  const allocations = next.costs.flatMap(cost => (cost.paymentRecords || []).filter(record => record.id === id).map(record => ({ sourceId: cost.id, amountMinor: Math.round(record.amount * 100) })));
  const result = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `cost-payment:${id}`, version: funds.version, sourceVersion: 1, splits: funds.splits,
  }, {
    type: 'costPayment', id: `cost:${id}`, version: 1, direction: 'out', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: funds.method, permissions: ['costPaymentCreate'], allocations,
    evidenceFingerprint: evidence.fingerprint, requestFingerprint: fingerprint(command),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  remember(result.payload, userId, command);
  return { payload: result.payload, costs: (result.payload.costs || []).filter(cost => allocations.some(item => item.sourceId === cost.id)), replay: result.replay };
}

// 票 06：已入账成本付款的修改与删除。先把原付款记录的资金痕迹作废（余额变负则拒绝），
// 业务记录由 payCustomerCosts 的 edit/delete 分支重算，修改再按新值补记一条新分录。
function correctCostPaymentWithFunds(payload, userId, command, requirePermission) {
  const action = command.action;
  requirePermission(payload, userId, [action === 'edit' ? 'costPaymentEdit' : 'costPaymentDelete']);
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 100) fail('付款请求编号不正确');
  if (replayOf(payload, userId, command)) {
    for (const split of command.funds?.splits || []) requireFundsAccount(payload, userId, split.accountId, 'post');
    return { payload, costs: (payload.costs || []).filter(cost => command.costIds?.includes(cost.id)), replay: true };
  }
  const paymentId = command.paymentId;
  if (typeof paymentId !== 'string' || !paymentId) fail('付款请求编号不正确');
  const affected = (payload.costs || []).filter(cost => cost.paymentRecords?.some(record => record.id === paymentId));
  if (!affected.length) fail('付款记录不存在，请刷新后重试', 409);
  const original = affected[0].paymentRecords.find(record => record.id === paymentId);
  if (command.expectedUpdatedAt !== (original.updatedAt || original.createdAt)) fail('付款记录已变更，请刷新后重试', 409);
  const candidate = structuredClone(payload);
  voidSourceFunds(candidate, userId, {
    sourceType: 'costPayment', sourceId: `cost:${paymentId}`,
    reason: action === 'delete' ? '删除成本付款记录' : '修改成本付款记录',
  });
  const executed = payCustomerCosts(candidate, userId, command, requirePermission);
  if (action === 'delete') {
    remember(executed.payload, userId, command);
    return { payload: executed.payload, costs: executed.costs, replay: false };
  }
  const funds = command.funds;
  if (!funds || typeof funds !== 'object' || Array.isArray(funds) || Object.keys(funds).some(key => !['version', 'method', 'splits'].includes(key)) || !Array.isArray(funds.splits) || !funds.splits.length) fail('付款资金分配格式不正确');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(funds.method)) fail('请选择实际付款方式');
  for (const split of funds.splits) requireFundsAccount(payload, userId, split.accountId, 'post');
  const next = structuredClone(executed.payload);
  next.costs = next.costs.map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => payment.id === paymentId ? { ...payment, method: funds.method } : payment) } : {}) }));
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'costPayment' && item.sourceId === `cost:${paymentId}`);
  if (!evidence || evidence.issues.length) fail('付款分摊证据不完整，未执行资金入账');
  const allocations = next.costs.flatMap(cost => (cost.paymentRecords || []).filter(record => record.id === paymentId).map(record => ({ sourceId: cost.id, amountMinor: Math.round(record.amount * 100) })));
  const result = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `cost-payment:${paymentId}:${command.operationId}`, version: funds.version, sourceVersion: 2, splits: funds.splits,
  }, {
    type: 'costPayment', id: `cost:${paymentId}`, version: 2, direction: 'out', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: funds.method, permissions: ['costPaymentEdit'], allocations,
    evidenceFingerprint: evidence.fingerprint, requestFingerprint: fingerprint(command),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  remember(result.payload, userId, command);
  return { payload: result.payload, costs: (result.payload.costs || []).filter(cost => allocations.some(item => item.sourceId === cost.id)), replay: result.replay };
}

// 新成本与首笔付款一次事务保存：先按原成本校验落出未付款成本，再走同一个登记即入账入口。
export function savePaidCostWithFunds(payload, userId, command, requirePermission, normalize) {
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
  const executed = payCustomerCostsWithFunds(candidate, userId, { operationId: command.operationId, costIds: [cost.id], amount: cost.amount, paymentDate: command.paymentDate, attachments: command.attachments, funds: command.funds }, requirePermission);
  executed.payload.funds.costDraftOperations = { ...executed.payload.funds.costDraftOperations, [command.operationId]: hash(userId, command) };
  return executed;
}


// 票 05：历史已驳回的成本付款在来源页修改后重新保存即直接入账。
// 前端带 paymentId + reviewVersion（旧核实版本）；新值沿用原付款记录编号，
// 原驳回记录改记 verified，再按新值补记一条资金分录。
function resubmitRejectedCostPayment(payload, userId, command, requirePermission) {
  requirePermission(payload, userId, ['costPaymentEdit']);
  if (Object.keys(command).some(key => !['operationId', 'costIds', 'amount', 'paymentDate', 'attachments', 'funds', 'cost', 'expectedCost', 'paymentId', 'reviewVersion'].includes(key))) fail('付款请求字段不正确');
  if (replayOf(payload, userId, command)) {
    for (const split of command.funds?.splits || []) requireFundsAccount(payload, userId, split.accountId, 'post');
    return { payload, costs: (payload.costs || []).filter(cost => command.costIds?.includes(cost.id)), replay: true };
  }
  const funds = command.funds;
  if (!funds || typeof funds !== 'object' || Array.isArray(funds) || Object.keys(funds).some(key => !['version', 'method', 'splits'].includes(key)) || !Array.isArray(funds.splits) || !funds.splits.length) fail('付款资金分配格式不正确');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(funds.method)) fail('请选择实际付款方式');
  for (const split of funds.splits) requireFundsAccount(payload, userId, split.accountId, 'post');
  const review = own(payload.funds?.costPaymentReviews, command.paymentId);
  if (!review || review.status !== 'rejected' || review.version !== command.reviewVersion) fail('付款核实状态已变化，请刷新后修改');
  if ((payload.funds?.events || []).some(event => event.sourceType === 'costPayment' && event.sourceId === `cost:${command.paymentId}`)) fail('已入账付款不可直接修改或删除');
  const affected = (payload.costs || []).filter(cost => cost.paymentRecords?.some(record => record.id === command.paymentId));
  if (!affected.length) fail('付款记录不存在，请刷新后重试', 409);
  const original = affected[0].paymentRecords.find(record => record.id === command.paymentId);
  let base = payload;
  if (command.cost || command.expectedCost) {
    requirePermission(payload, userId, ['costEdit']);
    const before = (payload.costs || []).find(cost => cost.id === command.cost?.id);
    if (!before || !isDeepStrictEqual(before, command.expectedCost)) fail('成本记录已变更，请刷新后保存', 409);
    const updated = { ...before, ...command.cost, paymentRecords: before.paymentRecords, paymentStatus: before.paymentStatus };
    base = { ...payload, costs: payload.costs.map(cost => cost.id === before.id ? updated : cost) };
  }
  const edited = payCustomerCosts(base, userId, {
    action: 'edit', paymentId: command.paymentId, expectedUpdatedAt: original.updatedAt || original.createdAt,
    costIds: command.costIds, amount: command.amount, paymentDate: command.paymentDate, attachments: command.attachments,
    operationId: command.paymentId,
  }, requirePermission);
  const next = structuredClone(edited.payload);
  next.costs = next.costs.map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(payment => payment.id === command.paymentId ? { ...payment, method: funds.method } : payment) } : {}) }));
  const evidence = previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'costPayment' && item.sourceId === `cost:${command.paymentId}`);
  if (!evidence || evidence.issues.length) fail('付款分摊证据不完整，未执行资金入账');
  const allocations = next.costs.flatMap(cost => (cost.paymentRecords || []).filter(record => record.id === command.paymentId).map(record => ({ sourceId: cost.id, amountMinor: Math.round(record.amount * 100) })));
  next.funds = { ...next.funds, costPaymentReviews: { ...next.funds.costPaymentReviews, [command.paymentId]: { ...review, status: 'verified', version: (review.version || 0) + 1, verifiedBy: userId, verifiedAt: new Date().toISOString() } } };
  const result = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `cost-payment:${command.paymentId}`, version: funds.version, sourceVersion: 1, splits: funds.splits,
  }, {
    type: 'costPayment', id: `cost:${command.paymentId}`, version: 1, direction: 'out', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: funds.method, permissions: ['costPaymentEdit'], allocations,
    evidenceFingerprint: evidence.fingerprint, requestFingerprint: fingerprint(command),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  remember(result.payload, userId, command);
  return { payload: result.payload, costs: (result.payload.costs || []).filter(cost => allocations.some(item => item.sourceId === cost.id)), replay: result.replay };
}
