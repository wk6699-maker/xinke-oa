/**
 * 采购开票状态：把各行的开票类别去重汇总为单行显示文案。
 */
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import type { InventoryDocument } from '../types/inventory';

export function purchaseInvoiceStatus(document: InventoryDocument) {
  const labels: Record<string, string> = { ...invoiceTypes, included: '含票（历史未分类）', excluded: '不含票', unknown: '请选择' };
  return [...new Set(document.lines.map(line => labels[line.invoiceStatus || 'unknown'] || labels.unknown))].join(' / ') || labels.unknown;
}
