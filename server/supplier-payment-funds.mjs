import { createHash } from 'node:crypto';
import { inventoryCommand } from './inventory.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';

export function submitSupplierPaymentFunds(payload, userId, command, executed, documentId, paymentId) {
  const payment = executed.payload.inventory.documents.find(document => document.id === documentId)?.supplierPayments?.find(item => item.id === paymentId);
  if (!payment) throw new Error('采购付款来源不存在');
  const requestFingerprint = createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');
  if (executed.replay && payment.fundsSubmission?.fingerprint !== requestFingerprint) throw new Error('付款操作ID已用于不同资金请求');
  const state = fundsAccountState(payload);
  if (!executed.replay && (command.funds.version !== state.version || state.version === Number.MAX_SAFE_INTEGER)) throw new Error('资金版本已变化或达到上限');
  const splits = command.funds.splits;
  if (!Array.isArray(splits) || !splits.length || splits.some(split => !split || typeof split.accountId !== 'string' || !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0) || new Set(splits.map(split => split.accountId)).size !== splits.length) throw new Error('账户分配不正确或重复');
  if (splits.reduce((sum, split) => sum + BigInt(split.amountMinor), 0n) !== BigInt(Math.round(payment.amount * 100))) throw new Error('账户分配金额与实际付款总额不一致');
  for (const split of splits) {
    const account = requireFundsAccount(payload, userId, split.accountId, 'post');
    if ({ bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind] !== payment.method) throw new Error('付款账户与支付方式不一致');
    if (payment.date < account.openingDate) throw new Error('付款日期不能早于账户期初日期');
  }
  if (!executed.replay) {
    // Registration records payment evidence only; reconciliation owns ledger posting.
    payment.fundsSubmission = { fingerprint: requestFingerprint, splits: structuredClone(splits) };
    if (splits.length === 1) payment.accountId = splits[0].accountId;
    executed.payload.funds = { ...structuredClone(state), version: state.version + 1 };
  }
  return executed;
}

// The caller must commit the returned business and ledger state together.
export function paySupplierWithFunds(payload, userId, command) {
  if (!command || command.type !== 'supplierPayment.add' || !command.data ||
      typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180 ||
      Object.keys(command).some(key => !['type', 'data', 'operationId', 'funds'].includes(key)) ||
      !command.funds || typeof command.funds !== 'object' || Array.isArray(command.funds) ||
      Object.keys(command.funds).some(key => !['version', 'splits'].includes(key))) {
    throw new Error('采购付款资金请求不正确');
  }
  if (payload.inventory?.financeWorkflow?.enabled) throw new Error('审批付款须在实际付款环节入账');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(command.data?.method)) throw new Error('请选择实际付款方式');
  const sourceId = `purchase:${command.data.id}:${command.operationId}`;
  const posted = (payload.funds?.events || []).some(event => event.sourceType === 'supplierPayment' && event.sourceId === sourceId);
  const existing = (payload.inventory?.documents || []).find(doc => doc.id === command.data.id)?.supplierPayments?.find(payment => payment.id === command.operationId);
  if (posted && !existing) throw new Error('已入账付款来源缺失，请先核实');
  if (!existing || existing.fundsSubmission) {
    const executed = inventoryCommand(payload, userId, { type: command.type, operationId: command.operationId, data: command.data });
    return submitSupplierPaymentFunds(payload, userId, command, executed, command.data.id, command.operationId);
  }
  if (existing && !posted) throw new Error('已有付款记录请通过历史资金核实');
  const business = { type: command.type, operationId: command.operationId, data: command.data };
  const executed = inventoryCommand(payload, userId, business);
  const evidence = previewFundsHistory(executed.payload, { includePosted: true }).pending.find(item => item.sourceType === 'supplierPayment' && item.sourceId === sourceId);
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
