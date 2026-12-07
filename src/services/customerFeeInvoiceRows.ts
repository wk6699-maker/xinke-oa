/**
 * 客户费用发票行：从手工费用来源生成可用发票行，汇总有效发票已登记额度与剩余额度。
 */
import type { InventoryData } from '../types/inventory';

export function customerFeeInvoiceRows(data: InventoryData) {
  if (!data.permissions.includes('invoiceLedgerView')) return [];
  const active = new Set((data.invoiceModel?.invoices || []).filter(invoice => invoice.status === 'active').map(invoice => invoice.id));
  return (data.invoiceManualSources || []).filter(source => source.sourceType === 'fee' && source.direction === 'customer').map(source => {
    const registeredMinor = (data.invoiceModel?.allocations || []).filter(item => active.has(item.invoiceId) && item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId).reduce((sum, item) => sum + item.amountMinor, 0);
    return { ...source, registeredMinor, remainingMinor: Math.max(0, source.expectedMinor - registeredMinor) };
  });
}
