import { createHash, randomUUID } from 'node:crypto';
import { fundsAccountState, requireFundsAccount } from './funds-accounts.mjs';
import { postFundsEvent } from './funds-ledger.mjs';
import { permits } from './inventory.mjs';
import { fundsSourceIndex } from './funds-source.mjs';
import { purchasePaymentEvidence } from './purchase-payment-evidence.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
import { canDeleteRejected } from './rejected-payment-delete.mjs';
import { payrollRecordStatus } from './payroll.mjs';
import { isVoided } from './funds-void.mjs';

function minor(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100)) || Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) return null;
  return Math.round(value * 100);
}
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
const absoluteMinor = value => typeof value === 'number' ? minor(Math.abs(value)) : null;
function businessDocumentNumbers(document) {
  if (!document) return {};
  const recordNumber = document.recordNumber || null;
  const idIsBusinessNumber = typeof document.id === 'string' && /^\d{13}$/.test(document.id) && /^(CG|CK|KT|GT|QC|PD|WX|BF)-\d{8}-\d{5}$/.test(recordNumber || '');
  return {
    documentNumber: idIsBusinessNumber ? document.id : recordNumber || document.id,
    recordNumber: idIsBusinessNumber ? recordNumber : null,
  };
}

// 单笔付款的证据指纹：算法只有这一份，预览、核实与历史归一化都从这里取，
// 否则归一化写进去的指纹会和预览算出来的对不上，保护逻辑立刻判成篡改。
export function evidenceFingerprint(evidence, omitRecordNumbers = false) {
  return createHash('sha256').update(JSON.stringify(evidence, omitRecordNumbers ? (key, value) => key === 'recordNumber' ? undefined : value : undefined)).digest('hex');
}

// 工资付款的证据只收这一笔自己的稳定事实——记录级展示字段（员工名、月份）与状态、
// 版本、单号都不进来，否则改工资数据或核实这一笔都会改掉已入账事件的指纹。
export function payrollPaymentEvidence(record, payment) {
  return {
    recordId: record.id, paymentId: payment.id,
    amount: payment.amount, date: payment.date, method: payment.method,
    accountId: payment.accountId, note: payment.note || '',
    attachments: (payment.attachments || []).map(file => file && file.id),
  };
}

