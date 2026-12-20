import { createHash } from 'node:crypto';
import { fundsAccountState } from './funds-accounts.mjs';
import { purchasePaymentEvidence } from './purchase-payment-evidence.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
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

// 已入账收付的证据指纹保护：来源业务被改动（金额、日期、方式、账户等）就拒绝整包保存。
// 票 05：核实/驳回/撤销核实已下线，提示不再引导用户去「撤销核实」。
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
  // 票 06：已入账收付的修改与删除会通过受控命令作废原事件。作废已由资金层校验余额非负，
  // 这里把「在新载荷里已作废的原事件」视为放行，否则修改/删除永远过不了整包写保护。
  const voidedNext = new Set((next?.funds?.events || []).filter(event => isVoided(event)).map(event => event.id));
  const verified = events.filter(event => event.evidenceFingerprint && !replaced.has(event.id) && !revoked.has(event.id) && !isVoided(event) && event.id !== approvedReplacementEventId && !voidedNext.has(event.id));
  if (!verified.length) return;
  const candidates = new Map(previewFundsHistory(next, { includePosted: true }).pending.map(item => [item.key, item]));
  // 新登记的行在入账后由服务端补发展示编号，旧事件因此按不带编号的证据计算指纹；业务字段不放宽。
  const unnumbered = new Map(previewFundsHistory(next, { includePosted: true, omitRecordNumbers: true }).pending.map(item => [item.key, item]));
  const currentCandidates = new Map(previewFundsHistory(current, { includePosted: true }).pending.map(item => [item.key, item]));
  const currentUnnumbered = new Map(previewFundsHistory(current, { includePosted: true, omitRecordNumbers: true }).pending.map(item => [item.key, item]));
  const conflict = () => Object.assign(new Error('已入账收付不可直接修改或删除'), { status: 400 });
  for (const event of verified) {
    if (revokedNext.has(event.id)) continue;
    const key = JSON.stringify([event.sourceType, event.sourceId]);
    const candidate = candidates.get(key);
    if (!candidate) {
      // 预览从未出现过的历史不一致不算篡改；原先可见、现在消失才算。
      if (!currentCandidates.has(key) && !currentUnnumbered.has(key)) continue;
      throw conflict();
    }
    if (candidate.fingerprint !== event.evidenceFingerprint && unnumbered.get(key)?.fingerprint !== event.evidenceFingerprint) throw conflict();
  }
}
