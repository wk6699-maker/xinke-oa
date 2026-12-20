// 票 05：资金核实下线后的一次性历史迁移。
//
// 票 03/04 之后新登记的收付都是「登记即入账」（有资金事件）。此前留在「待核实」的
// 历史记录没有事件，也没有任何人再去核实它们——核实入口已经下线。这里在服务启动时
// 一次性把它们接回新模型：
//   - 已选账户、证据完整的待核实记录 → 按原核实规则自动补记入账（补记为已入账）；
//   - 未选账户或证据不全的 → 标「待补录」（funds.historyBackfill.pending），不出分录、不动余额，
//     用户在来源页修改保存后按登记即入账；
//   - 历史已驳回（含已核实）的记录 → 原样保留，不自动入账。
//
// 迁移只跑一次：完成后 funds.historyBackfill.version 落成 1，重启不再重复。
import { fundsAccountState } from './funds-accounts.mjs';
import { previewFundsHistory } from './funds-history.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { payrollRecordStatus } from '../shared/payment-status.mjs';
import { purchasePaymentEvidence } from './purchase-payment-evidence.mjs';

export const HISTORY_BACKFILL_VERSION = 1;

const METHODS_BY_KIND = { bank: '银行转账', cash: '现金', wechat: '微信支付', alipay: '支付宝' };
const SOURCE_TYPES = new Set(['customerReceipt', 'customerRefund', 'supplierPayment', 'supplierRefund', 'costPayment', 'payrollPayment', 'dailyExpensePayment', 'borrowing']);

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function findPayrollPayment(payload, sourceId) {
  const parts = sourceId.split(':');
  if (parts.length !== 3 || parts[0] !== 'payroll') return null;
  const record = (payload.payroll?.records || []).find(item => item.id === parts[1]);
  const payment = record?.paymentRecords?.find(item => item.id === parts[2]);
  return record && payment ? { record, payment } : null;
}

function findDailyExpensePayment(payload, sourceId) {
  const parts = sourceId.split(':');
  if (parts.length !== 3 || parts[0] !== 'expense') return null;
  const expense = (payload.dailyExpenses || []).find(item => item.id === parts[1]);
  const payment = expense?.paymentRecords?.find(item => item.id === parts[2]);
  return expense && payment ? { expense, payment } : null;
}

function findSupplierPayment(payload, sourceId) {
  const parts = sourceId.split(':');
  if (parts.length !== 3 || parts[0] !== 'purchase') return null;
  const document = (payload.inventory?.documents || []).find(item => item.id === parts[1]);
  if (!document) return null;
  return purchasePaymentEvidence(document, payload).find(payment => payment.id === parts[2]) || null;
}

// 旧核实清单里只出现过 8 类正式来源；base: 是费用单据的初始累计收款（没有日期，
// 从来不在核实清单里），summary:/expense: 是缺明细的汇总占位，都不是可迁移的待核实记录。
function isLegacyVerificationCandidate(item) {
  if (!SOURCE_TYPES.has(item.sourceType)) return false;
  if (item.sourceType === 'customerReceipt' && item.sourceId.startsWith('base:')) return false;
  return true;
}

// 已被人工核实或驳回过的记录保留原状，不自动入账。
function alreadyDecided(payload, item) {
  const funds = payload.funds || {};
  if (item.sourceType === 'customerReceipt' && item.sourceId.startsWith('payment:')) {
    const review = funds.receiptReviews?.[item.sourceId.slice('payment:'.length)];
    if (review?.status === 'verified' || review?.status === 'rejected') return true;
  }
  if (item.sourceType === 'costPayment' && item.sourceId.startsWith('cost:')) {
    const review = funds.costPaymentReviews?.[item.sourceId.slice('cost:'.length)];
    if (review?.status === 'verified' || review?.status === 'rejected') return true;
  }
  if (item.sourceType === 'payrollPayment') {
    const found = findPayrollPayment(payload, item.sourceId);
    if (found?.payment.status === 'verified' || found?.payment.status === 'rejected') return true;
  }
  if (item.sourceType === 'dailyExpensePayment') {
    const found = findDailyExpensePayment(payload, item.sourceId);
    if (found?.payment.status === 'verified' || found?.payment.status === 'rejected') return true;
  }
  if (item.sourceType === 'borrowing') {
    const record = (funds.borrowingRecords || []).find(record => `borrowing:${record.id}` === item.sourceId);
    if (!record || record.status === 'verified' || record.status === 'rejected') return true;
  }
  return false;
}

