/**
 * 采购结算：按行付款状态汇总应付/已付/欠款，并计算供应商冲抵与退货未收金额。
 */
import type { InventoryDocument } from '../types/inventory';

export function supplierOffsetAmount(document: InventoryDocument) {
  return (document.supplierOffsets || []).reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;
}

export function supplierReturnRemaining(document: InventoryDocument) {
  return Math.max(0, Math.round((document.receivable || 0) * 100) - Math.round((document.received || 0) * 100) - Math.round(supplierOffsetAmount(document) * 100)) / 100;
}

export function purchaseSettlement(document: InventoryDocument) {
  if (document.kind !== 'purchase' || document.status !== 'confirmed') return null;
  let payable = 0, paid = 0;
  let known = true;
  for (const line of document.lines) {
    const amount = line.amount ?? Math.round(Number(line.quantity) * Number(line.unitPrice || 0) * 100);
    payable += amount;
    const status = line.supplierPaymentStatus ?? document.supplierPaymentStatus;
    if (status === 'paid') paid += amount;
    else if (status !== 'onAccount') known = false;
  }
  if (document.supplierPaidAmount !== undefined) {
    paid = Math.round(document.supplierPaidAmount * 100);
    known = true;
  }
  return { payable: payable / 100, paid: known ? paid / 100 : undefined, debt: known ? Math.max(0, payable - paid - Math.round(supplierOffsetAmount(document) * 100)) / 100 : undefined };
}
