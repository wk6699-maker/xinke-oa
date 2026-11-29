import { legacyInvoiceModel } from './invoice-model.mjs';

// Legacy entries stay authoritative for legacy identities; native allocations
// are projected only for readers, never written back into invoiceEntries.
export function invoiceRegistryModel(inventory) {
  const model = legacyInvoiceModel(inventory);
  const registry = inventory.invoiceRegistry;
  if (!registry) return model;
  const legacyIds = new Set(registry.legacyEntries.map(entry => entry.id));
  const native = registry.model.invoices.filter(invoice => !legacyIds.has(invoice.id));
  const nativeIds = new Set(native.map(invoice => invoice.id));
  model.invoices.push(...structuredClone(native));
  model.allocations.push(...structuredClone(registry.model.allocations.filter(allocation => nativeIds.has(allocation.invoiceId))));
  return model;
}

export function invoiceRegistryEntries(inventory, payload) {
  const entries = structuredClone(inventory.invoiceEntries || []);
  const registry = inventory.invoiceRegistry;
  if (!registry) return entries;
  const legacyIds = new Set(registry.legacyEntries.map(entry => entry.id));
  for (const invoice of registry.model.invoices) {
    if (legacyIds.has(invoice.id)) continue;
    for (const allocation of registry.model.allocations.filter(item => item.invoiceId === invoice.id)) {
      const manualType = ['fee', 'cost'].includes(allocation.sourceType);
      const document = manualType ? null : (inventory.documents || []).find(item => item.id === allocation.documentId);
      const line = document?.lines?.find(item => item.id === allocation.sourceId);
      const record = manualType ? (payload?.[allocation.sourceType === 'fee' ? 'records' : 'costs'] || []).find(item => item.id === allocation.sourceId && item.docId === allocation.documentId) : null;
      entries.push({
        ...structuredClone(invoice), id: allocation.id, registryInvoiceId: invoice.id,
        documentId: allocation.documentId, lineId: allocation.sourceId,
        sourceType: allocation.sourceType, sourceId: allocation.sourceId,
        ...(manualType ? {
          partyName: allocation.sourceType === 'fee'
            ? (payload?.clients || []).find(item => item.id === invoice.partyId)?.company
            : (payload?.supplierEntities || []).find(item => item.id === invoice.partyId)?.name,
          productName: (allocation.sourceType === 'fee' ? record?.feeType : record?.costType) || (allocation.sourceType === 'fee' ? '客户费用' : '客户成本'),
        } : {}),
        productId: line?.productId || '', kind: invoice.direction === 'purchase' ? 'purchase' : 'dispatch',
        amount: allocation.amountMinor / 100,
        ...(manualType ? {} : { quantity: allocation.quantityUnits / 10 ** allocation.quantityPrecision }),
        clientId: manualType ? record?.clientId : document?.clientId,
        supplierId: manualType ? record?.invoiceSupplierId : document?.supplierId,
        feeDocId: manualType ? record?.docId : document?.feeDocId,
        ...(invoice.status === 'voided' ? { voidedAt: invoice.voidedAt } : {}),
      });
    }
  }
  return entries;
}