// Read-only evidence inventory. Never infer an account, payment date or cash flow.
export function previewFundsHistory(payload, { includePosted = false, omitRecordNumbers = false } = {}) {
  const pending = [];
  const excluded = [];
  const posted = fundsAccountState(payload).events || [];
  const revoked = new Set(posted.filter(event => event.type === 'fundsReconciliationReversal').map(event => event.reversesEventId));
  const activePosted = (sourceType, sourceId) => posted.some(event => event.sourceType === sourceType && event.sourceId === sourceId && !event.reversesEventId && !revoked.has(event.id) && !isVoided(event));
  function add(sourceType, sourceId, facts, evidence, issues = []) {
    const key = JSON.stringify([sourceType, sourceId]);
    const fingerprint = evidenceFingerprint(evidence, omitRecordNumbers);
    if (!includePosted && activePosted(sourceType, sourceId)) return;
    if (typeof sourceId !== 'string' || !sourceId || sourceId.includes('undefined')) issues.push('sourceIdentityMissing');
    if (!Number.isSafeInteger(facts.amountMinor) || facts.amountMinor <= 0) issues.push('amountEvidenceMissing');
    if (!validDate(facts.occurredOn)) issues.push('dateEvidenceMissing');
    if (typeof facts.method !== 'string' || !facts.method.trim()) issues.push('methodEvidenceMissing');
    pending.push({ key, sourceType, sourceId, fingerprint, ...facts, issues: [...new Set(issues)], status: 'pending', accountId: null });
  }
  const refunds = payload.inventory?.refunds || [];
  for (const payment of payload.payments || []) {
    if (payment.inventoryRefund) {
      if (!refunds.some(refund => refund.id === payment.id && !refund.supplierId)) {
        add('customerRefund', `orphan:${payment.id}`, { amountMinor: absoluteMinor(payment.amount), occurredOn: payment.paymentDate, method: payment.method }, payment, ['refundSourceMissing']);
      }
      continue;
    }
    add(payment.amount < 0 ? 'customerRefund' : 'customerReceipt', `payment:${payment.id}`, { documentNumber: payment.docId || payment.recordNumber || payment.id, recordNumber: payment.recordNumber || null, amountMinor: absoluteMinor(payment.amount), occurredOn: payment.paymentDate, method: payment.method }, payment);
  }
  for (const record of payload.records || []) {
    if (!(record.paid > 0)) continue;
    add('customerReceipt', `base:${record.id}`, { amountMinor: minor(record.paid), occurredOn: null, method: record.method }, record, ['baseReceiptDateUnverified']);
  }
  const groups = new Map();
  for (const cost of payload.costs || []) {
    for (const payment of cost.paymentRecords || []) {
      const group = groups.get(payment.id) || [];
      group.push({ costId: cost.id, payment });
      groups.set(payment.id, group);
    }
    if (cost.paymentStatus === 'paid' && !cost.paymentRecords?.length) {
      add('costPayment', `summary:${cost.id}`, { amountMinor: null, occurredOn: null, method: null }, cost, ['paymentEvidenceMissing']);
    }
  }
  for (const [id, group] of groups) {
    const first = group[0].payment;
    const total = minor(first.totalAmount);
    const sum = group.reduce((value, item) => value + BigInt(minor(item.payment.amount) ?? 0), 0n);
    const issues = [];
    if (total === null || sum !== BigInt(total) || new Set(group.map(item => item.costId)).size !== group.length || group.some(({ payment }) => minor(payment.amount) === null || payment.totalAmount !== first.totalAmount || payment.paymentDate !== first.paymentDate || payment.supplier !== first.supplier || payment.method !== first.method)) issues.push('costAllocationsInconsistent');
    const documentNumber = (first.recordNumber || (/^FK\d{12}$/.test(id) ? id : '')).replace(/^FK-(\d{8})-0(\d{4})$/, 'FK$1$2');
    add('costPayment', `cost:${id}`, { ...(documentNumber ? { documentNumber } : {}), amountMinor: total, occurredOn: first.paymentDate, method: first.method || null }, group, issues);
  }
  for (const document of payload.inventory?.documents || []) {
    if (document.kind !== 'purchase' || document.status !== 'confirmed') continue;
    for (const payment of purchasePaymentEvidence(document, payload)) {
      add('supplierPayment', `purchase:${document.id}:${payment.id}`, { ...businessDocumentNumbers(document), amountMinor: minor(payment.amount), occurredOn: payment.date, method: payment.method }, { documentId: document.id, payment });
    }
    const payments = purchasePaymentEvidence(document, payload);
    const detailed = payments.reduce((value, payment) => value + BigInt(minor(payment.amount) ?? 0), 0n);
    const cumulative = minor(document.supplierPaidAmount);
    const paidLines = (document.lines || []).some(line => (line.supplierPaymentStatus ?? document.supplierPaymentStatus) === 'paid');
    const initialLinesCovered = (document.lines || []).filter(line => (line.supplierPaymentStatus ?? document.supplierPaymentStatus) === 'paid').every(line => line.id && payments.some(payment => payment.sourceLineId === line.id));
    if (cumulative !== null && BigInt(cumulative) !== detailed || cumulative === null && paidLines && !initialLinesCovered) {
      add('supplierPayment', `summary:${document.id}`, { amountMinor: null, occurredOn: null, method: null }, document, ['cumulativePaymentNeedsEvidence']);
    }
  }
  for (const refund of refunds) {
    if (refund.status === 'cancelled') continue;
    const issues = [];
    const mirrors = (payload.payments || []).filter(payment => payment.id === refund.id && payment.inventoryRefund);
    const returnKind = refund.supplierId ? 'supplierReturn' : 'customerReturn';
    const documents = payload.inventory?.documents || [];
    const refundLinks = (payload.inventory?.profitLoss || [])
      .filter(item => item.refundId === refund.id && item.kind === returnKind && typeof item.documentId === 'string')
      .map(item => item.documentId);
    const linkedDocumentIds = [...new Set(refundLinks)];
    const returnDocument = linkedDocumentIds.length === 1
      ? documents.find(document => document.id === linkedDocumentIds[0] && document.kind === returnKind)
      : documents.find(document => document.id === refund.sourceId && document.kind === returnKind);
    if (linkedDocumentIds.length > 1 || (refund.sourceId && returnDocument && linkedDocumentIds.length === 1 && refund.sourceId !== returnDocument.id)) {
      issues.push('refundDocumentLinkInconsistent');
    }
    const sourceNumbers = businessDocumentNumbers(returnDocument);
    const refundDocumentNumber = sourceNumbers.documentNumber || refund.recordNumber || undefined;
    if (!refundDocumentNumber) issues.push('refundDocumentNumberMissing');
    const refundRecordNumber = sourceNumbers.recordNumber || (refund.recordNumber && refund.recordNumber !== refundDocumentNumber ? refund.recordNumber : null);
    if (!refund.supplierId) {
      if (mirrors.length !== 1 || mirrors[0].sourceId !== refund.id || mirrors[0].clientId !== refund.clientId || mirrors[0].docId !== refund.docId || minor(-mirrors[0].amount) !== minor(refund.amount)) issues.push('refundMirrorInconsistent');
    }
    add(refund.supplierId ? 'supplierRefund' : 'customerRefund', `refund:${refund.id}`, {
      ...(refundDocumentNumber ? { documentNumber: refundDocumentNumber } : {}),
      ...(refundRecordNumber ? { recordNumber: refundRecordNumber } : {}),
      amountMinor: minor(refund.amount), occurredOn: refund.date, method: refund.method,
    }, { refund, mirrors }, issues);
  }
  // 工资付款按笔展开：一条工资登记多笔就产生多条待核实证据，key 与指纹都落在单笔明细上。
  // 证据只收这一笔自己的稳定事实——记录级展示字段（员工名、月份）与状态、版本、单号都不进来，
  // 否则改工资数据或核实这一笔都会改掉已入账事件的指纹，收付保护会误判为篡改。
  // 单号只进展示字段，不进证据指纹：指纹一变，已入账事件就会被判成篡改。
  for (const record of payload.payroll?.records || []) {
    for (const payment of record.paymentRecords || []) {
      const documentNumber = payment.recordNumber || record.recordNumber;
      add('payrollPayment', `payroll:${record.id}:${payment.id}`,
        { ...(documentNumber ? { documentNumber } : {}), amountMinor: minor(payment.amount), occurredOn: payment.date, method: payment.method || null },
        payrollPaymentEvidence(record, payment));
    }
  }
  for (const expense of payload.dailyExpenses || []) {
    // 付款明细自己的 FK 号最精确；没有就回退到费用单号，至少能对上原始单据。
    const expenseNumber = expense.docId || expense.recordNumber;
    if (!expense.paymentRecords?.length) add('dailyExpensePayment', `expense:${expense.id}`, { ...(expenseNumber ? { documentNumber: expenseNumber } : {}), amountMinor: null, occurredOn: null, method: null }, expense, ['paymentEvidenceMissing']);
    for (const payment of expense.paymentRecords || []) {
      const documentNumber = payment.recordNumber || expenseNumber;
      add('dailyExpensePayment', `expense:${expense.id}:${payment.id}`, { ...(documentNumber ? { documentNumber } : {}), amountMinor: minor(payment.amount), occurredOn: payment.date, method: payment.method }, { expenseId: expense.id, docId: expense.docId, amount: expense.amount, reimburser: expense.reimburser, payment });
    }
  }
  for (const record of payload.funds?.borrowingRecords || []) {
    if (record?.status === 'deleted') continue;
    add('borrowing', `borrowing:${record.id}`, {
      ...(record.recordNumber ? { documentNumber: record.recordNumber } : {}),
      amountMinor: Number.isSafeInteger(record.amountMinor) ? record.amountMinor : null,
      occurredOn: record.occurredOn,
      method: null,
    }, {
      id: record.id, type: record.type, borrowerId: record.borrowerId,
      amountMinor: record.amountMinor, occurredOn: record.occurredOn, accountId: record.accountId,
      recordNumber: record.recordNumber || null, externalDocNumber: record.externalDocNumber || '',
      note: record.note || '', attachments: (record.attachments || []).map(item => item && item.id),
    });
  }
  const identities = new Map();
  for (const item of pending) {
    const previous = identities.get(item.key);
    if (previous) {
      previous.issues = [...new Set([...previous.issues, ...item.issues, 'duplicateSourceIdentity'])];
      previous.fingerprint = createHash('sha256').update(JSON.stringify([previous.fingerprint, item.fingerprint])).digest('hex');
      previous.amountMinor = null;
    } else identities.set(item.key, item);
  }
  const sorted = [...identities.values()].sort((a, b) => {
    const dateA = validDate(a.occurredOn) ? a.occurredOn : '';
    const dateB = validDate(b.occurredOn) ? b.occurredOn : '';
    return dateB.localeCompare(dateA) || a.sourceId.localeCompare(b.sourceId);
  });
  return { pending: sorted, excluded, affectsBalances: false };
}

