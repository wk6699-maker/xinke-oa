const cents = value => Math.round(Number(value || 0) * 100);

export function customerSettlement(payload, clientId, docId) {
  const belongs = item => item.clientId === clientId && item.docId === docId;
  const records = (payload.records || []).filter(belongs);
  // Older receipts can lack a customer ID; only use them when the fee is unambiguous.
  const uniqueClient = new Set((payload.records || []).filter(item => item.docId === docId).map(item => item.clientId)).size === 1;
  const payments = (payload.payments || []).filter(item => belongs(item) || (!item.clientId && uniqueClient && item.docId === docId));
  const revenue = records.reduce((sum, item) => sum + cents(item.fee), 0);
  const collected = records.reduce((sum, item) => sum + cents(item.paid), 0) + payments.reduce((sum, item) => sum + Math.max(0, cents(item.amount)), 0);
  const refunded = payments.reduce((sum, item) => sum + Math.max(0, -cents(item.amount)), 0);
  const received = collected - refunded;
  return { docId, clientId, revenue: revenue / 100, collected: collected / 100, refunded: refunded / 100, received: received / 100, debt: Math.max(0, revenue - received) / 100, refundable: Math.max(0, received - revenue) / 100 };
}

export function customerReturnBalances(payload, inventory, clientId, docId) {
  const settlement = customerSettlement(payload, clientId, docId);
  let available = cents(settlement.refundable);
  const refunds = inventory.refunds.filter(item => !item.supplierId && item.status !== 'cancelled' && item.clientId === clientId && item.docId === docId);
  let legacyRefunded = refunds.filter(item => !item.sourceId).reduce((sum, item) => sum + cents(item.amount), 0);
  return inventory.documents.filter(item => item.kind === 'customerReturn' && item.status === 'confirmed' && item.clientId === clientId && item.feeDocId === docId)
    .sort((a, b) => String(a.confirmedAt || a.date).localeCompare(String(b.confirmedAt || b.date)) || a.id.localeCompare(b.id))
    .map(document => {
      const source = inventory.documents.find(item => item.id === document.sourceId && item.kind === 'dispatch');
      const amount = source?.mode === 'sale' ? document.lines.reduce((sum, line) => sum + (line.requestedRefundAmount === undefined ? Number(line.amount || 0) : Math.min(Number(line.amount || 0), cents(line.requestedRefundAmount))), 0) : 0;
      const assigned = refunds.filter(item => item.sourceId === document.id).reduce((sum, item) => sum + cents(item.amount), 0);
      const legacy = Math.min(Math.max(0, amount - assigned), legacyRefunded);
      legacyRefunded -= legacy;
      const refunded = assigned + legacy;
      const refundable = Math.min(Math.max(0, amount - refunded), available);
      available -= refundable;
      return { id: document.id, refundAmount: (refunded + refundable) / 100, refunded: refunded / 100, refundable: refundable / 100, refundStatus: refundable > 0 ? refunded > 0 ? 'partial' : 'pending' : refunded > 0 ? 'refunded' : 'none' };
    });
}
