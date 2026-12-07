export const invoicePermissions = [
  { key: 'invoiceLedgerView', label: '发票台账管理' },
  { key: 'invoiceLedgerCreate', label: '登记收票与开票' },
  { key: 'invoiceLedgerEdit', label: '更正发票登记' },
  { key: 'invoiceLedgerVoid', label: '作废发票登记' },
  { key: 'invoiceLedgerDelete', label: '删除已作废发票登记' },
];

export const invoiceTypes = { vat1General: '1%普票', vat1Special: '1%专票', vat3General: '3%普票', vat3Special: '3%专票', vat6Special: '6%专票', vat9Special: '9%专票', vat13Special: '13%专票' };
export const invoiceRequired = status => ['included', 'required', ...Object.keys(invoiceTypes)].includes(status);

export function invoiceStockTotals(inventory, products = inventory.products) {
  const units = new Map();
  for (const product of products) {
    const totals = invoiceProductTotals(inventory, product.id);
    const unit = product.unit || '未设单位';
    const sum = units.get(unit) || { unit, remaining: 0, available: 0 };
    sum.remaining += Math.round(totals.remaining * 1000);
    sum.available += Math.round(totals.available * 1000);
    units.set(unit, sum);
  }
  return [...units.values()].map(sum => ({ unit: sum.unit, remaining: sum.remaining / 1000, available: sum.available / 1000 }));
}
export function invoiceLineTotals(entries, documentId, productId, lineId, includeUnassigned = true) {
  return entries.filter(entry => !['fee', 'cost'].includes(entry.sourceType) && !entry.voidedAt && entry.documentId === documentId && entry.productId === productId && (entry.lineId ? lineId ? entry.lineId === lineId : includeUnassigned : includeUnassigned))
    .reduce((sum, entry) => ({ quantity: sum.quantity + Math.round(entry.quantity * 1000), amount: sum.amount + Math.round(entry.amount * 100) }), { quantity: 0, amount: 0 });
}

export function invoiceProductTotals(inventory, productId) {
  const entries = (inventory.invoiceEntries || []).filter(entry => !['fee', 'cost'].includes(entry.sourceType) && !entry.voidedAt && entry.productId === productId);
  const received = entries.filter(entry => entry.kind === 'purchase').reduce((sum, entry) => sum + Math.round(entry.quantity * 1000), 0);
  const issued = entries.filter(entry => entry.kind === 'dispatch').reduce((sum, entry) => sum + Math.round(entry.quantity * 1000), 0);
  const required = inventory.documents.filter(doc => doc.kind === 'dispatch' && doc.status === 'confirmed')
    .flatMap(doc => doc.lines.filter(line => line.productId === productId && invoiceRequired(line.invoiceStatus)).map(line => ({ doc, line })))
    .reduce((sum, { doc, line }) => sum + Math.max(0, Math.round(Number(line.quantity) * 1000) - invoiceLineTotals(entries, doc.id, productId, line.id, doc.lines.filter(item => item.productId === productId).length === 1).quantity), 0);
  return { received: received / 1000, issued: issued / 1000, pending: required / 1000, remaining: (received - issued) / 1000, available: (received - issued - required) / 1000 };
}
