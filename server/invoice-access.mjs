export function canReadAllocatedInvoice(inventory, invoiceId, permits, payload) {
  if (!permits('invoiceLedgerView')) return false;
  const registry = inventory?.invoiceRegistry;
  const invoice = registry?.model?.invoices.find(item => item.id === invoiceId);
  if (!invoice || registry.legacyEntries.some(entry => entry.id === invoiceId)) return false;
  const allocations = registry.model.allocations.filter(item => item.invoiceId === invoiceId);
  if (!allocations.length) return false;
  return canReadInvoiceAllocations(inventory, allocations, permits, payload);
}

function canReadInvoiceAllocations(inventory, allocations, permits, payload) {
  if (!permits('invoiceLedgerView') || !Array.isArray(allocations) || !allocations.length) return false;
  return allocations.every(allocation => {
    const collection = { fee: 'records', cost: 'costs' }[allocation.sourceType];
    if (collection) {
      if (!permits('clients') || !permits(allocation.sourceType)) return false;
      const matches = (payload?.[collection] || []).filter(item => item.id === allocation.sourceId && item.docId === allocation.documentId);
      if (matches.length !== 1) return false;
      const record = matches[0];
      if ((payload.clients || []).filter(item => item.id === record.clientId).length !== 1) return false;
      return collection === 'records' || (payload.supplierEntities || []).filter(item => item.id === record.invoiceSupplierId).length === 1;
    }
    const kind = { purchaseLine: 'purchase', dispatchLine: 'dispatch' }[allocation.sourceType];
    const document = inventory.documents?.find(item => item.id === allocation.documentId);
    if (!kind || document?.kind !== kind || !document.lines?.some(item => item.id === allocation.sourceId)) return false;
    return kind === 'purchase'
      ? permits('inventoryPurchaseView') && permits('inventoryCost')
      : permits('inventoryDispatchView') && permits('inventorySalePrice') && permits('clients');
  });
}

export function canReadInvoiceHistory(inventory, event, permits, payload) {
  const invoiceId = event?.snapshot?.invoice?.id;
  if (!invoiceId || !canReadAllocatedInvoice(inventory, invoiceId, permits, payload)) return false;
  return [event.before, event.snapshot].every(snapshot => !snapshot?.allocations || canReadInvoiceAllocations(inventory, snapshot.allocations, permits, payload));
}