export { activeFundsEvent };

// 票 03/04：这 8 类来源登记保存即入账，不再进入核实队列。
export const directPostingSources = new Set(['customerReceipt', 'customerRefund', 'supplierPayment', 'supplierRefund', 'costPayment', 'payrollPayment', 'dailyExpensePayment', 'borrowing']);

// 来源的 key 是 JSON.stringify([sourceType, sourceId])，取第一段判类型。
function rejectDirectPostingKey(key, message = '该类来源已登记即入账，不再支持核实、驳回或撤销核实') {
  let parsed;
  try { parsed = JSON.parse(String(key ?? '')); } catch { return; }
  if (Array.isArray(parsed) && directPostingSources.has(parsed[0])) throw Object.assign(new Error(message), { status: 400 });
}

// 工资付款的 sourceId 是「记录 + 明细」两级，解析一次供驳回、核实、账户取用。
function payrollPaymentOf(payload, sourceId) {
  const parts = String(sourceId).split(':');
  if (parts[0] !== 'payroll' || parts.length !== 3) return null;
  const [, recordId, paymentId] = parts;
  const record = (payload.payroll?.records || []).find(item => item.id === recordId);
  const payment = (record?.paymentRecords || []).find(item => item.id === paymentId);
  return payment ? { record, payment } : null;
}

// 日常费用付款的 sourceId 同样是「费用 + 明细」两级，解析一次供驳回、核实、撤销共用。
function dailyExpensePaymentOf(payload, sourceId) {
  const parts = String(sourceId).split(':');
  if (parts[0] !== 'expense' || parts.length !== 3) return null;
  const [, expenseId, paymentId] = parts;
  const expense = (payload.dailyExpenses || []).find(item => item.id === expenseId);
  const payment = (expense?.paymentRecords || []).find(item => item.id === paymentId);
  return payment ? { expense, payment } : null;
}

const historyPermissions = {
  customerReceipt: ['payment', 'paymentEdit'],
  customerRefund: ['customerRefunds', 'customerRefundEdit'],
  supplierPayment: ['supplierPurchaseView', 'supplierPaymentCreate'],
  supplierRefund: ['supplierReturnView', 'supplierRefundCreate'],
  costPayment: ['costPaymentStatistics', 'costPaymentEdit'],
  payrollPayment: ['payroll', 'payrollPay'],
  dailyExpensePayment: ['dailyExpenses', 'dailyExpenseEdit'],
  borrowing: ['borrowingView', 'fundsReconcile'],
};

function historyActor(payload, userId) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  if (!user || user.role !== '管理员' && !permits(payload, userId, 'fundsHistoryView')) {
    throw Object.assign(new Error('无历史资金核实权限'), { status: 403 });
  }
  return user;
}

function canReview(payload, user, sourceType) {
  if (!Object.hasOwn(historyPermissions, sourceType)) return false;
  // 借款核实的可见性与操作权限都要求资金核实权限，而不是借款编辑权（#08 复用资金核实权限）。
  if (sourceType === 'borrowing') return Boolean(user) && historyPermissions.borrowing.every(permission => permits(payload, user.id, permission));
  return true;
}

// 被核实/被驳回的对象统一定位到这里：工资是记录下的单笔明细，借款与日常费用付款各是自己的对象。
function paymentTargetOf(payload, item) {
  if (item.sourceType === 'borrowing') {
    const record = (payload.funds?.borrowingRecords || []).find(record => item.sourceId === `borrowing:${record.id}`);
    return record ? { payment: record, record: null } : null;
  }
  if (item.sourceType === 'payrollPayment') {
    const found = payrollPaymentOf(payload, item.sourceId);
    return found ? { payment: found.payment, record: found.record } : null;
  }
  if (item.sourceType === 'dailyExpensePayment') {
    const found = dailyExpensePaymentOf(payload, item.sourceId);
    return found?.payment.fundsSubmitted ? { payment: found.payment, record: null } : null;
  }
  return null;
}

function submittedPayment(payload, item) {
  return paymentTargetOf(payload, item)?.payment || null;
}

export function rejectSubmittedPayment(payload, userId, command) {
  const user = historyActor(payload, userId);
  if (command?.type !== 'funds.payment.reject' || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 180) throw new Error('驳回请求不正确');
  rejectDirectPostingKey(command.key);
  const signature = createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');
  const previous = payload.funds?.paymentRejections?.[command.operationId];
  const item = previewFundsHistory(payload, { includePosted: true }).pending.find(value => value.key === command.key);
  const target = item && paymentTargetOf(payload, item);
  const payment = target?.payment || null;
  if (!payment || !canReview(payload, user, item.sourceType)) throw Object.assign(new Error('付款来源不存在或无业务权限'), { status: 403 });
  requireFundsAccount(payload, userId, payment.accountId, 'reconcile');
  if (previous) {
    if (previous !== signature) throw new Error('同一操作编号不能用于不同请求');
    return { payload, replay: true };
  }
  if (typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) throw new Error('请填写驳回原因（最多500字）');
  if (activeFundsEvent(payload, item.sourceType, item.sourceId)) throw new Error('已入账付款不能驳回');
  // 历史归一化补出来的工资明细自带「已核实」却没有资金事件，上面那道事件门拦不住它。
  // 已核实的笔只能先撤销核实再驳回，否则一条驳回命令就能把历史已发放记录打回草稿。
  if (payment.status === 'verified') throw new Error('已核实的付款不能驳回，请先撤销核实');
  if (payment.status === 'rejected' || command.version !== payload.funds.version || command.fingerprint !== item.fingerprint || command.reviewVersion !== (payment.version || 1)) throw new Error('付款核实状态已变化，请刷新');
  const next = structuredClone(payload);
  const rejected = paymentTargetOf(next, item);
  const at = new Date().toISOString();
  // 驳回落在被驳回的那一笔上；工资的记录级状态随后按笔级重算。
  rejected.payment.status = 'rejected';
  rejected.payment.rejectionReason = command.reason.trim();
  rejected.payment.version = (rejected.payment.version || 1) + 1;
  rejected.payment.reviewHistory = [...(rejected.payment.reviewHistory || []), { action: 'rejected', actorId: userId, at, reason: rejected.payment.rejectionReason }];
  if (rejected.record) rejected.record.status = payrollRecordStatus(rejected.record);
  next.funds.version++;
  next.funds.paymentRejections = { ...next.funds.paymentRejections, [command.operationId]: signature };
  next.funds.audit.push({ id: command.operationId, action: 'rejected', actorId: userId, sourceType: item.sourceType, sourceId: item.sourceId, reason: rejected.payment.rejectionReason, at });
  return { payload: next, replay: false };
}

