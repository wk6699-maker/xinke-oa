import { createHash } from 'node:crypto';
import { payCustomerCosts } from './cost-payments.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { previewFundsHistory, activeFundsEvent } from './funds-history.mjs';

const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Return one candidate payload; the caller must CAS business and ledger together.
export function payCustomerCostsWithFunds(payload, userId, command, requirePermission) {
  requirePermission(payload, userId, [command.action === 'edit' ? 'costPaymentEdit' : command.action === 'delete' ? 'costPaymentDelete' : 'costPaymentCreate']);
  const paymentId = command.action ? command.paymentId : command.operationId;
  const sourceId = `cost:${paymentId}`;
  const posted = activeFundsEvent(payload, 'costPayment', sourceId);
  if (posted && command.action) fail('已入账付款不可直接修改或删除，请使用受控更正');
  if (posted && !command.funds) fail('已入账付款须使用原资金请求重试');
  if (command.funds && command.action) fail('历史付款修改不能作为新增资金支出，请使用历史核实或受控更正');
  const existing = (payload.costs || []).some(cost => cost.paymentRecords?.some(record => record.id === paymentId));
  if (command.funds && existing && !posted) fail('已有付款记录请通过历史资金核实，不能作为新增付款入账');
  const executed = payCustomerCosts(payload, userId, command, requirePermission);
  if (!command.funds) return executed;
  const { funds } = command;
  if (!funds || typeof funds !== 'object' || Array.isArray(funds) || Object.keys(funds).some(key => !['version', 'method', 'splits'].includes(key))) fail('付款资金分配格式不正确');
  if (!['银行转账', '微信支付', '支付宝', '现金'].includes(funds.method)) fail('请选择实际付款方式，抵账不登记现金支出');
  if (command.amount !== undefined && (!Number.isSafeInteger(Math.round(command.amount * 100)) || Math.abs(command.amount * 100 - Math.round(command.amount * 100)) > 0.000001)) fail('付款金额只允许两位小数');
  let next = executed.payload;
  if (!executed.replay) {
    next = { ...next, costs: next.costs.map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(record => record.id === paymentId ? { ...record, method: funds.method } : record) } : {}) })) };
  }
  const evidence = previewFundsHistory(next, { includePosted: true }).pending.find(item => item.sourceType === 'costPayment' && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) fail('付款分摊证据不完整，未执行资金入账');
  const allocations = next.costs.flatMap(cost => (cost.paymentRecords || []).filter(record => record.id === paymentId).map(record => ({ sourceId: cost.id, amountMinor: Math.round(record.amount * 100) })));
  const result = postFundsEvent(next, userId, {
    type: 'funds.post', operationId: `cost-payment:${paymentId}`, version: funds.version, sourceVersion: 1, splits: funds.splits,
  }, {
    type: 'costPayment', id: sourceId, version: 1, direction: 'out', amountMinor: evidence.amountMinor,
    occurredOn: evidence.occurredOn, method: funds.method, permissions: ['costPaymentCreate'], allocations,
    evidenceFingerprint: evidence.fingerprint, requestFingerprint: fingerprint(command),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return { ...executed, payload: result.payload, replay: result.replay, costs: result.payload.costs.filter(cost => allocations.some(item => item.sourceId === cost.id)) };
}
