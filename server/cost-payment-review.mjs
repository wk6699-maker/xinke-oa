import { isDeepStrictEqual } from 'node:util';
import { activeFundsEvent } from './funds-history.mjs';
import { permits } from './inventory.mjs';
import { eventAccountIds } from './funds-correction.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;

// 票 03：成本付款登记即入账。旧核实字段只作为历史数据保留读取，不再有核实/驳回/
// 撤销核实动作（相关动作入口已从资金历史模块与资金路由移除，属票 05 的彻底下线）。
export function costPaymentReviewView(payload, id) {
  const review = own(payload.funds?.costPaymentReviews, id);
  const posted = Boolean(activeFundsEvent(payload, 'costPayment', `cost:${id}`));
  // 历史 pending/verified/rejected 字段原样保留只读（迁移归票 05）；新入账的付款没有
  // 核实记录，投影为已入账状态供来源页展示。
  return review ? { status: review.status, version: review.version, accountId: review.accountId, rejectionReason: review.rejectionReason || '' }
    : posted ? { status: 'verified', version: 0, accountId: eventAccountIds(payload, activeFundsEvent(payload, 'costPayment', `cost:${id}`))[0] || '', rejectionReason: '' } : undefined;
}

// 与 publicPayload 一致：没有成本查看权限的用户拿到的 costs 是空数组，
// 这些成本记录本就不可能被前端原样带回，交给 protectInventorySync 补回。
const costVisible = (current, userId) => !current.inventory || ['cost', 'clientProfitAnalysis', 'inventoryCost', 'costPaymentStatistics'].some(permission => permits(current, userId, permission));

// 历史待核实/已驳回的付款仍受整包保存保护；新入账付款由 protectReconciledFundsHistory 保护。
export function protectCostPaymentReviews(current, next, userId) {
  next.costs = (next.costs || []).map(cost => ({ ...cost, ...(cost.paymentRecords ? { paymentRecords: cost.paymentRecords.map(({ paymentReview, ...payment }) => payment) } : {}) }));
  if (!costVisible(current, userId)) return;
  for (const cost of current.costs || []) {
    if (!cost.paymentRecords?.some(payment => own(current.funds?.costPaymentReviews, payment.id))) continue;
    const candidate = next.costs.find(item => item.id === cost.id);
    if (!candidate || ['amount', 'supplier', 'docId', 'clientId', 'paymentStatus', 'paymentRecords'].some(key => !isDeepStrictEqual(candidate[key], cost[key]))) fail('已提交核实的成本付款请通过修改付款重新提交，不能直接修改或删除');
  }
}
