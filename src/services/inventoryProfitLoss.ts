/**
 * 库存损益：事件标签、收入/损失/净额合计，以及单据、商品与原因上下文。
 */
import type { InventoryData } from '../types/inventory';

export const profitLossEvents: Record<string, string> = {
  count: '盘点调整', scrap: '报废损失', offset: '退货冲抵采购',
  refund: '供应商退款到账', refundDelete: '删除退款冲回', refundCorrection: '供应商退款金额更正',
};

export function profitLossTotals(items: { amount: number }[]) {
  const cents = items.map(item => Math.round(item.amount * 100));
  return {
    income: cents.filter(value => value > 0).reduce((sum, value) => sum + value, 0) / 100,
    loss: -cents.filter(value => value < 0).reduce((sum, value) => sum + value, 0) / 100,
    net: cents.reduce((sum, value) => sum + value, 0) / 100,
  };
}

export function profitLossContext(data: InventoryData, item: NonNullable<InventoryData['profitLoss']>[number]) {
  const document = data.documents.find(row => row.id === item.documentId);
  const product = data.products.find(row => row.id === item.productId);
  return {
    document,
    product: product ? [product.name, product.specification].filter(Boolean).join(' / ') : '—',
    party: document?.supplierName || data.suppliers.find(row => row.id === document?.supplierId)?.name
      || data.clients.find(row => row.id === document?.clientId)?.company || '—',
    reason: (item.event && profitLossEvents[item.event]) || '历史记录（原因未记录）',
  };
}
