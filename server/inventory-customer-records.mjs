import { customerReturnBalances } from './customer-refunds.mjs';
import { invoiceRequired, invoiceTypes } from '../shared/invoice-ledger.mjs';

// Older inventory commands created customer ledger rows without display metadata.
export function syncInventoryCustomerRecords(payload) {
  if (!payload?.inventory) return payload;
  const documents = new Map((payload.inventory.documents || []).map(item => [item.id, item]));
  const users = new Map((payload.users || []).map(item => [item.id, item]));
  const returnsByFee = new Map();
  const refundBalancesByFee = new Map();
  // 收款按「客户|单据」索引一次：旧实现在每条销售记录里 filter 整张 payments 表，
  // 是 O(records × payments)。索引保持原数组顺序，与旧 filter 的结果一致。
  const paymentsByRecord = new Map();
  for (const payment of payload.payments || []) {
    // 与旧 filter 的 `payment.amount > 0` 同一判定（Number 语义），非数字与 NaN 都跳过。
    if (!(Number(payment.amount) > 0)) continue;
    const key = JSON.stringify([payment.clientId, payment.docId]);
    const list = paymentsByRecord.get(key);
    if (list) list.push(payment);
    else paymentsByRecord.set(key, [payment]);
  }
  for (const document of documents.values()) {
    if (document.kind !== 'customerReturn' || document.status !== 'confirmed') continue;
    const source = documents.get(document.sourceId);
    if (!source || source.kind !== 'dispatch' || !document.feeDocId) continue;
    const actor = users.get(document.confirmedBy);
    const key = JSON.stringify([document.clientId, document.feeDocId]);
    if (!refundBalancesByFee.has(key)) {
      const inventory = { ...payload.inventory, refunds: payload.inventory.refunds || [] };
      refundBalancesByFee.set(key, new Map(customerReturnBalances(payload, inventory, document.clientId, document.feeDocId).map(item => [item.id, item.refundAmount])));
    }
    const entries = returnsByFee.get(key) || [];
    entries.push({
      id: document.id, date: document.date, confirmedAt: document.confirmedAt,
      amount: (document.lines || []).reduce((sum, line) => sum + Number(line.amount || 0), 0) / 100,
      refundAmount: refundBalancesByFee.get(key).get(document.id) || 0,
      reducesFee: source.mode === 'sale', note: document.note || '',
      operatorId: document.confirmedBy,
      operatorName: actor?.name || actor?.username || document.confirmedBy || '',
    });
    returnsByFee.set(key, entries);
  }
  for (const record of payload.records || []) {
    const entries = returnsByFee.get(JSON.stringify([record.clientId, record.docId]));
    if (entries?.length || record.customerReturns) {
      record.customerReturns = (entries || []).sort((a, b) => String(a.confirmedAt || a.date).localeCompare(String(b.confirmedAt || b.date)) || a.id.localeCompare(b.id));
    }
  }
  for (const key of ['records', 'payments', 'costs']) {
    for (const item of payload[key] || []) {
      const document = documents.get(item.sourceId);
      if (!document) continue;
      if (!item.operatorId && document.confirmedBy) {
        const actor = users.get(document.confirmedBy);
        item.operatorId = document.confirmedBy;
        item.operatorName = actor?.name || actor?.username || document.confirmedBy;
        item.operatorUpdatedAt = document.confirmedAt;
      }
      if (key !== 'records' || document.kind !== 'dispatch' || document.mode !== 'sale' || item.reversed || document.feeDocId !== item.docId) continue;
      if (document.lines?.length) item.inventoryInvoiceRequired = document.lines.some(line => invoiceRequired(line.invoiceStatus));
      if (document.lines?.length) item.invoiceRequirementLabel = [...new Set(document.lines.map(line => invoiceTypes[line.invoiceStatus] || (line.invoiceStatus === 'required' ? '需要发票' : line.invoiceStatus === 'notRequired' ? '不需要发票' : '请选择')))].join('、');
      const payments = paymentsByRecord.get(JSON.stringify([item.clientId, item.docId])) || [];
      if (!item.method) {
        const methods = payments.map(payment => payment.method).filter(Boolean);
        item.method = [...new Set(methods.length ? methods : (document.lines || []).map(line => line.paymentMethod).filter(Boolean))].join('、');
      }
      if (!item.paymentDate) {
        const received = Number(item.paid || 0) + payments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100;
        const expectedDates = (document.lines || []).filter(line => line.paymentStatus !== 'paid').map(line => line.expectedPaymentDate ?? document.expectedPaymentDate ?? '').filter(Boolean).sort();
        item.paymentDate = received >= item.fee && item.fee > 0 ? document.date : expectedDates[0] || '';
      }
    }
  }
  return payload;
}