function borrowingRecordOf(payload, sourceId) {
  if (!sourceId.startsWith('borrowing:')) return null;
  const id = sourceId.slice('borrowing:'.length);
  return (payload.funds?.borrowingRecords || []).find(record => record.id === id) || null;
}

export function fundsHistoryView(payload, userId) {
  const user = historyActor(payload, userId);
  const preview = previewFundsHistory(payload);
  const sources = fundsSourceIndex(payload, userId, { forHistory: true });
  function withSource(item) {
    const source = sources.get(item.key);
    const event = activeFundsEvent(payload, item.sourceType, item.sourceId);
    const review = item.sourceType === 'customerReceipt' ? payload.funds?.receiptReviews?.[item.sourceId.slice('payment:'.length)] : item.sourceType === 'costPayment' ? payload.funds?.costPaymentReviews?.[item.sourceId.slice('cost:'.length)] : null;
    const purchasePayment = item.sourceType === 'supplierPayment' ? (payload.inventory?.documents || []).flatMap(document => purchasePaymentEvidence(document, payload).filter(payment => item.sourceId === `purchase:${document.id}:${payment.id}`)) : [];
    const accountIds = event
      ? [...new Set((fundsAccountState(payload).entries || []).filter(entry => entry.eventId === event.id).map(entry => entry.accountId))]
      : review?.accountId ? [review.accountId] : ['customerRefund', 'supplierRefund'].includes(item.sourceType) && item.sourceId.startsWith('refund:')
        ? (payload.inventory?.refunds || []).filter(refund => item.sourceId === `refund:${refund.id}`).map(refund => refund.accountId).filter(Boolean)
        : item.sourceType === 'payrollPayment' ? (payrollPaymentOf(payload, item.sourceId) ? [payrollPaymentOf(payload, item.sourceId).payment.accountId].filter(Boolean) : [])
        : item.sourceType === 'dailyExpensePayment' ? (payload.dailyExpenses || []).flatMap(expense => (expense.paymentRecords || []).filter(payment => item.sourceId === `expense:${expense.id}:${payment.id}`).map(payment => payment.accountId)).filter(Boolean)
        : item.sourceType === 'borrowing' ? (payload.funds?.borrowingRecords || []).filter(record => item.sourceId === `borrowing:${record.id}`).map(record => record.accountId).filter(Boolean)
        : purchasePayment.flatMap(payment => payment.fundsSubmission?.splits?.map(split => split.accountId) || [payment.accountId]).filter(Boolean);
    const attachments = item.sourceType === 'borrowing' ? structuredClone((payload.funds?.borrowingRecords || []).find(record => item.sourceId === `borrowing:${record.id}`)?.attachments || []) : [];
    return { ...item, ...(source ? { source } : {}), accountIds, counterpartyName: source?.counterpartyName || '', note: source?.note || '', ...(attachments.length ? { attachments } : {}) };
  }
  const verifiedPostings = previewFundsHistory(payload, { includePosted: true }).pending
    .filter(item => canReview(payload, user, item.sourceType))
    .flatMap(item => {
      // Use the same active-event rules as revoke/reconciliation commands. A
      // source may retain its original event after a reversal, so selecting
      // the first matching event would incorrectly keep showing it as verified.
      const event = activeFundsEvent(payload, item.sourceType, item.sourceId);
      // Legacy verified events may predate evidence fingerprints. Their
      // existence still represents a historical verification; only an
      // explicitly reversed event is excluded by activeFundsEvent().
      return event
        ? [{ ...item, status: 'verified', canRevoke: true, eventId: event.id, eventVersion: event.version, occurredOn: event.occurredOn || item.occurredOn, method: event.method || item.method, issues: [] }]
        : [];
    });
  // A borrowing record can be verified before (or without) a posted funds event
  // (seeded, restored or hand-edited state). Its own status is authoritative,
  // so surface it in the verified list instead of leaving it "pending".
  const verifiedBorrowing = previewFundsHistory(payload, { includePosted: true }).pending
    .filter(item => item.sourceType === 'borrowing' && borrowingRecordOf(payload, item.sourceId)?.status === 'verified' && !activeFundsEvent(payload, item.sourceType, item.sourceId))
    .map(item => ({ ...item, status: 'verified', canRevoke: false, issues: [] }));
  // 历史归一化补出来的工资明细自带「已核实」，但没有对应的资金事件（钱是当年发的，
  // 没有走过这套核实流程）。明细自己的状态是权威的，所以它直接算已核实：
  // 既不能留在待核实里被核实第二次（那会重复入账），也不该在「已核实」里凭空消失。
  const verifiedPayroll = previewFundsHistory(payload, { includePosted: true }).pending
    .filter(item => item.sourceType === 'payrollPayment' && payrollPaymentOf(payload, item.sourceId)?.payment.status === 'verified' && !activeFundsEvent(payload, item.sourceType, item.sourceId))
    .map(item => ({ ...item, status: 'verified', canRevoke: false, issues: [] }));
  // 票 03：五类登记即入账的来源不再出现在资金核实列表（待核实/已核实/已排除）。
  const verified = [...verifiedPostings, ...verifiedBorrowing, ...verifiedPayroll].filter(item => !directPostingSources.has(item.sourceType));
  return {
    ...preview, version: fundsAccountState(payload).version,
    verified: verified.map(withSource),
    pending: preview.pending.filter(item => canReview(payload, user, item.sourceType)
      && !directPostingSources.has(item.sourceType)
      && !(item.sourceType === 'borrowing' && borrowingRecordOf(payload, item.sourceId)?.status === 'verified')
      && !(item.sourceType === 'payrollPayment' && payrollPaymentOf(payload, item.sourceId)?.payment.status === 'verified')
      && Number.isSafeInteger(item.amountMinor) && item.amountMinor > 0
      && (validDate(item.occurredOn) || item.issues.includes('dateEvidenceMissing') && item.sourceType === 'customerReceipt' && item.sourceId.startsWith('payment:'))
      && (typeof item.method === 'string' && Boolean(item.method.trim()) || item.sourceType === 'borrowing' || item.issues.includes('methodEvidenceMissing') && item.sourceType === 'customerReceipt' && item.sourceId.startsWith('payment:'))
      && !(item.sourceType === 'customerReceipt' && item.sourceId.startsWith('payment:') && !Object.hasOwn(payload.funds?.receiptReviews || {}, item.sourceId.slice('payment:'.length)) && !item.issues.includes('dateEvidenceMissing') && !item.issues.includes('methodEvidenceMissing'))
      && !(item.sourceType === 'costPayment' && !Object.hasOwn(payload.funds?.costPaymentReviews || {}, item.sourceId.slice('cost:'.length)) && !item.issues.includes('dateEvidenceMissing') && !item.issues.includes('methodEvidenceMissing'))).map(item => {
      const review = item.sourceType === 'customerReceipt' ? payload.funds?.receiptReviews?.[item.sourceId.slice('payment:'.length)] : item.sourceType === 'costPayment' ? payload.funds?.costPaymentReviews?.[item.sourceId.slice('cost:'.length)] : null;
      const payment = submittedPayment(payload, item);
      if (payment) {
        const receiptReview = { status: payment.status === 'rejected' ? 'rejected' : 'pending', version: payment.version || 1, accountId: payment.accountId, rejectionReason: payment.rejectionReason || '' };
        return { ...item, canDeleteRejected: canDeleteRejected(payload, userId, item.sourceType, receiptReview), receiptReview };
      }
      return review ? { ...item, canDeleteRejected: canDeleteRejected(payload, userId, item.sourceType, review), receiptReview: { status: review.status, version: review.version, accountId: review.accountId, rejectionReason: review.rejectionReason || '' } } : item;
    }).map(withSource),
    excluded: preview.excluded.filter(item => canReview(payload, user, item.sourceType) && !directPostingSources.has(item.sourceType)),
  };
}

