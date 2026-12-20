import { createHash } from 'node:crypto';
import { inventoryCommand } from './inventory.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { voidSourceFunds } from './funds-correction.mjs';
import { fundsAccountState } from './funds-accounts.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';

// 票 06：退款类来源（客户退款、供应商退款）的登记、修改与删除都走实际收付落点。
// 修改先作废原资金痕迹再按新值补记；删除只作废不补记；两者都不改动资金账的历史条目本身。
export const actualFundsTypes = ['refund.save', 'refund.edit', 'refund.delete', 'supplierRefund.save', 'supplierRefund.edit', 'supplierRefund.delete'];
export const actualFundsCorrectionTypes = ['refund.edit', 'refund.delete', 'supplierRefund.edit', 'supplierRefund.delete'];

export function actualFundsOperation(payload, command) {
  return payload.funds?.operations?.[`inventory-actual:${command.operationId}`];
}

// Business facts are rebuilt after validation; neither amounts nor source IDs come from funds input.
export function inventoryActualFunds(payload, userId, command) {
  if (!actualFundsTypes.includes(command.type) || !command.data ||
      typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180 ||
      Object.keys(command).some(key => !['type', 'data', 'operationId', 'funds'].includes(key)) ||
      (!command.funds && !actualFundsCorrectionTypes.includes(command.type)) ||
      (command.funds && (typeof command.funds !== 'object' || Array.isArray(command.funds) ||
        Object.keys(command.funds).some(key => !['version', 'splits'].includes(key)))) ||
      (command.funds && !Array.isArray(command.funds.splits))) throw new Error('实际收付资金请求不正确');
  const deleting = command.type.endsWith('.delete');
  const editing = command.type.endsWith('.edit');
  const supplier = command.type.startsWith('supplierRefund');
  const sourceType = supplier ? 'supplierRefund' : 'customerRefund';
  const refundId = supplier ? command.data.refundId : command.data.id;
  const sourceId = deleting || editing ? `refund:${refundId}` : null;
  if (deleting || editing) {
    if (typeof refundId !== 'string' || !refundId) throw new Error('退款记录不存在或已撤销');
    const previous = actualFundsOperation(payload, command);
    if (previous) {
      const replayed = inventoryCommand(payload, userId, { type: command.type, data: command.data, operationId: command.operationId });
      if (!replayed.replay) throw new Error('退款资金操作已执行，业务请求不一致');
      return replayed;
    }
  }
  if (!deleting && !['银行转账', '转账', '微信支付', '支付宝', '现金'].includes(command.data.method)) throw new Error('请选择实际收付方式');
  // 票 03：带 funds 的退款请求就是出纳执行落点（审批模块已删除，不再有「审批通过后才入账」的拒止）。
  // 分摊明细由资金请求给出，账户在 postFundsEvent 里校验过登记权限；这里只把它带进业务命令。
  let base = payload;
  if (sourceId) {
    base = structuredClone(payload);
    voidSourceFunds(base, userId, {
      sourceType, sourceId,
      reason: deleting ? '删除已入账退款' : '修改已入账退款',
    });
  }
  const previousEvent = (deleting || editing) ? activeFundsEvent(payload, sourceType, sourceId) : null;
  const accountId = command.funds?.splits?.[0]?.accountId || previousEvent?.splits?.[0]?.accountId;
  const business = { type: command.type, data: command.data, operationId: command.operationId, fundsAccountId: accountId };
  const executed = inventoryCommand(base, userId, business);
  if (deleting) return { ...executed, payload: executed.payload, result: executed.result, replay: false, actualFunds: true };
  // 票 03 之前只记业务、没记资金分录的退款属于历史待核实记录，交给历史迁移。
  if (!editing && executed.replay && !actualFundsOperation(payload, command)) throw new Error('该退款为历史待核实记录，暂不能重新登记入账');
  const resolvedSourceId = sourceId || `refund:${executed.result.id}`;
  const resolvedRefundId = sourceId ? refundId : executed.result.id;
  // 票 03：退款账户在入账证据里是稳定事实。先写回业务记录再算指纹，否则
  // inventoryFundsCommand 入账后补写 accountId 会让已入账退款的指纹变样，
  // 下一笔退款保存时 protectReconciledFundsHistory 会把前一笔判成篡改。
  if (typeof accountId === 'string' && accountId) {
    const refund = (executed.payload.inventory?.refunds || []).find(item => item.id === resolvedRefundId);
    if (refund) refund.accountId = accountId;
    else executed.result.accountId = accountId;
  }
  const evidence = previewFundsHistory(executed.payload, { includePosted: true, omitRecordNumbers: true }).pending.find(item => item.sourceType === sourceType && item.sourceId === resolvedSourceId);
  if (!evidence || evidence.issues.length) throw new Error('实际收付证据不完整，未执行资金入账');
  const permissions = supplier
    ? (editing ? ['supplierReturnView', 'supplierRefundCreate', 'inventoryCost'] : ['supplierReturnView', 'supplierRefundCreate', 'inventoryCost'])
    : (editing ? ['customerRefunds', 'customerRefundEdit'] : ['customerRefunds', 'customerRefundCreate']);
  // Replay must use the original posting evidence, not display numbers assigned
  // during persistence. The command boundary still validates current evidence.
  const evidenceFingerprint = executed.replay
    ? payload.funds?.events?.find(event => event.sourceType === sourceType && event.sourceId === resolvedSourceId)?.evidenceFingerprint ?? evidence.fingerprint
    : evidence.fingerprint;
  const version = editing ? 2 : 1;
  // 修改已入账退款时若表单没带账户，沿用它原来入账的账户与新的退款金额。
  const splits = command.funds?.splits ?? [{ accountId, amountMinor: evidence.amountMinor }];
  const fundsVersion = command.funds?.version ?? fundsAccountState(executed.payload).version;
  const result = postFundsEvent(executed.payload, userId, {
    type: 'funds.post', operationId: `inventory-actual:${command.operationId}`, version: fundsVersion, sourceVersion: version, splits,
  }, {
    type: sourceType, id: resolvedSourceId, version, direction: sourceType === 'supplierRefund' ? 'in' : 'out',
    amountMinor: evidence.amountMinor, occurredOn: evidence.occurredOn, method: evidence.method,
    permissions, allocations: [{ sourceId: resolvedSourceId, amountMinor: evidence.amountMinor }], evidenceFingerprint,
    requestFingerprint: createHash('sha256').update(JSON.stringify(command)).digest('hex'),
  });
  if (!result.replay) result.payload.funds.events.at(-1).evidenceFingerprint = evidence.fingerprint;
  return { ...executed, payload: result.payload, replay: result.replay };
}
