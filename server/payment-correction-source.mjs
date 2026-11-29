import { previewFundsHistory } from './funds-history.mjs';
import { validateCustomerPayments } from './customer-payment-validation.mjs';
import { customerReturnBalances } from './customer-refunds.mjs';
import { randomUUID } from 'node:crypto';
import { calculateSalary } from './payroll.mjs';

const fail = message => { throw new Error(message); };
export const paymentCorrectionTypes = ['supplierPayment.correct', 'dailyExpensePayment.correct', 'customerReceipt.correct', 'costPayment.correct', 'customerRefund.correct', 'supplierRefund.correct', 'payrollPayment.correct'];
export const paymentCorrectionSources = ['supplierPayment', 'dailyExpensePayment', 'customerReceipt', 'costPayment', 'customerRefund', 'supplierRefund', 'payrollPayment'];
export function paymentMinor(value) {
  if (!/^\d+(\.\d{1,2})?$/.test(String(value))) fail('付款金额不正确');
  const [whole, fraction = ''] = String(value).split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) fail('付款金额超出安全范围');
  return Number(result);
}

// Resolve by exact source identity; product, date and amount are never matching keys.
export function paymentCorrectionSource(payload, event) {
  let matches;
  if (event.sourceType === 'supplierPayment') {
    matches = (payload.inventory?.documents || []).flatMap(document =>
      (document.supplierPayments || []).filter(payment => `purchase:${document.id}:${payment.id}` === event.sourceId)
        .map(payment => ({ document, payment, targetId: document.id })));
  } else if (event.sourceType === 'dailyExpensePayment') {
    matches = (payload.dailyExpenses || []).flatMap(expense =>
      (expense.paymentRecords || []).filter(payment => `expense:${expense.id}:${payment.id}` === event.sourceId)
        .map(payment => ({ expense, payment, targetId: expense.id })));
  } else if (event.sourceType === 'payrollPayment') {
    matches = (payload.payroll?.records || []).filter(record => `payroll:${record.id}` === event.sourceId && record.status === 'paid')
      .map(record => ({ payrollRecord: record, payment: { ...record, amount: record.net }, targetId: record.id }));
  } else if (event.sourceType === 'customerReceipt') {
    matches = (payload.payments || []).filter(payment => `payment:${payment.id}` === event.sourceId && payment.amount > 0 && !payment.inventoryRefund)
      .map(payment => ({ receiptPayload: payload, payment, targetId: payment.docId }));
  } else if (['customerRefund', 'supplierRefund'].includes(event.sourceType)) {
    matches = (payload.inventory?.refunds || []).filter(refund => `refund:${refund.id}` === event.sourceId
      && refund.status !== 'cancelled' && Boolean(refund.supplierId) === (event.sourceType === 'supplierRefund'))
      .map(payment => ({ refundPayload: payload, payment, targetId: payment.sourceId }));
  } else if (event.sourceType === 'costPayment') {
    const allocations = (payload.costs || []).flatMap(cost => (cost.paymentRecords || [])
      .filter(payment => `cost:${payment.id}` === event.sourceId).map(payment => ({ cost, payment })));
    if (!allocations.length) fail('原成本付款不存在');
    const first = allocations[0].payment;
    const ids = first.costIds;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length
      || allocations.some(({ cost, payment }) => !ids.includes(cost.id) || JSON.stringify(payment.costIds) !== JSON.stringify(ids))) fail('原成本付款分摊身份不一致');
    const costs = ids.map(id => {
      const candidates = payload.costs.filter(cost => cost.id === id);
      if (candidates.length !== 1 || candidates[0].supplier?.trim() !== first.supplier?.trim()) fail('原成本不存在、重复或供应商已变化');
      return candidates[0];
    });
    matches = [{ costPayload: payload, costs, allocations, payment: { ...first, amount: first.totalAmount, allocations: allocations.map(({ cost, payment }) => ({ costId: cost.id, payment: structuredClone(payment) })) }, targetId: first.id }];
  } else fail('不支持该业务的付款金额更正');
  if (matches.length !== 1) fail('原付款业务来源不存在或不唯一');
  const context = matches[0];
  if (context.document && (context.document.kind !== 'purchase' || context.document.status !== 'confirmed')) fail('原采购单已失效');
  const evidence = previewFundsHistory(payload, { includePosted: true }).pending.filter(item => item.sourceType === event.sourceType && item.sourceId === event.sourceId);
  // Older events precede display-number assignment; all business evidence remains protected.
  const matchesEvidence = evidence.length === 1 && (evidence[0].fingerprint === event.evidenceFingerprint
    || previewFundsHistory(payload, { includePosted: true, omitRecordNumbers: true }).pending
      .some(item => item.sourceType === event.sourceType && item.sourceId === event.sourceId && item.fingerprint === event.evidenceFingerprint));
  if (!matchesEvidence || evidence[0].issues.length || paymentMinor(context.payment.amount) !== event.amountMinor) fail('原付款业务证据已变化');
  return context;
}

