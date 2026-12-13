import { createHash } from 'node:crypto';
import { inventoryCommand } from './inventory.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';

// 日常费用付款不在此列：它与工资付款一样，登记只落业务明细，入账发生在资金核实环节
// （reconcileFundsHistory）。带 funds 提交会被 inventoryFundsCommand 的「尚不支持资金分配」挡下。
export const actualFundsTypes = ['refund.save', 'supplierRefund.save'];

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
  // 付款明细必须记住钱是从哪个账户出去的：核实环节拿明细上的 accountId 与核实账户比对。
  // 分摊明细由资金请求给出，账户在 postFundsEvent 里校验过登记权限；这里只把它带进业务命令。
  const business = { type: command.type, data: command.data, operationId: command.operationId, fundsAccountId: command.funds.splits?.[0]?.accountId };
  const executed = inventoryCommand(payload, userId, business);
  if (executed.replay && !actualFundsOperation(payload, command)) throw new Error('已有收付记录请通过历史资金核实');
  let sourceType, sourceId;
  if (command.type === 'dailyExpense.pay') {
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