// Only missing date/method may be attested. Amounts and ambiguous identities stay blocked.
function historicalFacts(item, supplement) {
  const facts = { occurredOn: item.occurredOn, method: item.method };
  if (supplement !== undefined) {
    if (!supplement || typeof supplement !== 'object' || Array.isArray(supplement) || !Object.keys(supplement).length || Object.keys(supplement).some(key => !['occurredOn', 'method'].includes(key))) throw new Error('历史补充证据字段不正确');
    if (Object.hasOwn(supplement, 'occurredOn')) {
      if (validDate(item.occurredOn)) throw new Error('已有实际日期不能通过补充证据覆盖');
      if (!validDate(supplement.occurredOn)) throw new Error('补充实际日期不正确');
      facts.occurredOn = supplement.occurredOn;
    }
    if (Object.hasOwn(supplement, 'method')) {
      if (typeof item.method === 'string' && item.method.trim()) throw new Error('已有收付方式不能通过补充证据覆盖');
      if (typeof supplement.method !== 'string' || !supplement.method.trim() || supplement.method.length > 100) throw new Error('补充实际收付方式不正确');
      facts.method = supplement.method.trim();
    }
  }
  const unresolved = item.issues.filter(issue => !(['dateEvidenceMissing', 'baseReceiptDateUnverified'].includes(issue) && validDate(facts.occurredOn)) && !(issue === 'methodEvidenceMissing' && typeof facts.method === 'string' && facts.method.trim()));
  if (unresolved.length) throw new Error('历史来源证据不完整，请先核实原业务记录');
  return facts;
}

