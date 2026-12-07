import { invoiceCommand } from './invoice-ledger.mjs';
import { refreshInvoiceRegistryLegacy } from './invoice-registry.mjs';
import { legacyInvoiceModel } from '../shared/invoice-model.mjs';

export function legacyInvoiceHistory(inventory, permits) {
  if (!inventory || !permits('invoiceLedgerView')) return [];
  const visible = entry => {
    if (!entry || (inventory.invoiceEntries || []).filter(item => item.id === entry.id).length !== 1) return false;
    if (entry.standalone) return true;
    if (!['purchase', 'dispatch'].includes(entry.kind)) return false;
    const permissions = entry.kind === 'purchase'
      ? ['inventoryPurchaseView', 'inventoryCost']
      : ['inventoryDispatchView', 'inventorySalePrice', 'clients'];
    if (!permissions.every(permits)) return false;
    const documents = (inventory.documents || []).filter(item => item.id === entry.documentId && item.kind === entry.kind);
    if (documents.length !== 1) return false;
    const lines = (documents[0].lines || []).filter(item => item.productId === entry.productId && (!entry.lineId || item.id === entry.lineId));
    return lines.length === 1;
  };
  const snapshot = entry => ({ invoice: legacyInvoiceModel({ invoiceEntries: [entry] }).invoices[0] });
  return (inventory.invoiceAudit || []).filter(event => event.entryId && visible(event.snapshot) && (!event.before || visible(event.before))).flatMap(event => {
    const current = snapshot(event.snapshot);
    const before = event.before ? snapshot(event.before) : undefined;
    return current.invoice && (!before || before.invoice) ? [{ id: event.id, type: event.type, actorId: event.actorId, createdAt: event.createdAt, reason: event.reason || event.snapshot.voidReason, snapshot: current, ...(before ? { before } : {}) }] : [];
  });
}

export function correctLegacyInvoice(inventory, userId, data, helpers) {
  helpers.requirePermission('invoiceLedgerView');
  helpers.requirePermission('invoiceLedgerEdit');
  const matches = (inventory.invoiceEntries || []).filter(item => item.id === data.entryId);
  const original = matches.length === 1 ? matches[0] : null;
  if (!original || original.voidedAt) throw new Error('发票登记不存在或已作废');
  const version = original.version ?? 1;
  if (!Number.isSafeInteger(version) || version < 1 || version === Number.MAX_SAFE_INTEGER || data.entryVersion !== version) throw new Error('发票版本已变化，请刷新');
  if (typeof data.reason !== 'string' || !data.reason.trim() || data.reason.length > 500) throw new Error('请填写更正原因（不超过500字）');
  const allowed = ['entryId', 'entryVersion', 'version', 'reason', 'date', 'number', 'quantity', 'amount', 'note', 'attachments', 'invoiceType'];
  if (Object.keys(data).some(key => !allowed.includes(key))) throw new Error('更正不能改变发票方向、往来单位或业务来源');
  if (!original.standalone) {
    for (const key of original.kind === 'purchase' ? ['inventoryPurchaseView', 'inventoryCost'] : ['inventoryDispatchView', 'inventorySalePrice', 'clients']) helpers.requirePermission(key);
  }
  // Reuse registration validation against a candidate without this invoice.
  // The caller commits only the final candidate, never this intermediate state.
  const next = structuredClone(inventory);
  next.invoiceEntries = next.invoiceEntries.filter(item => item.id !== original.id);
  if (next.invoiceRegistry) {
    next.invoiceRegistry.model.invoices = next.invoiceRegistry.model.invoices.filter(item => item.id !== original.id);
    next.invoiceRegistry.model.allocations = next.invoiceRegistry.model.allocations.filter(item => item.invoiceId !== original.id);
    next.invoiceRegistry.legacyEntries = next.invoiceRegistry.legacyEntries.filter(item => item.id !== original.id);
    refreshInvoiceRegistryLegacy(next);
  }
  const replacement = invoiceCommand(next, userId, 'invoice.add', {
    ...original, ...data, standalone: original.standalone === true,
    version: data.version,
  }, { ...helpers, requirePermission: key => helpers.requirePermission(key === 'invoiceLedgerCreate' ? 'invoiceLedgerEdit' : key) });
  Object.assign(replacement, {
    id: original.id, version: version + 1, createdBy: original.createdBy, createdAt: original.createdAt,
    updatedBy: userId, updatedAt: new Date().toISOString(),
  });
  if (!original.standalone) replacement.invoiceType = original.invoiceType;
  const index = inventory.invoiceEntries.findIndex(item => item.id === original.id);
  next.invoiceEntries.splice(next.invoiceEntries.indexOf(replacement), 1);
  next.invoiceEntries.splice(index, 0, replacement);
  return { inventory: next, result: replacement, before: structuredClone(original), reason: data.reason.trim() };
}
