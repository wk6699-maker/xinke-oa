import { resolveInventoryInvoiceSources } from './invoice-source-resolution.mjs';

// Generated sale fees reference dispatch lines, never a second manual invoice source.
export function saleFeeInvoiceLinks(payload, inventory, requirePermission) {
  const links = [];
  for (const record of payload.records || []) {
    if (!record.sourceId || record.reversed || (payload.records || []).filter(item => item.id === record.id).length !== 1) continue;
    const documents = (inventory.documents || []).filter(item => item.id === record.sourceId);
    if (documents.length !== 1) continue;
    const document = documents[0];
    if (document.kind !== 'dispatch' || document.status !== 'confirmed' || document.mode !== 'sale'
      || document.clientId !== record.clientId || document.feeDocId !== record.docId) continue;
    try { requirePermission('fee'); } catch { continue; }
    const sources = [];
    for (const line of document.lines || []) {
      try {
        const [source] = resolveInventoryInvoiceSources(inventory, [{ sourceType: 'dispatchLine', sourceId: line.id, documentId: document.id, version: document.version }], requirePermission, 'invoiceLedgerView', payload);
        const product = inventory.products.find(item => item.id === line.productId);
        sources.push({ sourceType: source.sourceType, sourceId: source.sourceId, documentId: source.documentId, label: `${product.name} ${product.specification || ''}`.trim() });
      } catch { /* Missing, ambiguous or unauthorized sources are not projected. */ }
    }
    if (sources.length) links.push({ sourceType: 'fee', sourceId: record.id, documentId: record.docId, sources });
  }
  return links;
}

export function costPurchaseInvoiceLinks(payload, inventory, requirePermission) {
  try {
    for (const key of ['invoiceLedgerView', 'clients', 'cost', 'inventoryDispatchView', 'inventoryPurchaseView', 'inventoryCost']) requirePermission(key);
  } catch { return []; }
  return (payload.costs || []).flatMap(record => {
    if (!record.sourceId || !record.sourceLineId || record.reversed || (payload.costs || []).filter(item => item.id === record.id).length !== 1) return [];
    const documents = (inventory.documents || []).filter(item => item.id === record.sourceId);
    if (documents.length !== 1) return [];
    const document = documents[0];
    if (document.kind !== 'dispatch' || document.status !== 'confirmed' || document.clientId !== record.clientId || document.feeDocId !== record.docId) return [];
    const lines = document.lines.filter(item => item.id === record.sourceLineId);
    if (lines.length !== 1) return [];
    const line = lines[0];
    const products = inventory.products.filter(item => item.id === line.productId);
    const sources = new Map();
    let unresolved = !products[0]?.serialized || products.length !== 1 || !Array.isArray(line.deviceIds) || line.deviceIds.length !== Number(line.quantity) || new Set(line.deviceIds).size !== line.deviceIds.length;
    if (!unresolved) for (const deviceId of line.deviceIds) {
      const devices = (inventory.devices || []).filter(item => item.id === deviceId && item.productId === line.productId);
      const purchases = devices.length === 1 ? inventory.documents.filter(item => item.id === devices[0].sourceId && item.kind === 'purchase' && item.status === 'confirmed') : [];
      const purchase = purchases.length === 1 ? purchases[0] : undefined;
      const receipts = (purchase?.lines || []).filter(item => item.productId === line.productId && item.receivedDeviceIds?.includes(deviceId));
      if (!purchase || receipts.length !== 1) { unresolved = true; continue; }
      try {
        const [source] = resolveInventoryInvoiceSources(inventory, [{ sourceType: 'purchaseLine', sourceId: receipts[0].id, documentId: purchase.id, version: purchase.version }], requirePermission, 'invoiceLedgerView', payload);
        sources.set(JSON.stringify([source.documentId, source.sourceId]), { sourceType: source.sourceType, sourceId: source.sourceId, documentId: source.documentId, label: `采购来源 ${purchase.id} · ${products[0].name} ${products[0].specification || ''}`.trim() });
      } catch { unresolved = true; }
    }
    return [{ sourceType: 'cost', sourceId: record.id, documentId: record.docId, sources: [...sources.values()], message: unresolved ? '部分或全部采购收票来源待核实；不按相同商品推断。采购来源登记不代表本笔成本全部有票。' : '按序列号实际入库来源查看采购收票；金额仅计入采购来源，不重复计入成本。' }];
  });
}