// Rebuild raw facts on replay; supplements never rewrite the original business evidence.
export function reconcileFundsHistory(payload, userId, command) {
  const user = historyActor(payload, userId);
  if (command?.type !== 'funds.reconcile' || typeof command.key !== 'string' || typeof command.fingerprint !== 'string') throw new Error('历史核实命令不正确');
  // 票 04：已入账来源的 key 前缀直接拒止，不依赖历史预览里是否还有这条候选（新记录已不在 pending 里）。
  rejectDirectPostingKey(command.key, '该来源已登记即入账，无需资金核实');
  const item = previewFundsHistory(payload, { includePosted: true }).pending.find(value => value.key === command.key);
  if (!item || !canReview(payload, user, item.sourceType)) throw Object.assign(new Error('历史来源不存在或无业务权限'), { status: 403 });
  if (directPostingSources.has(item.sourceType)) throw new Error('该来源已登记即入账，无需资金核实');
  if (item.fingerprint !== command.fingerprint) throw new Error('历史来源证据已变化，请重新核对');
  const facts = historicalFacts(item, command.supplement);
  const salaryPayment = item.sourceType === 'payrollPayment' ? payrollPaymentOf(payload, item.sourceId) : null;
  const salary = salaryPayment?.payment || null;
  const dailyPayment = item.sourceType === 'dailyExpensePayment' ? dailyExpensePaymentOf(payload, item.sourceId)?.payment || null : null;
  if ((salary || dailyPayment)?.status === 'rejected') throw new Error('付款已驳回，请更正并重新提交后核实');
  const borrowing = item.sourceType === 'borrowing' ? (payload.funds?.borrowingRecords || []).find(record => item.sourceId === `borrowing:${record.id}`) : null;
  if (borrowing?.status === 'rejected') throw new Error('借款记录已驳回，请修改后重新提交核实');
  if (borrowing) {
    if (!Array.isArray(command.verificationAttachments) || !command.verificationAttachments.length || command.verificationAttachments.some(file => !file?.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || !file.name?.trim())) throw new Error('请上传核实凭证附件');
    if (command.splits?.length !== 1 || command.splits[0].accountId !== borrowing.accountId) throw new Error('核实账户须与借款记录选择的账户一致');
  }
  if (dailyPayment) {
    if (!Array.isArray(command.verificationAttachments) || !command.verificationAttachments.length || command.verificationAttachments.some(file => !file?.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || !file.name?.trim())) throw new Error('请上传核实凭证附件');
    if (command.splits?.length !== 1 || command.splits[0].accountId !== dailyPayment.accountId) throw new Error('核实账户须与日常费用付款账户一致');
  }
  if (salary) {
    // 历史归一化补出来的明细本身就已经是「已核实」，它带着证据指纹留在待核实预览里
    // （前端列表靠 verifiedPayroll 挡掉了）。命令入口必须同样挡住，否则同一笔工资会被核实两次、重复入账。
    // 同一 operationId 的重放要先放行：重试不是第二次核实，落库仍由 postFundsEvent 的幂等分支跳过。
    const replayed = Object.hasOwn(payload.funds?.operations || {}, command.operationId);
    if (salary.status === 'verified' && !replayed) throw new Error('该付款已核实，请勿重复核实');
    if (!Array.isArray(command.verificationAttachments) || !command.verificationAttachments.length || command.verificationAttachments.some(file => !file?.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || !file.name?.trim())) throw new Error('请上传核实凭证附件');
    if (command.splits?.length !== 1 || command.splits[0].accountId !== salary.accountId) throw new Error('核实账户须与工资付款账户一致');
  }
  if (['customerRefund', 'supplierRefund'].includes(item.sourceType)) {
    if (!Array.isArray(command.verificationAttachments) || !command.verificationAttachments.length || command.verificationAttachments.some(file => !file || typeof file.id !== 'string' || !file.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || typeof file.name !== 'string' || !file.name.trim())) throw new Error('请上传核实凭证附件');
    const refund = payload.inventory?.refunds?.find(refund => item.sourceId === `refund:${refund.id}`);
    if (refund?.accountId) {
      if (command.splits?.length !== 1 || command.splits[0].accountId !== refund.accountId) throw new Error('核实账户须与退款选择的账户一致，请先修改退款账户');
    }
  }
  let submittedPurchase = false;
  if (item.sourceType === 'supplierPayment') {
    const payment = (payload.inventory?.documents || []).flatMap(document => purchasePaymentEvidence(document, payload).filter(payment => item.sourceId === `purchase:${document.id}:${payment.id}`))[0];
    if (payment?.fundsSubmission) {
      submittedPurchase = true;
      const expected = payment.fundsSubmission.splits;
      if (command.splits?.length !== expected.length || expected.some(split => !command.splits.some(value => value.accountId === split.accountId && value.amountMinor === split.amountMinor))) throw new Error('核实账户及金额须与采购付款选择一致');
      if (!Array.isArray(command.verificationAttachments) || !command.verificationAttachments.length || command.verificationAttachments.some(file => !file || typeof file.id !== 'string' || !file.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || typeof file.name !== 'string' || !file.name.trim())) throw new Error('请上传核实凭证附件');
    }
    if (payment?.accountId && (command.splits?.length !== 1 || command.splits[0].accountId !== payment.accountId)) throw new Error('核实账户须与采购选择的付款账户一致，请先修改采购付款账户');
  }
  if (typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) throw new Error('历史核实必须填写依据');
  const reviewKey = item.sourceType === 'costPayment' ? 'costPaymentReviews' : 'receiptReviews';
  const paymentId = item.sourceType === 'customerReceipt' ? item.sourceId.slice('payment:'.length) : item.sourceType === 'costPayment' ? item.sourceId.slice('cost:'.length) : null;
  const review = paymentId && Object.hasOwn(payload.funds?.[reviewKey] || {}, paymentId) ? payload.funds[reviewKey][paymentId] : null;
  if (item.sourceType === 'costPayment' && !review && !(payload.funds?.events || []).some(event => event.sourceType === item.sourceType && event.sourceId === item.sourceId)) throw new Error('请先在成本付款记录选择账户并保存，再进行核实');
  if (paymentId && item.sourceId.startsWith('payment:') && !review && !(payload.funds?.events || []).some(event => event.sourceType === item.sourceType && event.sourceId === item.sourceId) && !item.issues.some(issue => issue === 'dateEvidenceMissing' || issue === 'methodEvidenceMissing')) throw new Error('请先在客户回款明细选择账户并保存回款，再进行核实');
  if (review) {
    if (review.status === 'rejected') throw new Error('收付款已驳回，请更正并重新提交后核实');
    if (command.reviewVersion !== review.version && review.status !== 'verified') throw new Error('收付款已重新提交，请重新核实');
    if (!Array.isArray(command.verificationAttachments) || !command.verificationAttachments.length || command.verificationAttachments.some(file => !file || typeof file.id !== 'string' || !file.id || file.url !== `/uploads/${encodeURIComponent(file.id)}` || typeof file.name !== 'string' || !file.name.trim())) throw new Error('请上传核实凭证附件');
    if (command.splits?.length !== 1 || command.splits[0].accountId !== review.accountId) throw new Error('核实账户须与收付款选择的账户一致，账户有误请驳回更正');
    const account = payload.funds.accounts.find(value => value.id === review.accountId);
    if (!account || facts.occurredOn < account.openingDate) throw new Error('收付款日期早于账户期初日期，请驳回更正');
  }
  const allocations = item.sourceType === 'costPayment'
    ? (payload.costs || []).flatMap(cost => (cost.paymentRecords || []).filter(payment => `cost:${payment.id}` === item.sourceId).map(payment => ({ sourceId: cost.id, amountMinor: minor(payment.amount) })))
    : [{ sourceId: item.sourceId, amountMinor: item.amountMinor }];
  const result = postFundsEvent(payload, userId, command, {
    type: item.sourceType, id: item.sourceId, version: 1, historical: true,
    requireCoverage: Boolean(salary || dailyPayment) || submittedPurchase || !!review && item.sourceType === 'costPayment' || Boolean(borrowing),
    direction: item.sourceType === 'borrowing'
      ? (borrowing && ['收回', '借入'].includes(borrowing.type) ? 'in' : 'out')
      : ['customerReceipt', 'supplierRefund'].includes(item.sourceType) ? 'in' : 'out',
    amountMinor: item.amountMinor, occurredOn: facts.occurredOn, method: facts.method.trim(),
    permissions: ['fundsHistoryView'], allocations,
    evidenceFingerprint: item.fingerprint,
    ...(command.supplement ? { evidenceSupplement: command.supplement } : {}),
  });
  if (!result.replay) {
    const event = result.payload.funds.events.at(-1);
    // Verification uses reconcile permissions, but newly submitted receipts
    // retain the existing controlled amount-correction workflow after posting.
    if (review || submittedPurchase) event.historical = false;
    event.evidenceFingerprint = item.fingerprint;
    event.verificationReason = command.reason.trim();
    if (salary) {
      // 核实只落这一笔：状态与经办人写回明细，记录级状态按笔级重算。
      const record = result.payload.payroll.records.find(record => record.id === salaryPayment.record.id);
      const payment = record.paymentRecords.find(payment => payment.id === salary.id);
      payment.status = 'verified'; payment.verifiedBy = userId; payment.verifiedAt = new Date().toISOString();
      payment.version = (payment.version || 1) + 1;
      record.status = payrollRecordStatus(record);
      event.evidenceFingerprint = previewFundsHistory(result.payload, { includePosted: true }).pending.find(value => value.key === item.key).fingerprint;
      event.verificationAttachments = structuredClone(command.verificationAttachments);
    }
    if (dailyPayment) {
      // 日常费用付款与工资明细同形：核实只落这一笔，费用级三态由明细派生，无需另存。
      // 这里整域深拷贝再写回：postFundsEvent 返回的 dailyExpenses 与入参是同一个引用，
      // 就地改会让调用方手里的「改动前」快照跟着变，收付保护就比不出差异了。
      const expenses = structuredClone(result.payload.dailyExpenses || []);
      const found = dailyExpensePaymentOf({ dailyExpenses: expenses }, item.sourceId);
      found.payment.status = 'verified';
      found.payment.verifiedBy = userId;
      found.payment.verifiedAt = new Date().toISOString();
      found.payment.version = (found.payment.version || 1) + 1;
      found.payment.reviewHistory = [...(found.payment.reviewHistory || []), { action: 'verified', actorId: userId, at: found.payment.verifiedAt }];
      result.payload.dailyExpenses = expenses;
      event.evidenceFingerprint = previewFundsHistory(result.payload, { includePosted: true }).pending.find(value => value.key === item.key).fingerprint;
      event.verificationAttachments = structuredClone(command.verificationAttachments);
    }
    if (borrowing) {
      const record = result.payload.funds.borrowingRecords.find(value => value.id === borrowing.id);
      record.status = 'verified';
      record.version = (record.version || 1) + 1;
      record.reviewVersion = (record.reviewVersion || 0) + 1;
      record.verifiedBy = userId;
      record.verifiedAt = new Date().toISOString();
      record.verificationAttachments = structuredClone(command.verificationAttachments || []);
      event.verificationAttachments = structuredClone(command.verificationAttachments);
    }
    if (['supplierPayment', 'customerRefund', 'supplierRefund'].includes(item.sourceType) && command.verificationAttachments?.length) event.verificationAttachments = structuredClone(command.verificationAttachments);
    if (command.supplement) event.evidenceSupplement = structuredClone(command.supplement);
    result.payload.funds.audit.at(-1).reason = command.reason.trim();
    if (review) result.payload.funds[reviewKey][paymentId] = { ...review, status: 'verified', version: review.version + 1, verifiedBy: userId, verifiedAt: new Date().toISOString(), verificationAttachments: structuredClone(command.verificationAttachments) };
  }
  return result;
}

