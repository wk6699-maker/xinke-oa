import { createHash } from 'node:crypto';
import { inventoryCommand } from './inventory.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';

// 票 03：付款审批模块已删除（bd37165）。带 funds 的供应商付款请求就是出纳执行落点：
// 登记业务记录与资金分录在同一个 CAS 响应里提交；不带 funds 的请求仍走原申请链路，不动资金。
export function paySupplierWithFunds(payload, userId, command) {
  if (!command || command.type !== 'supplierPayment.add' || !command.data ||
      typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180 ||
      Object.keys(command).some(key => !['type', 'data', 'operationId', 'funds'].includes(key)) ||
      !command.funds || typeof command.funds !== 'object' || Array.isArray(command.funds) ||
      Object.keys(command.funds).some(key => !['version', 'splits'].includes(key))) {
    throw new Error('采购付款资金请求不正确');
  }
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(command.data?.method)) throw new Error('请选择实际付款方式');
  const sourceId = `purchase:${command.data.id}:${command.operationId}`;
  const posted = (payload.funds?.events || []).some(event => event.sourceType === 'supplierPayment' && event.sourceId === sourceId);
  const existing = (payload.inventory?.documents || []).find(doc => doc.id === command.data.id)?.supplierPayments?.find(payment => payment.id === command.operationId);
  if (posted && !existing) throw new Error('已入账付款来源缺失');
  // 票 03 之前留下的待核实付款（含 fundsSubmission）不在这里补记，交给历史迁移。
  if (existing && !posted) throw new Error('该付款为历史待核实记录，暂不能重新登记入账');
  const business = { type: command.type, operationId: command.operationId, data: command.data };
  const executed = inventoryCommand(payload, userId, business);
  const evidence = previewFundsHistory(executed.payload, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === 'supplierPayment' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) throw new Error('采购付款证据不完整，未执行资金入账');
  // Preserve exact replay compatibility for payments posted before manual review was required.
  const legacyRequestFingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex');
  const result = postFundsEvent(executed.payload, userId, {
    type: 'funds.post', operationId: `supplier-payment:${command.operationId}`, version: command.funds.version, sourceVersion: 1, splits: command.funds.splits,
  }, {
    type: 'supplierPayment', id: sourceId, version: 1, direction: 'out', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: evidence.method, permissions: ['supplierPurchaseView', 'supplierPaymentCreate', 'inventoryCost'],
    allocations: [{ sourceId: command.operationId, amountMinor: evidence.amountMinor }], evidenceFingerprint: evidence.fingerprint, requestFingerprint: legacyRequestFingerprint,
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return { ...executed, payload: result.payload, replay: result.replay };
}
