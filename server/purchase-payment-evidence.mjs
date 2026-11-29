// Recover only explicit paid-line evidence; never infer accounts for legacy purchases.
export function purchasePaymentEvidence(document, payload) {
  const payments = document.supplierPayments || [];
  if (payments.length || document.kind !== 'purchase' || document.status !== 'confirmed') return payments;
  if ((payload.funds?.events || []).some(event => event.sourceType === 'supplierPayment' && event.sourceId === `summary:${document.id}`)) return payments;
  const lines = (document.lines || []).filter(line => (line.supplierPaymentStatus ?? document.supplierPaymentStatus) === 'paid' && line.amount > 0);
  if (!lines.length || lines.some(line => !line.id || !line.paymentAccountId || !line.paymentMethod)) return payments;
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  if (document.supplierPaidAmount !== undefined && Math.round(document.supplierPaidAmount * 100) !== total) return payments;
  return lines.map(line => ({ id: `initial:${line.id}`, sourceLineId: line.id, accountId: line.paymentAccountId, amount: line.amount / 100, date: document.date, method: line.paymentMethod, note: document.note || '', attachments: [], createdBy: document.confirmedBy, createdAt: document.confirmedAt }));
}