export function protectReconciledFundsHistory(current, next, approvedReplacementEventId = null) {
  const events = current?.funds?.events || [];
  const replaced = new Set(events.filter(event => ['accountReallocationReversal', 'businessCorrectionReversal'].includes(event.type)).map(event => event.reversesEventId));
  if (approvedReplacementEventId) {
    const reversal = next?.funds?.events?.find(event => event.type === 'businessCorrectionReversal' && event.reversesEventId === approvedReplacementEventId);
    if (!reversal || events.some(event => event.id === reversal.id)) throw new Error('缺少本次受控更正冲销证据');
    protectReconciledFundsHistory(next, next);
  }
  const revoked = new Set(events.filter(event => event.type === 'fundsReconciliationReversal').map(event => event.reversesEventId));
  const revokedNext = new Set((next?.funds?.events || []).filter(event => event.type === 'fundsReconciliationReversal').map(event => event.reversesEventId));
  const verified = events.filter(event => event.evidenceFingerprint && !replaced.has(event.id) && !revoked.has(event.id) && !isVoided(event) && event.id !== approvedReplacementEventId);
  if (!verified.length) return;
  const candidates = new Map(previewFundsHistory(next, { includePosted: true }).pending.map(item => [item.key, item]));
  // New rows receive server-owned display numbers after posting. Older events
  // therefore hash evidence without those numbers; never relax business fields.
  const unnumbered = new Map(previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.map(item => [item.key, item]));
  const currentCandidates = new Map(previewFundsHistory(current, { includePosted: true }).pending.map(item => [item.key, item]));
  const currentUnnumbered = new Map(previewFundsHistory(current, { includePosted: true, omitRecordNumbers: true }).pending.map(item => [item.key, item]));
  for (const event of verified) {
    if (revokedNext.has(event.id)) continue;
    const key = JSON.stringify([event.sourceType, event.sourceId]);
    const candidate = candidates.get(key);
    if (!candidate) {
      // Rows the preview never surfaced before are legacy inconsistencies, not edits:
      // only a row that used to be visible and is now gone counts as tampering.
      if (!currentCandidates.has(key) && !currentUnnumbered.has(key)) continue;
      throw Object.assign(new Error(event.historical ? '已核实入账的历史收付不可直接修改或删除，请先撤销核实后再修改' : '已入账收付不可直接修改或删除，请先撤销核实后再修改'), { status: 400 });
    }
    if (candidate.fingerprint !== event.evidenceFingerprint && unnumbered.get(key)?.fingerprint !== event.evidenceFingerprint) throw Object.assign(new Error(event.historical ? '已核实入账的历史收付不可直接修改或删除，请先撤销核实后再修改' : '已入账收付不可直接修改或删除，请先撤销核实后再修改'), { status: 400 });
  }
}

