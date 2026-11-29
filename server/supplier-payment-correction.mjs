import { createHash } from 'node:crypto';
import { permits, inventoryState } from './inventory.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';
import { previewFundsHistory, protectReconciledFundsHistory } from './funds-history.mjs';
import { replaceFundsBusinessEvent, requireFundsCorrectionSource } from './funds-ledger.mjs';
import { paymentCorrectionTypes, paymentCorrectionSources, paymentCorrectionSource, changePaymentAmount } from './payment-correction-source.mjs';
import { calculateSalary, salaryFields } from './payroll.mjs';

const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = message => { throw new Error(message); };

function originalPayment(payload, userId, eventId, active = true) {
  const events = (payload.funds?.events || []).filter(item => item.id === eventId && paymentCorrectionSources.includes(item.sourceType) && !item.reversesEventId && !item.historical);
  const event = events.length === 1 ? events[0] : null;
  if (!event) fail('原实际收付款不存在');
  requireFundsCorrectionSource(payload, userId, event);
  const entries = payload.funds.entries.filter(entry => entry.eventId === event.id);
  if (!entries.length) fail('原付款分录不存在');
  for (const entry of entries) {
    requireFundsAccount(payload, userId, entry.accountId, 'view');
    requireFundsAccount(payload, userId, entry.accountId, 'correct');
  }
  if (!active) return { event };
  if (payload.funds.events.some(item => item.reversesEventId === event.id)) fail('原付款已更正，请重新选择');
  return { event, ...paymentCorrectionSource(payload, event) };
}

