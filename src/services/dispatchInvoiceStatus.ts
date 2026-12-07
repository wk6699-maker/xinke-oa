/**
 * 出库开票状态：按需开票行汇总已开票数量，得出待开票/部分开票/已开票并附带未确定标记。
 */
import { invoiceLineTotals, invoiceRequired } from '../../shared/invoice-ledger.mjs';
import type { InventoryDocument, InvoiceEntry } from '../types/inventory';

export function dispatchInvoiceStatus(document: InventoryDocument, entries: InvoiceEntry[]) {
  const required = document.lines.filter(line => invoiceRequired(line.invoiceStatus));
  const unknown = document.lines.some(line => !line.invoiceStatus || line.invoiceStatus === 'unknown');
  if (!required.length) return unknown ? '未确定' : '无需发票';
  const quantities = required.map(line => ({
    expected: Math.round(Number(line.quantity) * 1000),
    issued: invoiceLineTotals(entries.filter(entry => entry.kind === 'dispatch'), document.id, line.productId, line.id,
      document.lines.filter(item => item.productId === line.productId).length === 1).quantity,
  }));
  const status = quantities.every(line => line.issued >= line.expected) ? '已开票'
    : quantities.some(line => line.issued > 0) ? '部分开票' : '待开票';
  return unknown ? `${status} / 部分未确定` : status;
}
