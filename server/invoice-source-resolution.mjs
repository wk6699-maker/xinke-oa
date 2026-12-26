import { invoiceQuantityUnits } from '../shared/invoice-model.mjs';
import { invoiceRequired } from '../shared/invoice-ledger.mjs';
import { resolveCustomerInvoiceSource } from './customer-invoice-sources.mjs';

export function currentInvoiceSourceVersion(inventory, allocation, payload) {
  const collection = { fee: 'records', cost: 'costs' }[allocation?.sourceType];
  if (collection) return payload?.[collection]?.find(item => item.id === allocation.sourceId)?.invoiceSourceVersion;
  return inventory.documents?.find(item => item.id === allocation.documentId)?.version;
}

// Only the command handler supplies persisted customer state, never request data.
export function resolveInventoryInvoiceSources(inventory, allocations, requirePermission, operationPermission = 'invoiceLedgerCreate', payload) {
  if (typeof requirePermission !== 'function') throw new Error('缺少发票来源权限校验');
  requirePermission('invoiceLedgerView');
  requirePermission(operationPermission);
  if (!Array.isArray(allocations) || !allocations.length || allocations.length > 200) throw new Error('请选择1至200项业务来源');
  return allocations.map(allocation => {
    if (['fee', 'cost'].includes(allocation?.sourceType)) {
      if (!payload) throw new Error('缺少可信费用或成本来源');
      return resolveCustomerInvoiceSource(payload, allocation, requirePermission);
    }
    const kind = { purchaseLine: 'purchase', dispatchLine: 'dispatch' }[allocation?.sourceType];
    if (!kind) throw new Error('该业务来源尚未支持发票分配');
    requirePermission(kind === 'purchase' ? 'inventoryPurchaseView' : 'inventoryDispatchView');
    requirePermission(kind === 'purchase' ? 'inventoryCost' : 'inventorySalePrice');
    if (kind === 'dispatch') requirePermission('clients');
    if (typeof allocation.documentId !== 'string' || !allocation.documentId.trim()
      || typeof allocation.sourceId !== 'string' || !allocation.sourceId.trim()) throw new Error('业务来源身份不正确');
    const documents = (inventory.documents || []).filter(document => document.id === allocation.documentId);
    if (documents.length !== 1) throw new Error('来源单据缺失或身份不唯一');
    const document = documents[0];
    if (document.kind !== kind || document.status !== 'confirmed') throw new Error('请选择已确认且方向正确的业务单据');
    if (!Number.isSafeInteger(document.version) || document.version < 1 || document.version !== allocation.version) throw new Error('业务来源版本已变化，请刷新');
    const lines = (document.lines || []).filter(line => line.id === allocation.sourceId);
    if (lines.length !== 1) throw new Error('来源商品行缺失或身份不唯一');
    const line = lines[0];
    if (!invoiceRequired(line.invoiceStatus)) throw new Error('请先设置该商品为含票或需要开票');
    if (!Number.isSafeInteger(line.amount) || line.amount < 0) throw new Error('来源业务金额待核实');
    const partyId = kind === 'purchase' ? document.supplierId : document.clientId;
    if (typeof partyId !== 'string' || !partyId.trim()) throw new Error('业务往来单位缺失，请先核实');
    const products = (inventory.products || []).filter(product => product.id === line.productId);
    if (products.length !== 1 || ![0, 1, 2, 3].includes(products[0].precision)) throw new Error('来源商品或数量精度待核实');
    // 票 41：采购收票的登记数量统一按千分位精度（3 位小数）开放，不受商品精度限制；
    // 单据数量本身仍按商品精度校验。客户开票（出库）维持商品精度不变。
    const quantityPrecision = kind === 'purchase' ? 3 : products[0].precision;
    let quantityUnits;
    try {
      invoiceQuantityUnits(line.quantity, products[0].precision);
      quantityUnits = invoiceQuantityUnits(line.quantity, quantityPrecision);
    } catch { throw new Error('来源商品数量待核实'); }
    return {
      sourceType: allocation.sourceType, sourceId: line.id, documentId: document.id,
      direction: kind === 'purchase' ? 'purchase' : 'customer', partyId,
      expectedMinor: line.amount, version: document.version,
      quantityUnits, quantityPrecision,
    };
  });
}
