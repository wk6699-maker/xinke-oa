/**
 * 发票来源解析：把费用、成本、采购行、出库行映射为可开票来源，校验权限、单据状态与剩余额度。
 */
import { invoiceLineTotals, invoiceRequired } from '../../shared/invoice-ledger.mjs';
import { invoiceQuantityUnits } from '../../shared/invoice-model.mjs';
import type { InventoryData } from '../types/inventory';

export type BusinessInvoiceSource = { sourceType: 'fee' | 'cost' | 'purchaseLine' | 'dispatchLine'; sourceId: string; documentId: string };
export type InvoiceSourceSelection = BusinessInvoiceSource & { recordNumber?: string; direction: 'purchase' | 'customer'; partyId: string; expectedMinor: number; version: number; label: string; remainingMinor?: number; remainingQuantity?: number };

export function businessInvoiceSource(data: InventoryData, source: BusinessInvoiceSource): InvoiceSourceSelection | undefined {
  if (!data.permissions.includes('invoiceLedgerView')) return;
  if (source.sourceType === 'fee' || source.sourceType === 'cost') {
    return data.invoiceManualSources?.find(item => item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId);
  }
  const purchase = source.sourceType === 'purchaseLine';
  const required = purchase ? ['inventoryPurchaseView', 'inventoryCost'] : ['inventoryDispatchView', 'inventorySalePrice', 'clients'];
  if (!required.every(permission => data.permissions.includes(permission))) return;
  const documents = data.documents.filter(doc => doc.id === source.documentId);
  if (documents.length !== 1) return;
  const document = documents[0];
  if (document.kind !== (purchase ? 'purchase' : 'dispatch') || document.status !== 'confirmed') return;
  const lines = document.lines.filter(line => line.id === source.sourceId);
  if (!source.sourceId || lines.length !== 1) return;
  const line = lines[0];
  const partyId = purchase ? document.supplierId : document.clientId;
  if (!partyId || !invoiceRequired(line.invoiceStatus) || !Number.isSafeInteger(line.amount) || line.amount! < 0 || !Number.isSafeInteger(document.version) || document.version < 1) return;
  const products = data.products.filter(item => item.id === line.productId);
  if (products.length !== 1) return;
  const product = products[0];
  if (!product || !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0) return;
  try { invoiceQuantityUnits(line.quantity, product.precision); } catch { return; }
  // 票 41：采购收票登记数量按千分位精度计算剩余；客户开票仍按商品精度。
  const quantity = purchase ? Math.round(Number(line.quantity) * 1000) : Number(line.quantity);
  // Include legacy registrations in the same remaining quota as native allocations.
  const totals = invoiceLineTotals(data.invoiceEntries || [], document.id, line.productId, line.id, document.lines.filter(item => item.productId === line.productId).length === 1);
  return { ...source, recordNumber: line.recordNumber, direction: purchase ? 'purchase' : 'customer', partyId, expectedMinor: line.amount!, version: document.version,
    label: `${product.name} ${product.specification}`, remainingMinor: Math.max(0, line.amount! - totals.amount), remainingQuantity: purchase ? Math.max(0, quantity - totals.quantity) / 1000 : Math.max(0, quantity - totals.quantity / 1000) };
}