function resolveAccount(payload, item) {
  const funds = payload.funds || {};
  if (item.sourceType === 'customerReceipt' && item.sourceId.startsWith('payment:')) {
    const review = funds.receiptReviews?.[item.sourceId.slice('payment:'.length)];
    return review?.accountId ? { accountId: review.accountId, reviewed: true } : { missing: true };
  }
  if (item.sourceType === 'costPayment' && item.sourceId.startsWith('cost:')) {
    const review = funds.costPaymentReviews?.[item.sourceId.slice('cost:'.length)];
    return review?.accountId ? { accountId: review.accountId, reviewed: true } : { missing: true };
  }
  if (item.sourceType === 'supplierPayment') {
    const payment = findSupplierPayment(payload, item.sourceId);
    const splits = payment?.fundsSubmission?.splits;
    if (Array.isArray(splits) && splits.length) return { splits, submittedPurchase: true };
    return payment?.accountId ? { accountId: payment.accountId } : { missing: true };
  }
  if (item.sourceType === 'customerRefund' || item.sourceType === 'supplierRefund') {
    const refund = (payload.inventory?.refunds || []).find(refund => `refund:${refund.id}` === item.sourceId);
    return refund?.accountId ? { accountId: refund.accountId } : { missing: true };
  }
  if (item.sourceType === 'payrollPayment') {
    const found = findPayrollPayment(payload, item.sourceId);
    return found?.payment.accountId ? { accountId: found.payment.accountId } : { missing: true };
  }
  if (item.sourceType === 'dailyExpensePayment') {
    const found = findDailyExpensePayment(payload, item.sourceId);
    return found?.payment.accountId ? { accountId: found.payment.accountId } : { missing: true };
  }
  if (item.sourceType === 'borrowing') {
    const record = (funds.borrowingRecords || []).find(record => `borrowing:${record.id}` === item.sourceId);
    return record?.accountId ? { accountId: record.accountId } : { missing: true };
  }
  return { missing: true };
}

function directionOf(item, payload) {
  if (item.sourceType === 'borrowing') {
    const record = (payload.funds?.borrowingRecords || []).find(record => `borrowing:${record.id}` === item.sourceId);
    return record && ['收回', '借入'].includes(record.type) ? 'in' : 'out';
  }
  return ['customerReceipt', 'supplierRefund'].includes(item.sourceType) ? 'in' : 'out';
}

// 把候选记录写成「已入账」形状（状态字段）——先写状态再算证据指纹，指纹才与入账后一致。
function markVerified(payload, item, adminId, at) {
  const funds = payload.funds || {};
  if (item.sourceType === 'customerReceipt' && item.sourceId.startsWith('payment:')) {
    const id = item.sourceId.slice('payment:'.length);
    const review = funds.receiptReviews?.[id];
    if (!review) return false;
    funds.receiptReviews = { ...funds.receiptReviews, [id]: { ...review, status: 'verified', version: (review.version || 1) + 1, verifiedBy: adminId, verifiedAt: at } };
    return true;
  }
  if (item.sourceType === 'costPayment' && item.sourceId.startsWith('cost:')) {
    const id = item.sourceId.slice('cost:'.length);
    const review = funds.costPaymentReviews?.[id];
    if (!review) return false;
    funds.costPaymentReviews = { ...funds.costPaymentReviews, [id]: { ...review, status: 'verified', version: (review.version || 1) + 1, verifiedBy: adminId, verifiedAt: at } };
    return true;
  }
  if (item.sourceType === 'payrollPayment') {
    const found = findPayrollPayment(payload, item.sourceId);
    if (!found) return false;
    const record = payload.payroll.records.find(record => record.id === found.record.id);
    const payment = record.paymentRecords.find(payment => payment.id === found.payment.id);
    payment.status = 'verified'; payment.verifiedBy = adminId; payment.verifiedAt = at;
    payment.version = (payment.version || 1) + 1;
    record.status = payrollRecordStatus(record);
    return true;
  }
  if (item.sourceType === 'dailyExpensePayment') {
    const found = findDailyExpensePayment(payload, item.sourceId);
    if (!found) return false;
    const expense = payload.dailyExpenses.find(expense => expense.id === found.expense.id);
    const payment = expense.paymentRecords.find(payment => payment.id === found.payment.id);
    payment.status = 'verified'; payment.verifiedBy = adminId; payment.verifiedAt = at;
    payment.version = (payment.version || 1) + 1;
    payment.reviewHistory = [...(payment.reviewHistory || []), { action: 'verified', actorId: adminId, at }];
    return true;
  }
  if (item.sourceType === 'borrowing') {
    const record = (funds.borrowingRecords || []).find(record => `borrowing:${record.id}` === item.sourceId);
    if (!record) return false;
    record.status = 'verified';
    record.version = (record.version || 1) + 1;
    record.reviewVersion = (record.reviewVersion || 0) + 1;
    record.verifiedBy = adminId; record.verifiedAt = at;
    return true;
  }
  // supplierPayment / customerRefund / supplierRefund：没有状态字段，证据本身已是最终形状。
  return true;
}

function errorCode(error) {
  const message = error?.message || '';
  if (message.includes('余额不足')) return 'insufficientBalance';
  if (message.includes('账户不存在')) return 'accountMissing';
  return 'postingRejected';
}