// Reverses a verified reconciliation without deleting the original event or entries.
export function revokeFundsReconciliation(payload, userId, command) {
  historyActor(payload, userId);
  if (!command || command.type !== 'funds.reconcile.revoke' || typeof command.operationId !== 'string' || !command.operationId.trim()) throw new Error('撤销核实请求不正确');
  if (typeof command.reason !== 'string' || !command.reason.trim() || command.reason.length > 500) throw new Error('请填写撤销原因（最多500字）');
  const state = fundsAccountState(payload);
  const previous = state.operations?.[command.operationId];
  const signature = createHash('sha256').update(JSON.stringify({ userId, command })).digest('hex');
  if (previous) {
    if (previous.fingerprint !== signature) throw new Error('同一操作编号不能用于不同请求');
    return { payload, replay: true, result: previous.result };
  }
  const original = (state.events || []).find(event => event.id === command.eventId && event.evidenceFingerprint && !event.reversesEventId);
  if (!original || !activeFundsEvent(payload, original.sourceType, original.sourceId) || original.id !== activeFundsEvent(payload, original.sourceType, original.sourceId).id) throw new Error('原核实记录不存在或已撤销');
  if (directPostingSources.has(original.sourceType)) throw new Error('该来源已登记即入账，不能撤销核实');
  if (command.version !== state.version || command.eventVersion !== original.version) throw new Error('资金核实状态已变化，请刷新');
  const originalEntries = (state.entries || []).filter(entry => entry.eventId === original.id);
  if (!originalEntries.length) throw new Error('原资金分录不存在');
  const now = new Date().toISOString();
  const reversal = { id: randomUUID(), version: 1, type: 'fundsReconciliationReversal', reversesEventId: original.id, sourceType: original.sourceType, sourceId: original.sourceId, actorId: userId, at: now, reason: command.reason.trim() };
  const entries = originalEntries.map(entry => ({ ...entry, id: randomUUID(), eventId: reversal.id, reversesEntryId: entry.id, amountMinor: -entry.amountMinor, kind: 'reversal' }));
  const next = structuredClone(state);
  next.events = [...(next.events || []), reversal];
  next.entries = [...(next.entries || []), ...entries];
  next.version++;
  next.audit = [...(next.audit || []), { id: randomUUID(), actorId: userId, at: now, type: command.type, reason: command.reason.trim(), eventIds: [reversal.id] }];
  next.operations = { ...(next.operations || {}), [command.operationId]: { fingerprint: signature, result: { version: next.version, eventIds: [reversal.id] } } };
  // 打回待核实要落到业务对象上，而工资明细不在资金状态里，所以统一在整份载荷上落笔。
  // 工资域必须深拷贝：撤销是纯函数，不能就地改调用方传进来的记录。
  // 业务对象都不在资金状态里，统一在整份载荷上落笔；域对象必须深拷贝，撤销是纯函数。
  const nextPayload = { ...payload, funds: next,
    ...(payload.payroll ? { payroll: structuredClone(payload.payroll) } : {}),
    ...(payload.dailyExpenses ? { dailyExpenses: structuredClone(payload.dailyExpenses) } : {}) };
  if (original.sourceType === 'customerReceipt') {
    const id = original.sourceId.startsWith('payment:') ? original.sourceId.slice('payment:'.length) : null;
    if (id && next.receiptReviews?.[id]) next.receiptReviews[id] = { ...next.receiptReviews[id], status: 'pending', version: next.receiptReviews[id].version + 1, verifiedBy: undefined, verifiedAt: undefined };
  }
  if (original.sourceType === 'costPayment') {
    const id = original.sourceId.startsWith('cost:') ? original.sourceId.slice('cost:'.length) : null;
    if (id && next.costPaymentReviews?.[id]) next.costPaymentReviews[id] = { ...next.costPaymentReviews[id], status: 'pending', version: next.costPaymentReviews[id].version + 1, verifiedBy: undefined, verifiedAt: undefined };
  }
  if (original.sourceType === 'payrollPayment') {
    // 工资付款是记录下的一笔笔明细：撤销只把被撤销的那一笔打回待核实，
    // 清掉核实人与核实时间，记录级状态随后按笔级重算。
    const found = payrollPaymentOf(nextPayload, original.sourceId);
    if (found) {
      found.payment.status = 'pending';
      found.payment.version = (found.payment.version || 1) + 1;
      found.payment.verifiedBy = undefined;
      found.payment.verifiedAt = undefined;
      found.record.status = payrollRecordStatus(found.record);
    }
  }
  if (original.sourceType === 'dailyExpensePayment') {
    // 与工资分支对称：只把被撤销的那一笔打回待核实、清核实人与核实时间、版本加一；
    // 费用级付款状态是派生的，按剩余明细读出来自然就是重算后的结果。
    const found = dailyExpensePaymentOf(nextPayload, original.sourceId);
    if (found) {
      found.payment.status = 'pending';
      found.payment.version = (found.payment.version || 1) + 1;
      found.payment.verifiedBy = undefined;
      found.payment.verifiedAt = undefined;
      found.payment.reviewHistory = [...(found.payment.reviewHistory || []), { action: 'revoked', actorId: userId, at: now, reason: command.reason.trim() }];
    }
  }
  if (original.sourceType === 'borrowing') {
    const id = original.sourceId.startsWith('borrowing:') ? original.sourceId.slice('borrowing:'.length) : null;
    const record = (next.borrowingRecords || []).find(item => item.id === id);
    if (record) {
      record.status = 'pending';
      record.version = (record.version || 1) + 1;
      record.reviewVersion = (record.reviewVersion || 0) + 1;
      record.verifiedBy = undefined;
      record.verifiedAt = undefined;
    }
  }
  return { payload: nextPayload, replay: false, result: { version: next.version, eventIds: [reversal.id] } };
}
