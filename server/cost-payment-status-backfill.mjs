// 票 22：历史手工成本补 paymentStatus。
//
// 早期录入的手工成本没有 paymentStatus 字段：costPaymentStatus 返回 undefined，
// 「登记成本付款」（要求 unpaid）与「查看记录」（要求 paid）都不显示，操作列为空。
// 服务启动时一次性把这类记录补成 unpaid：
//   - 只动「手工成本」：有 id、没有 sourceId（库存结算成本由 sourceId 派生状态，不写）；
//   - 只动完全没有 paymentStatus 的记录；已有 paid/unpaid 的记录原样保留；
//   - 已有 paymentRecords 的记录说明已有付款痕迹，不动（其状态由付款记录决定）；
//   - 缺 supplier 的记录同样补 unpaid，但「登记成本付款」还需要上下游（需人工补录上下游）。
// 迁移只跑一次：完成后 payload.costPaymentStatusBackfill.version 落成 1，重启不再重复。
export const COST_PAYMENT_STATUS_BACKFILL_VERSION = 1;

export function backfillCostPaymentStatus(payload) {
  const costs = payload?.costs;
  if (!Array.isArray(costs) || !costs.length) return { payload, changed: false };
  if (payload?.costPaymentStatusBackfill?.version === COST_PAYMENT_STATUS_BACKFILL_VERSION) return { payload, changed: false };
  let changed = false;
  const filled = [];
  const nextCosts = costs.map(cost => {
    if (!cost || typeof cost !== 'object' || !cost.id || cost.sourceId) return cost;
    if (cost.paymentStatus !== undefined) return cost;
    if (Array.isArray(cost.paymentRecords) && cost.paymentRecords.length) return cost;
    changed = true;
    filled.push(cost.id);
    return { ...cost, paymentStatus: 'unpaid' };
  });
  const next = { ...payload, costs: nextCosts, costPaymentStatusBackfill: { version: COST_PAYMENT_STATUS_BACKFILL_VERSION, at: new Date().toISOString(), filled } };
  return { payload: next, changed };
}
