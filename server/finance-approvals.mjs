import { createHash } from 'node:crypto';
import { paymentCorrectionTypes } from './payment-correction-source.mjs';

export const approvalPermissions = ['financeApprovalView', 'financeApprovalRequest', 'financeApprovalReview', 'financeApprovalApprove', 'financeApprovalPay'];
export const approvalTargets = ['supplierPayment.add', 'refund.save', 'dailyExpense.pay'];
const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function financeApprovalView(payload, userId, permits) {
  if (!permits(payload, userId, 'financeApprovalView')) throw new Error('FORBIDDEN');
  return {
    enabled: Boolean(payload.inventory?.financeWorkflow?.enabled),
    permissions: approvalPermissions.filter(key => permits(payload, userId, key)),
    administrator: payload.users?.some(user => user.id === userId && user.role === '管理员' && user.status !== '停用'),
    userId,
    operators: (payload.users || []).map(user => ({ id: user.id, name: user.name || user.username })),
    requests: (payload.inventory?.financeApprovals || []).filter(item => item.type !== 'payrollPayment.correct' || permits(payload, userId, 'payroll')),
  };
}

// Validation and execution use the existing business command, never a second ledger implementation.
export function financeApprovalCommand(payload, userId, command, { permits, run }) {
  const require = key => { if (!permits(payload, userId, key)) throw new Error('FORBIDDEN'); };
  require('financeApprovalView');
  const next = structuredClone(payload);
  next.inventory ||= { operations: {} };
  next.inventory.operations ||= {};
  next.inventory.financeApprovals ||= [];
  const inventory = next.inventory;
  const data = command.data || {};
  if (typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 500) throw new Error('操作ID不正确');
  const fingerprint = signature({ userId, type: command.type, data });
  const permission = command.type === 'approval.review' ? 'financeApprovalReview'
    : command.type === 'approval.approve' ? 'financeApprovalApprove'
      : command.type === 'approval.pay' ? 'financeApprovalPay' : 'financeApprovalRequest';
  if (['approval.enable', 'approval.disable'].includes(command.type)) {
    if (!payload.users?.some(user => user.id === userId && user.role === '管理员' && user.status !== '停用')) throw new Error('FORBIDDEN');
  } else require(permission);
  const previous = inventory.operations[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  let result;
  if (['approval.enable', 'approval.disable'].includes(command.type)) {
    const enabled = command.type === 'approval.enable';
    if (Boolean(inventory.financeWorkflow?.enabled) === enabled) throw new Error(enabled ? '付款审批已启用' : '付款审批已关闭');
    if (!enabled && inventory.financeApprovals.some(item => !['rejected', 'cancelled', 'paid'].includes(item.status))) throw new Error('存在未完成的付款申请，请先完成、驳回或撤回后再关闭审批');
    const at = new Date().toISOString();
    const previous = inventory.financeWorkflow || {};
    inventory.financeWorkflow = { ...previous, enabled, [enabled ? 'enabledBy' : 'disabledBy']: userId, [enabled ? 'enabledAt' : 'disabledAt']: at, history: [...(previous.history || []), { enabled, by: userId, at }] };
    result = inventory.financeWorkflow;
  } else {
    if (!inventory.financeWorkflow?.enabled) throw new Error('请先由管理员启用付款审批');
    if (approvalTargets.includes(command.type)) {
      run(payload, userId, command);
      const targetId = command.type === 'refund.save' ? data.sourceId : data.id;
      if (!targetId) throw new Error('请选择具体业务单据');
      if (inventory.financeApprovals.some(item => item.targetId === targetId && !['rejected', 'cancelled', 'paid'].includes(item.status))) throw new Error('该单据已有待处理付款申请，请先完成或撤回');
      result = { id: command.operationId, targetId, type: command.type, data: structuredClone(data), status: 'review', version: 1, createdBy: userId, createdAt: new Date().toISOString(), history: [] };
      inventory.financeApprovals.push(result);
    } else {
      result = inventory.financeApprovals.find(item => item.id === data.id);
      if (!result || result.version !== data.version) throw new Error('申请不存在或版本已变化，请刷新');
      if (paymentCorrectionTypes.includes(result.type)) throw new Error('付款更正须通过专用更正审批处理');
      const note = String(data.note || '').trim();
      if (note.length > 500) throw new Error('意见不能超过500字');
      if (command.type === 'approval.cancel') {
        if (result.createdBy !== userId || !['review', 'approve', 'approved'].includes(result.status)) throw new Error('只能撤回自己尚未付款的申请');
        result.status = 'cancelled';
      } else if (command.type === 'approval.review' || command.type === 'approval.approve') {
        if (result.status !== (command.type === 'approval.review' ? 'review' : 'approve')) throw new Error('申请状态不允许此操作');
        if ([result.createdBy, result.reviewedBy].includes(userId)) throw new Error('申请、审核、审批须由不同操作员处理');
        if (typeof data.pass !== 'boolean') throw new Error('请选择审核结果');
        if (!data.pass && !note) throw new Error('驳回时必须填写原因');
        result.status = !data.pass ? 'rejected' : command.type === 'approval.review' ? 'approve' : 'approved';
        result[command.type === 'approval.review' ? 'reviewedBy' : 'approvedBy'] = userId;
      } else if (command.type === 'approval.pay') {
        if (result.status !== 'approved') throw new Error('仅审批通过的申请可以登记付款');
        if ([result.createdBy, result.reviewedBy, result.approvedBy].includes(userId)) throw new Error('出纳须与申请、审核、审批操作员分离');
        if (Object.hasOwn(data, 'amount') || Object.hasOwn(data, 'amountMinor')) throw new Error('执行付款不能修改审批金额，金额更正须重新审批');
        const paymentData = { ...result.data, date: data.date, method: data.method, attachments: data.attachments };
        if (!Array.isArray(paymentData.attachments) || !paymentData.attachments.length) throw new Error('请上传付款凭证');
        if (result.type !== 'dailyExpense.pay') {
          const document = payload.inventory.documents.find(item => item.id === result.targetId);
          if (!document || document.status !== 'confirmed') throw new Error('原业务单据已失效');
          if (result.type === 'supplierPayment.add') paymentData.version = document.version;
        }
        const executed = run(next, userId, { type: result.type, data: paymentData, operationId: `approval-payment-${result.id}` });
        Object.assign(next, executed.payload);
        result = next.inventory.financeApprovals.find(item => item.id === result.id);
        result.status = 'paid'; result.paidBy = userId; result.paymentResultId = executed.result.id;
        result.payment = { date: data.date, method: data.method, attachments: structuredClone(data.attachments) };
      } else throw new Error('不支持的审批操作');
      result.version++;
      result.history.push({ action: command.type, by: userId, at: new Date().toISOString(), note, status: result.status });
    }
  }
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result };
}
