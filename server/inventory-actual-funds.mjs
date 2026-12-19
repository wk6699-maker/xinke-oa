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
  if (!['银行转账', '转账', '微信支付', '支付宝', '现金'].includes(command.data.method)) throw new Error('请选择实际收付方式');
  // 票 03：带 funds 的退款请求就是出纳执行落点（审批模块已删除，不再有「审批通过后才入账」的拒止）。
  // 分摊明细由资金请求给出，账户在 postFundsEvent 里校验过登记权限；这里只把它带进业务命令。
  const business = { type: command.type, data: command.data, operationId: command.operationId, fundsAccountId: command.funds.splits?.[0]?.accountId };
  const executed = inventoryCommand(payload, userId, business);
  // 票 03 之前只记业务、没记资金分录的退款属于历史待核实记录，交给历史迁移。
  if (executed.replay && !actualFundsOperation(payload, command)) throw new Error('该退款为历史待核实记录，暂不能重新登记入账');
  const sourceType = command.type === 'refund.save' ? 'customerRefund' : 'supplierRefund';
  const sourceId = `refund:${executed.result.id}`;
  // 票 03：退款账户在入账证据里是稳定事实。先写回业务记录再算指纹，否则
  // inventoryFundsCommand 入账后补写 accountId 会让已入账退款的指纹变样，
  // 下一笔退款保存时 protectReconciledFundsHistory 会把前一笔判成篡改。
  const accountId = command.funds.splits?.[0]?.accountId;
  if (typeof accountId === 'string' && accountId) executed.result.accountId = accountId;
  const evidence = previewFundsHistory(executed.payload, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === sourceType && item.sourceId === sourceId);
  if (!evidence || evidence.issues.length) throw new Error('实际收付证据不完整，未执行资金入账');
  const permissions = sourceType === 'supplierRefund' ? ['supplierReturnView', 'supplierRefundCreate', 'inventoryCost'] : ['customerRefunds', 'customerRefundCreate'];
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
