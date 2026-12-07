import { createHash } from 'node:crypto';
import { permits } from './inventory.mjs';
import { fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';

export function changeSalePaymentAccount(payload, userId, command) {
  for (const permission of ['inventory', 'inventoryDispatchView', 'paymentEdit', 'clients']) {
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
  const document = next.inventory?.documents.find(item => item.id === data.id && item.kind === 'dispatch' && item.mode === 'sale' && item.status === 'confirmed');
  if (!document) throw new Error('已确认的独立销售单不存在');
  if (document.version !== data.version) throw new Error('单据已更新，请刷新后重试');
  const line = document.lines.find(item => item.id === data.lineId && item.paymentStatus === 'paid');
  const payments = (next.payments || []).filter(item => item.sourceId === document.id && item.sourceLineId === line?.id && item.clientId === document.clientId && item.docId === document.feeDocId);
  if (!line || payments.length !== 1 || !(payments[0].amount > 0)) throw new Error('关联销售回款不存在或不唯一，请核实');
  const payment = payments[0];
  const review = payload.funds?.receiptReviews?.[payment.id];
  if (review?.status === 'verified' || payload.funds?.events?.some(event => event.sourceType === 'customerReceipt' && event.sourceId === `payment:${payment.id}`)) throw new Error('已核实入账的回款不能修改支付方式');
  if ((review?.version || 0) !== data.reviewVersion) throw new Error('回款审核状态已更新，请刷新后重试');
  const account = requireFundsAccount(payload, userId, data.accountId, 'post');
  const method = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' }[account.kind];
  if (!method) throw new Error('不支持的账户类型');
  const at = new Date().toISOString();
  payment.method = method;
  payment.updatedBy = userId;
  payment.updatedAt = at;
  line.paymentMethod = method;
  line.paymentAccountId = account.id;
  document.version++;
  document.updatedBy = userId;
  document.updatedAt = at;
  next.funds = structuredClone(fundsAccountState(payload));
  next.funds.receiptReviews = { ...next.funds.receiptReviews, [payment.id]: { status: 'pending', version: (review?.version || 0) + 1, accountId: account.id, submittedBy: userId, submittedAt: at, history: [...(review?.history || []), { action: 'submitted', actorId: userId, at, previousAccountId: review?.accountId || '', accountId: account.id }] } };
  next.funds.version++;
  const result = { id: document.id };
  next.inventory.operations ||= {};
  next.inventory.operations[command.operationId] = { fingerprint, result };
  return { payload: next, result };
}