// Reuses the finance approval list; execution replaces, never adds, a business payment.
export function supplierPaymentCorrection(payload, userId, command) {
  const actions = ['correction.request', 'correction.review', 'correction.approve', 'correction.cancel', 'correction.execute'];
  if (!actions.includes(command?.type) || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 160 || Object.keys(command).some(key => !['type', 'operationId', 'data', 'funds'].includes(key))) fail('付款更正命令不正确');
  const permission = { 'correction.request': 'financeApprovalRequest', 'correction.review': 'financeApprovalReview', 'correction.approve': 'financeApprovalApprove', 'correction.cancel': 'financeApprovalRequest', 'correction.execute': 'financeApprovalPay' }[command.type];
  if (!payload.users?.some(user => user.id === userId && user.status === '正常') || !permits(payload, userId, 'financeApprovalView') || !permits(payload, userId, permission)) throw Object.assign(new Error('无付款更正审批权限'), { status: 403 });
  const data = command.data;
  const keys = command.type === 'correction.request' ? ['eventId', 'eventVersion', 'amountMinor', 'reason', 'salaryAmounts']
    : ['correction.review', 'correction.approve'].includes(command.type) ? ['id', 'version', 'pass', 'note']
      : command.type === 'correction.cancel' ? ['id', 'version', 'note'] : ['id', 'version'];
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !keys.includes(key))) fail('付款更正字段不正确');
  if (command.type !== 'correction.execute' && Object.hasOwn(command, 'funds')) fail('更正审批阶段不能变动资金');
  const fingerprint = signature({ userId, command });
  const previous = payload.inventory?.operations?.[command.operationId];
  const existing = command.type === 'correction.request' ? null : payload.inventory?.financeApprovals?.find(item => item.id === data.id && paymentCorrectionTypes.includes(item.type));
  const eventId = command.type === 'correction.request' ? data.eventId : existing?.eventId;
  const sourceEvent = payload.funds?.events?.find(item => item.id === eventId);
  if (sourceEvent?.sourceType === 'payrollPayment') {
    const payrollRight = ['correction.review', 'correction.approve'].includes(command.type) ? 'payrollApprove'
      : command.type === 'correction.execute' ? 'payrollPay' : 'payrollEdit';
    if (!permits(payload, userId, payrollRight)) throw Object.assign(new Error('无工资更正操作权限'), { status: 403 });
  }
  originalPayment(payload, userId, eventId, !previous && command.type !== 'correction.cancel');
  if (previous) {
    if (previous.fingerprint !== fingerprint) fail('操作ID已用于不同请求');
    if (command.type === 'correction.execute') {
      if (!command.funds || !Array.isArray(command.funds.splits)) fail('请选择更正资金账户');
      for (const split of command.funds.splits) {
        requireFundsAccount(payload, userId, split.accountId, 'correct');
        requireFundsAccount(payload, userId, split.accountId, 'post');
      }
    }
    return { payload, result: structuredClone(previous.result), replay: true };
  }
  let next = structuredClone(payload);
  next.inventory = inventoryState(next).inventory;
  next.inventory.operations ||= {};
  next.inventory.financeApprovals ||= [];
  const now = new Date().toISOString();
  let result;
  if (command.type === 'correction.request') {
    const { event, targetId, payment } = originalPayment(payload, userId, data.eventId);
    if (event.version !== data.eventVersion) fail('原付款版本已变化');
    let salaryAmounts;
    if (event.sourceType === 'payrollPayment') {
      if (!data.salaryAmounts || typeof data.salaryAmounts !== 'object' || Array.isArray(data.salaryAmounts) || Object.keys(data.salaryAmounts).some(key => !salaryFields.includes(key))) fail('请按工资项目申请更正');
      const salary = calculateSalary(data.salaryAmounts);
      if (Math.round(salary.net * 100) !== data.amountMinor) fail('更正实发金额须与工资项目计算一致');
      salaryAmounts = Object.fromEntries(salaryFields.map(key => [key, salary[key]]));
    } else if (Object.hasOwn(data, 'salaryAmounts')) fail('非工资更正不能包含工资项目');
    if (!Number.isSafeInteger(data.amountMinor) || data.amountMinor <= 0 || data.amountMinor === event.amountMinor) fail('更正金额须为变化后的正整数分');
    if (typeof data.reason !== 'string' || !data.reason.trim() || data.reason.length > 500) fail('金额更正必须填写原因');
    if (next.inventory.financeApprovals.some(item => item.eventId === event.id && !['paid', 'cancelled', 'rejected'].includes(item.status))) fail('该付款已有待处理更正申请');
    result = { id: command.operationId, type: `${event.sourceType}.correct`, targetId, eventId: event.id, eventVersion: event.version, fingerprint: event.evidenceFingerprint, beforePayment: structuredClone(payment), data: { amount: String(data.amountMinor / 100), amountMinor: data.amountMinor, note: data.reason.trim(), ...(salaryAmounts ? { salaryAmounts } : {}) }, status: 'review', version: 1, createdBy: userId, createdAt: now, history: [] };
    next.inventory.financeApprovals.push(result);
  } else {
    result = next.inventory.financeApprovals.find(item => item.id === data.id && paymentCorrectionTypes.includes(item.type));
    if (!result || result.version !== data.version) fail('更正申请不存在或版本已变化');
    const note = data.note ?? '';
    if (typeof note !== 'string' || note.length > 500) fail('意见不能超过500字');
    if (command.type === 'correction.cancel') {
      if (result.createdBy !== userId || !['review', 'approve', 'approved'].includes(result.status)) fail('只能撤回自己尚未执行的更正');
      result.status = 'cancelled';
    } else if (['correction.review', 'correction.approve'].includes(command.type)) {
      if (result.status !== (command.type === 'correction.review' ? 'review' : 'approve') || [result.createdBy, result.reviewedBy].includes(userId)) fail('更正状态不正确或审批岗位未分离');
      if (typeof data.pass !== 'boolean' || !data.pass && !note.trim()) fail('请选择结果，驳回须填写原因');
      result.status = !data.pass ? 'rejected' : command.type === 'correction.review' ? 'approve' : 'approved';
      result[command.type === 'correction.review' ? 'reviewedBy' : 'approvedBy'] = userId;
    } else {
      if (result.status !== 'approved' || [result.createdBy, result.reviewedBy, result.approvedBy].includes(userId)) fail('更正未获批准或出纳岗位未分离');
      if (!command.funds || Object.keys(command.funds).some(key => !['version', 'splits'].includes(key))) fail('更正资金分配不正确');
      const context = originalPayment(next, userId, result.eventId);
      const { event, payment } = context;
      if (event.evidenceFingerprint !== result.fingerprint || signature(payment) !== signature(result.beforePayment)) fail('申请后原付款已变化');
      const target = result.data.amountMinor;
      changePaymentAmount(context, target, event.amountMinor, { userId, userName: next.users.find(user => user.id === userId)?.name, now, salaryAmounts: result.data.salaryAmounts });
      const evidence = previewFundsHistory(next, { includePosted: true }).pending.find(item => item.sourceType === event.sourceType && item.sourceId === event.sourceId);
      if (!evidence || evidence.issues.length) fail('更正后业务证据不完整');
      const executed = replaceFundsBusinessEvent(next, userId, { type: 'funds.event.replaceApproved', operationId: `payment-correction:${command.operationId}`, version: command.funds.version, eventId: event.id, eventVersion: result.eventVersion, reason: result.data.note, splits: command.funds.splits }, { type: event.sourceType, id: event.sourceId, direction: event.direction, amountMinor: target, occurredOn: event.occurredOn, method: event.method, allocations: context.fundsAllocations || [{ sourceId: event.sourceType === 'customerReceipt' ? payment.id : event.sourceId, amountMinor: target }], evidenceFingerprint: evidence.fingerprint });
      next = executed.payload;
      // Validate all effective evidence, including unrelated business, against the final ledger.
      protectReconciledFundsHistory(next, next);
      result = next.inventory.financeApprovals.find(item => item.id === result.id);
      result.status = 'paid';
      result.paidBy = userId;
      result.afterPayment = structuredClone(context.payment);
      result.correctionEventIds = executed.result.eventIds;
    }
    result.version++;
    result.history.push({ action: command.type, by: userId, at: now, note: note.trim(), status: result.status });
  }
  next.inventory.operations[command.operationId] = { fingerprint, result: structuredClone(result) };
  return { payload: next, result, replay: false };
}
