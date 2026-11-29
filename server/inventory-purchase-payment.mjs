import { createHash } from 'node:crypto';
import { permits } from './inventory.mjs';
import { requireFundsAccount } from './funds-accounts.mjs';

export function changePurchasePaymentAccount(payload, userId, command) {
  for (const permission of ['inventory', 'inventoryPurchaseView', 'inventoryCost', 'supplierPaymentCreate']) {
    if (!permits(payload, userId, permission)) throw new Error('FORBIDDEN');
  }
  const data = command.data || {};
  if (!command.operationId) throw new Error('缺少操作ID');
  const fingerprint = createHash('sha256').update(JSON.stringify({ userId, type: command.type, data })).digest('hex');
  const previous = payload.inventory?.operations?.[command.operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { payload, result: previous.result, replay: true };
  }
  const next = structuredClone(payload);
  const document = next.inventory?.documents.find(item => item.id === data.id && item.kind === 'purchase' && item.status === 'confirmed');
  if (!document) throw new Error('已确认的采购入库单不存在');
  if (document.version !== data.version) throw new Error('单据已更新，请刷新后重试');
  const line = document.lines.find(item => item.id === data.lineId);
  if (!line || !data.lineId) throw new Error('采购商品明细不存在');
  if (payload.funds?.events?.some(event => event.sourceType === 'supplierPayment' && (event.sourceId === `summary:${document.id}` || event.sourceId.startsWith(`purchase:${document.id}:`)))) throw new Error('已核实入账的付款不能修改付款账户');
  const account = requireFundsAccount(payload, userId, data.accountId, 'post');
  const method = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind];
  if (!method) throw new Error('不支持的账户类型');
  const at = new Date().toISOString();
  document.paymentAccountHistory ||= [];
  document.paymentAccountHistory.push({ lineId: line.id, previousAccountId: line.paymentAccountId || '', accountId: account.id, actorId: userId, at });
  line.paymentAccountId = account.id;
  line.paymentMethod = method;
  for (const payment of document.supplierPayments || []) {
    if (payment.sourceLineId !== line.id) continue;
    payment.accountId = account.id;
    payment.method = method;
  }
  document.version++;
  document.updatedBy = userId;
  document.updatedAt = at;
  const result = { id: document.id };
  next.inventory.operations ||= {};
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result };
}
