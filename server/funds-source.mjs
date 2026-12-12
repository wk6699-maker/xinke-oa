import { permits } from './inventory.mjs';
import { purchasePaymentEvidence } from './purchase-payment-evidence.mjs';

const permissions = {
  customerReceipt: ['payment'], customerRefund: ['customerRefunds'],
  supplierPayment: ['supplierPurchaseView', 'inventoryCost'],
  supplierRefund: ['supplierReturnView', 'inventoryCost'],
  costPayment: ['costPaymentStatistics'], payrollPayment: ['payroll'],
  dailyExpensePayment: ['dailyExpenses'], borrowing: ['borrowingView', 'borrowingEdit'],
};
const labels = {
  customerReceipt: '客户回款', customerRefund: '客户退款', supplierPayment: '采购付款',
  supplierRefund: '供应商退款', costPayment: '成本付款', payrollPayment: '工资发放',
  dailyExpensePayment: '日常费用付款', borrowing: '借款',
};

function readableNumber(value) {
  if (typeof value !== 'string') return '';
  const number = value.trim().replace(/^FK-(\d{8})-0(\d{4})$/, 'FK$1$2');
  if (/^\d{11,13}$/.test(number) || /^[A-Z]{1,5}-?\d{8}-?\d{4,5}$/.test(number)) return number;
  return /^sale-(\d{11,13})-\d+$/.exec(number)?.[1] || '';
}

// Build references from exact business identities, not user-controlled labels or fuzzy matches.
export function fundsSourceIndex(payload, userId, { forHistory = false } = {}) {
  const user = payload.users?.find(item => item.id === userId && item.status === '正常');
  const index = new Map();
  function add(type, sourceId, record, payment = record) {
    if (!record?.id || !user || !permissions[type] || user.role !== '管理员' && !(forHistory && permits(payload, userId, 'fundsHistoryView')) && !permissions[type].every(permission => permits(payload, userId, permission))) return;
    const key = JSON.stringify([type, sourceId]);
    const label = type === 'borrowing' ? `借款·${record?.type || ''}` : labels[type];
    const source = index.get(key) || { type, id: sourceId, label: labels[type], records: [], counterpartyName: '', note: '' };
    if (type === 'borrowing') source.label = label;
    const supplier = (payload.supplierEntities || []).find(item => item.id === record.supplierId)?.name?.trim()
      || record.supplierName?.trim()
      || record.supplier?.trim()
      || payment.supplierName?.trim()
      || payment.supplier?.trim();
    const client = (payload.clients || []).find(item => item.id === record.clientId);
    const borrower = type === 'borrowing' ? (payload.funds?.borrowers || []).find(item => item.id === record.borrowerId) : null;
    const name = type === 'borrowing' ? record.borrowerName?.trim() || borrower?.name?.trim()
      : type === 'costPayment' ? payment.supplier?.trim() || record.supplier?.trim()
      : type === 'supplierPayment' || type === 'supplierRefund' ? supplier
      : type === 'customerReceipt' || type === 'customerRefund' ? client?.company?.trim()
      : type === 'payrollPayment' ? record.employeeName?.trim()
      : type === 'dailyExpensePayment' ? record.reimburser?.trim()
      : '';
    const note = payment.note?.trim() || record.note?.trim();
    const linkedDocument = record.sourceId && (payload.inventory?.documents || []).find(item => item.id === record.sourceId);
    const sourceNumber = [payment.recordNumber, record.docId, record.recordNumber, linkedDocument?.id, linkedDocument?.recordNumber, record.id].map(readableNumber).find(Boolean) || '';
    if (name && !source.counterpartyName.split('；').includes(name)) source.counterpartyName = [source.counterpartyName, name].filter(Boolean).join('；');
    if (note && !source.note.split('；').includes(note)) source.note = [source.note, note].filter(Boolean).join('；');
    source.records.push({
      id: record.id, documentId: record.docId || record.id, paymentId: payment.id,
      clientId: record.clientId || null, date: type === 'borrowing' ? record.occurredOn : payment.paymentDate || payment.date || null,
      sourceNumber, counterpartyName: name || '', note: note || '',
      ...(record.sourceId ? { inventoryDocumentId: record.sourceId } : {}),
    });
    index.set(key, source);
  }
  for (const payment of payload.payments || []) {
    if (!payment.inventoryRefund) add(payment.amount < 0 ? 'customerRefund' : 'customerReceipt', `payment:${payment.id}`, payment);
  }
  for (const record of payload.records || []) if (record.paid > 0) add('customerReceipt', `base:${record.id}`, record);
  for (const cost of payload.costs || []) {
    for (const payment of cost.paymentRecords || []) add('costPayment', `cost:${payment.id}`, cost, payment);
  }
  for (const document of payload.inventory?.documents || []) {
    if (document.kind !== 'purchase' || document.status !== 'confirmed') continue;
    for (const payment of purchasePaymentEvidence(document, payload)) add('supplierPayment', `purchase:${document.id}:${payment.id}`, document, payment);
  }
  for (const refund of payload.inventory?.refunds || []) {
    if (refund.status !== 'cancelled') add(refund.supplierId ? 'supplierRefund' : 'customerRefund', `refund:${refund.id}`, refund);
  }
  // 工资只采纳已核实的付款明细，未核实的不进资金余额；
  // 核实页要展示待核实与已驳回的明细，因此 forHistory 时收全部明细，身份字段仍取自记录。
  for (const record of payload.payroll?.records || []) {
    const payments = (record.paymentRecords || []).filter(payment => forHistory || payment.status === 'verified');
    for (const payment of payments) {
      add('payrollPayment', `payroll:${record.id}:${payment.id}`, record, { ...payment, note: payment.note || record.note });
    }
    // 旧版资金事件只写了记录级 sourceId（没有笔级后缀）。只有单笔明细时才能无歧义地回退，
    // 多笔记录下记录级身份指向不明，宁可留空也不猜。
    if (payments.length === 1) add('payrollPayment', `payroll:${record.id}`, record, { ...payments[0], note: payments[0].note || record.note });
  }
  for (const expense of payload.dailyExpenses || []) {
    const payments = expense.paymentRecords || [];
    for (const payment of payments) add('dailyExpensePayment', `expense:${expense.id}:${payment.id}`, expense, payment);
    // 与工资同理：旧版事件只有记录级 sourceId，单笔明细时才能无歧义回退。
    if (payments.length === 1) add('dailyExpensePayment', `expense:${expense.id}`, expense, payments[0]);
  }
  for (const record of payload.funds?.borrowingRecords || []) {
    if (record?.status === 'deleted') continue;
    add('borrowing', `borrowing:${record.id}`, record);
  }
  return index;
}