function attemptAutoPost(payload, item, adminId) {
  const blocking = item.issues.filter(issue => !(item.sourceType === 'borrowing' && issue === 'methodEvidenceMissing'));
  if (blocking.length) return { issues: blocking };
  const resolved = resolveAccount(payload, item);
  if (resolved.missing) return { issues: ['accountMissing'] };
  const accounts = fundsAccountState(payload).accounts;
  const accountById = new Map(accounts.map(account => [account.id, account]));
  const splits = resolved.splits || [{ accountId: resolved.accountId, amountMinor: item.amountMinor }];
  if (splits.some(split => !split || typeof split.accountId !== 'string' || !accountById.has(split.accountId))) return { issues: ['accountMissing'] };
  if (splits.some(split => !Number.isSafeInteger(split.amountMinor) || split.amountMinor <= 0)) return { issues: ['accountSplitInconsistent'] };
  if (splits.reduce((sum, split) => sum + BigInt(split.amountMinor), 0n) !== BigInt(item.amountMinor)) return { issues: ['accountSplitInconsistent'] };
  const reviewedAccount = resolved.accountId ? accountById.get(resolved.accountId) : null;
  if (resolved.reviewed && reviewedAccount && validDate(item.occurredOn) && item.occurredOn < reviewedAccount.openingDate) return { issues: ['dateBeforeAccountOpening'] };
  let method = typeof item.method === 'string' ? item.method.trim() : '';
  if (item.sourceType === 'borrowing') {
    const account = accountById.get(splits[0].accountId);
    method = METHODS_BY_KIND[account?.kind] || '';
  }
  if (!method) return { issues: ['methodEvidenceMissing'] };

  const at = new Date().toISOString();
  const candidate = structuredClone(payload);
  if (!markVerified(candidate, item, adminId, at)) return { issues: ['sourceMissing'] };
  const evidence = previewFundsHistory(candidate, { includePosted: true, omitRecordNumbers: true }).pending.find(value => value.key === item.key);
  if (!evidence) return { issues: ['sourceMissing'] };
  const allocations = item.sourceType === 'costPayment'
    ? (candidate.costs || []).flatMap(cost => (cost.paymentRecords || []).filter(payment => `cost:${payment.id}` === item.sourceId).map(payment => ({ sourceId: cost.id, amountMinor: Math.round(payment.amount * 100) })))
    : [{ sourceId: item.sourceId, amountMinor: item.amountMinor }];
  const requireCoverage = Boolean(resolved.reviewed && item.sourceType === 'costPayment') || resolved.submittedPurchase
    || item.sourceType === 'payrollPayment' || item.sourceType === 'dailyExpensePayment' || item.sourceType === 'borrowing';
  try {
    const posted = postFundsEvent(candidate, adminId, {
      type: 'funds.reconcile', operationId: `history-migration:${item.sourceType}:${item.sourceId}`,
      version: fundsAccountState(candidate).version, sourceVersion: 1, splits,
    }, {
      type: item.sourceType, id: item.sourceId, version: 1, historical: true, requireCoverage,
      direction: directionOf(item, candidate), amountMinor: item.amountMinor, occurredOn: item.occurredOn, method,
      permissions: ['fundsHistoryView'], allocations, evidenceFingerprint: evidence.fingerprint,
    });
    const result = posted.payload;
    if (!posted.replay) {
      const event = result.funds.events.at(-1);
      event.evidenceFingerprint = evidence.fingerprint;
      // 与旧核实一致：经人工提交过核实（有 review 或 fundsSubmission）的记录，入账后不再是历史补记。
      if (resolved.reviewed || resolved.submittedPurchase) event.historical = false;
    }
    return { payload: result };
  } catch (error) {
    return { issues: [errorCode(error)] };
  }
}

/**
 * 一次性历史迁移：返回新的 payload 与是否发生变化。
 * 没有任何 funds 数据或找不到管理员时不动数据。
 */
export function migrateLegacyFundsHistory(payload) {
  const funds = payload?.funds;
  if (!funds || typeof funds !== 'object' || Array.isArray(funds)) return { payload, changed: false };
  if (funds.historyBackfill?.version === HISTORY_BACKFILL_VERSION) return { payload, changed: false };
  const admin = (payload.users || []).find(user => user?.role === '管理员' && user?.status === '正常');
  if (!admin) return { payload, changed: false };
  const preview = previewFundsHistory(payload);
  let next = payload;
  const pending = {};
  let changed = false;
  for (const item of preview.pending) {
    if (!isLegacyVerificationCandidate(item)) continue;
    if (alreadyDecided(next, item)) continue;
    const outcome = attemptAutoPost(next, item, admin.id);
    if (outcome.issues) pending[item.key] = { sourceType: item.sourceType, sourceId: item.sourceId, issues: outcome.issues };
    else next = outcome.payload;
    changed = true;
  }
  next = { ...next, funds: { ...next.funds, historyBackfill: { version: HISTORY_BACKFILL_VERSION, at: new Date().toISOString(), pending } } };
  return { payload: next, changed };
}

/** 待补录的 key 集合（含未入账判断交给调用方）。 */
export function backfillPending(payload) {
  return payload?.funds?.historyBackfill?.pending || {};
}