export function changePaymentAmount(context, target, originalAmount, actor = {}) {
  if (context.payrollRecord) {
    const salary = calculateSalary(actor.salaryAmounts || {});
    if (paymentMinor(salary.net) !== target) fail('更正实发金额须与工资项目计算一致');
    const record = context.payrollRecord;
    if (!Number.isSafeInteger(record.version) || record.version === Number.MAX_SAFE_INTEGER) fail('工资版本异常');
    Object.assign(record, salary, { version: record.version + 1, operatorId: actor.userId, operatorName: actor.userName, updatedAt: actor.now });
    context.payment = { ...record, amount: record.net };
  } else if (context.document) {
    const document = context.document;
    const total = BigInt(paymentMinor(document.supplierPaidAmount)) - BigInt(originalAmount) + BigInt(target);
    const offsets = (document.supplierOffsets || []).reduce((sum, item) => sum + BigInt(paymentMinor(item.amount)), 0n);
    const payable = document.lines.reduce((sum, line) => sum + BigInt(line.amount), 0n);
    if (total < 0n || total > BigInt(Number.MAX_SAFE_INTEGER) || total + offsets > payable) fail('更正付款超过采购应付金额或汇总异常');
    if (!Number.isSafeInteger(document.version) || document.version === Number.MAX_SAFE_INTEGER) fail('采购单版本异常');
    document.supplierPaidAmount = Number(total) / 100;
    document.version++;
  } else if (context.expense) {
    const total = context.expense.paymentRecords.reduce((sum, item) => sum + BigInt(paymentMinor(item.amount)), 0n) - BigInt(originalAmount) + BigInt(target);
    if (total < 0n || total > BigInt(paymentMinor(context.expense.amount))) fail('更正付款超过日常费用应付金额');
  } else if (context.receiptPayload) {
    const payload = context.receiptPayload;
    const payment = context.payment;
    if ((payload.clients || []).filter(item => item.id === payment.clientId).length !== 1) fail('收款客户不存在或身份不唯一');
    const records = (payload.records || []).filter(item => item.clientId === payment.clientId && item.docId === payment.docId);
    if (!records.length || records.some(item => item.reversed)) fail('回款关联费用单据不存在或已撤销');
    const next = { ...payload, payments: payload.payments.map(item => item === payment ? { ...item, amount: target / 100 } : item) };
    validateCustomerPayments(payload, next);
    const collected = records.reduce((sum, item) => sum + BigInt(paymentMinor(item.paid)), 0n)
      + next.payments.filter(item => item.clientId === payment.clientId && item.docId === payment.docId)
        .reduce((sum, item) => sum + (item.amount < 0 ? -1n : 1n) * BigInt(paymentMinor(Math.abs(item.amount))), 0n);
    if (collected < 0n) fail('更正后收款不足以覆盖已登记退款');
  } else if (context.refundPayload) {
    const payload = context.refundPayload;
    const refund = context.payment;
    const inventory = payload.inventory;
    const documents = inventory.documents.filter(item => item.id === refund.sourceId
      && item.kind === (refund.supplierId ? 'supplierReturn' : 'customerReturn') && item.status === 'confirmed');
    if (documents.length !== 1) fail('原退货单不存在、已失效或身份不唯一');
    const document = documents[0];
    if (refund.supplierId) {
      if (document.supplierId !== refund.supplierId) fail('退款供应商与退货单不一致');
      const refunds = inventory.refunds.filter(item => item.sourceId === document.id && item.supplierId === refund.supplierId && item.status !== 'cancelled');
      const before = refunds.reduce((sum, item) => sum + BigInt(paymentMinor(item.amount)), 0n);
      if (before !== BigInt(paymentMinor(document.received))) fail('供应商退款与累计到账不一致');
      const after = before - BigInt(originalAmount) + BigInt(target);
      const offsets = (document.supplierOffsets || []).reduce((sum, item) => sum + BigInt(paymentMinor(item.amount)), 0n);
      const expected = BigInt(paymentMinor(document.receivable));
      if (after < 0n || after + offsets > expected) fail('更正退款超过供应商应收金额');
      const cost = document.lines.reduce((sum, item) => {
        if (!Number.isSafeInteger(item.cost) || item.cost < 0) fail('退货库存成本异常');
        return sum + BigInt(item.cost);
      }, 0n);
      const allocated = settled => expected > 0n ? (cost * settled + expected / 2n) / expected : 0n;
      const delta = after - before - (allocated(after + offsets) - allocated(before + offsets));
      if (delta > BigInt(Number.MAX_SAFE_INTEGER) || delta < -BigInt(Number.MAX_SAFE_INTEGER)) fail('退货价差超出安全范围');
      if (!Number.isSafeInteger(document.version) || document.version === Number.MAX_SAFE_INTEGER) fail('退货单版本异常');
      document.received = Number(after) / 100;
      document.version++;
      inventory.profitLoss ||= [];
      inventory.profitLoss.push({ id: randomUUID(), event: 'refundCorrection', refundId: refund.id, documentId: document.id, kind: 'supplierReturn', amount: Number(delta) / 100, date: refund.date, createdBy: actor.userId, createdAt: actor.now });
    } else {
      if (document.clientId !== refund.clientId || document.feeDocId !== refund.docId) fail('退款客户与退货单不一致');
      const mirrors = (payload.payments || []).filter(item => item.id === refund.id && item.inventoryRefund);
      if (mirrors.length !== 1 || paymentMinor(-mirrors[0].amount) !== originalAmount) fail('客户退款镜像不一致');
      const candidate = { ...payload, payments: payload.payments.filter(item => item !== mirrors[0]) };
      const withoutOriginal = { ...inventory, refunds: inventory.refunds.filter(item => item !== refund) };
      const balance = customerReturnBalances(candidate, withoutOriginal, refund.clientId, refund.docId).find(item => item.id === document.id);
      if (!balance || target > paymentMinor(balance.refundable)) fail('更正退款超过客户可退余额');
      if (!Number.isSafeInteger(refund.version || 1) || refund.version === Number.MAX_SAFE_INTEGER) fail('退款版本异常');
      mirrors[0].amount = -target / 100;
      refund.version = (refund.version || 1) + 1;
    }
    refund.updatedBy = actor.userId;
    refund.updatedAt = actor.now;
  } else if (context.costPayload) {
    const id = context.payment.id;
    let remaining = BigInt(target);
    const changes = context.costs.map(cost => {
      const otherPaid = (cost.paymentRecords || []).filter(payment => payment.id !== id)
        .reduce((sum, payment) => sum + BigInt(paymentMinor(payment.amount)), 0n);
      const available = BigInt(paymentMinor(cost.amount)) - otherPaid;
      if (available < 0n) fail('其他付款已超过成本应付金额');
      const amount = available < remaining ? available : remaining;
      remaining -= amount;
      const original = context.allocations.find(item => item.cost === cost)?.payment || context.allocations[0].payment;
      const records = (cost.paymentRecords || []).filter(payment => payment.id !== id);
      if (amount > 0n) records.push({ ...original, amount: Number(amount) / 100, totalAmount: target / 100 });
      return { cost, records, status: otherPaid + amount === BigInt(paymentMinor(cost.amount)) ? 'paid' : 'unpaid', amount: Number(amount) };
    });
    if (remaining > 0n) fail('更正付款超过所选成本应付金额');
    context.fundsAllocations = changes.filter(item => item.amount > 0).map(item => ({ sourceId: item.cost.id, amountMinor: item.amount }));
    for (const { cost, records, status } of changes) {
      cost.paymentRecords = records;
      cost.paymentStatus = status;
    }
    context.payment.totalAmount = target / 100;
    context.payment.allocations = changes.filter(item => item.amount > 0).map(item => ({ costId: item.cost.id, payment: structuredClone(item.records.find(payment => payment.id === id)) }));
  } else fail('付款更正来源不正确');
  context.payment.amount = target / 100;
}
