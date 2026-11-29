import { createHash } from 'node:crypto';
import { inventoryCommand } from './inventory.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { submitSupplierPaymentFunds } from './supplier-payment-funds.mjs';

export const actualFundsTypes = ['approval.pay', 'refund.save', 'supplierRefund.save', 'dailyExpense.pay'];

export function actualFundsOperation(payload, command) {
  return payload.funds?.operations?.[`inventory-actual:${command.operationId}`];
}

// Business facts are rebuilt after validation; neither amounts nor source IDs come from funds input.
export function inventoryActualFunds(payload, userId, command) {
  if (!actualFundsTypes.includes(command.type) || !command.data ||
      typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180 ||
      Object.keys(command).some(key => !['type', 'data', 'operationId', 'funds'].includes(key)) ||
      !command.funds || typeof command.funds !== 'object' || Array.isArray(command.funds) ||
      Object.keys(command.funds).some(key => !['version', 'splits'].includes(key))) throw new Error('实际收付资金请求不正确');
  if (command.type === 'refund.save' && payload.inventory?.financeWorkflow?.enabled) throw new Error('审批退款须在实际付款环节入账');
  if (command.type === 'dailyExpense.pay' && payload.inventory?.financeWorkflow?.enabled) throw new Error('日常费用须在审批后的实际付款环节入账');
  if (!['银行转账', '转账', '微信支付', '支付宝', '现金'].includes(command.data.method)) throw new Error('请选择实际收付方式');
  const business = { type: command.type, data: command.data, operationId: command.operationId };
  const executed = inventoryCommand(payload, userId, business);
  if (command.type === 'approval.pay' && executed.result.type === 'supplierPayment.add' && !actualFundsOperation(payload, command)) {
    return submitSupplierPaymentFunds(payload, userId, command, executed, executed.result.targetId, `approval-payment-${executed.result.id}`);
  }
  if (executed.replay && !actualFundsOperation(payload, command)) throw new Error('已有收付记录请通过历史资金核实');
  let sourceType, sourceId;
  if (command.type === 'approval.pay') {
    const approval = executed.result;
    if (approval.type === 'supplierPayment.add') {
      sourceType = 'supplierPayment';
      sourceId = `purchase:${approval.targetId}:approval-payment-${approval.id}`;
    } else if (approval.type === 'refund.save') {
      sourceType = 'customerRefund';
      sourceId = `refund:${approval.paymentResultId}`;
    } else if (approval.type === 'dailyExpense.pay') {
      sourceType = 'dailyExpensePayment';
      sourceId = `expense:${approval.targetId}:${approval.paymentResultId}`;
    } else throw new Error('不支持的审批资金来源');
  } else if (command.type === 'dailyExpense.pay') {
    sourceType = 'dailyExpensePayment';
    sourceId = `expense:${command.data.id}:${executed.result.id}`;
  } else {
    sourceType = command.type === 'refund.save' ? 'customerRefund' : 'supplierRefund';
    sourceId = `refund:${executed.result.id}`;
  }
  const evidence = previewFundsHistory(executed.payload, { includePosted: true }).pending.find(item => item.sourceType === sourceType && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) throw new Error('实际收付证据不完整，未执行资金入账');
  const permissions = sourceType === 'dailyExpensePayment' ? ['dailyExpenses', 'dailyExpensePay'] : sourceType === 'supplierPayment' ? ['supplierPurchaseView', 'supplierPaymentCreate', 'inventoryCost']
    : sourceType === 'supplierRefund' ? ['supplierReturnView', 'supplierRefundCreate', 'inventoryCost']
      : ['customerRefunds', 'customerRefundCreate'];
  if (command.type === 'approval.pay') permissions.push('financeApprovalView', 'financeApprovalPay');
  // Replay must use the original posting evidence, not display numbers assigned
  // during persistence. The command boundary still validates current evidence.
  const evidenceFingerprint = executed.replay
    ? payload.funds?.events?.find(event => event.sourceType === sourceType && event.sourceId === sourceId)?.evidenceFingerprint ?? evidence.fingerprint
    : evidence.fingerprint;
  const result = postFundsEvent(executed.payload, userId, {
    type: 'funds.post', operationId: `inventory-actual:${command.operationId}`, version: command.funds.version, sourceVersion: 1, splits: command.funds.splits,
  }, {
    type: sourceType, id: sourceId, version: 1, direction: sourceType === 'supplierRefund' ? 'in' : 'out',
    amountMinor: evidence.amountMinor, occurredOn: evidence.occurredOn, method: evidence.method,
    permissions, allocations: [{ sourceId, amountMinor: evidence.amountMinor }], evidenceFingerprint,
    requestFingerprint: createHash('sha256').update(JSON.stringify(command)).digest('hex'),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return { ...executed, payload: result.payload, replay: result.replay };
}
