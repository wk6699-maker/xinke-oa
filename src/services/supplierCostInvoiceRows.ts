/**
 * 供应商成本发票行：从手工成本来源生成可用发票行，汇总已登记与剩余额度，不改动关联库存成本。
 */
import type { InventoryData } from '../types/inventory';

// Manual sources are permission-checked by the server and exclude inventory-linked costs.
export function supplierCostInvoiceRows(data: InventoryData) {
  if (!data.permissions.includes('invoiceLedgerView')) return [];
  const active = new Set((data.invoiceModel?.invoices || []).filter(invoice => invoice.status === 'active').map(invoice => invoice.id));
  return (data.invoiceManualSources || []).filter(source => source.sourceType === 'cost' && source.direction === 'purchase').map(source => {
    const registeredMinor = (data.invoiceModel?.allocations || []).filter(item => active.has(item.invoiceId) && item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId).reduce((sum, item) => sum + item.amountMinor, 0);
    return { ...source, registeredMinor, remainingMinor: Math.max(0, source.expectedMinor - registeredMinor) };
  });
}
