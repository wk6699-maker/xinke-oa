import { jsonEqual } from './json-compare.mjs';
import { permits } from './inventory.mjs';

const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const own = (object, key) => Object.hasOwn(object || {}, key) ? object[key] : undefined;

// 票 03：客户收款登记即入账。这里的 pending/rejected/verified 字段只作为历史数据
// 保留读取（票 05 才做历史迁移与下屏），不再有提交核实、驳回、删除驳回回款的动作。
export function receiptReviewView(payload, paymentId) {
  const review = own(payload.funds?.receiptReviews, paymentId);
  return review ? { status: review.status, version: review.version, accountId: review.accountId, rejectionReason: review.rejectionReason || '' } : undefined;
}

// 当前用户能看到的回款：与 publicPayload 的隐藏规则保持一致。看不到的条目
// 不可能被前端原样带回，交给 protectInventorySync 用服务端原值补回即可，
// 在这里要求它们必须出现只会把每一次整包保存都判成篡改。
function visiblePaymentIds(current, userId) {
  const hidden = new Set();
  if (!current.inventory || permits(current, userId, 'inventorySalePrice')) return hidden;
  const hiddenDocs = new Set((current.records || []).filter(item => item.sourceId).map(item => item.docId));
  for (const payment of current.payments || []) if (hiddenDocs.has(payment.docId)) hidden.add(payment.id);
  return hidden;
}

export function protectReceiptReviews(current, next, userId) {
  next.payments = (next.payments || []).map(({ receiptReview, ...payment }) => payment);
  if (next.payments.some(payment => own(current.funds?.receiptReviews, payment.id)?.status === 'deleted')) fail('回款已删除，请刷新后重试');
  const hidden = visiblePaymentIds(current, userId);
  for (const payment of current.payments || []) {
    if (hidden.has(payment.id)) continue;
    if (!receiptReviewView(current, payment.id)) continue;
    const candidate = next.payments.find(item => item.id === payment.id);
    if (!candidate && receiptReviewView(current, payment.id)?.status === 'rejected' && !current.funds?.events?.some(event => event.sourceType === 'customerReceipt' && event.sourceId === `payment:${payment.id}`)) continue;
    // 按 JSON 语义深比较，不能用 JSON.stringify 直接比：它把键顺序也算进相等性，
    // 前端重建一遍对象（值全同、键序不同）就会被判成篡改，整包保存全被拒。
    if (!jsonEqual(candidate, payment)) fail('待核实回款请通过修改回款重新提交，不能直接修改或删除');
  }
}
