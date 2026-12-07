import { describe, expect, it } from 'vitest';
import { profitLossContext, profitLossTotals } from '../../src/services/inventoryProfitLoss';
import type { InventoryData } from '../../src/types/inventory';

describe('库存损益', () => {
  it('按分汇总收益损失，保留退款冲回抵消', () => {
    expect(profitLossTotals([{ amount: 1333.33 }, { amount: 166.67 }, { amount: -166.67 }]))
      .toEqual({ income: 1500, loss: 166.67, net: 1333.33 });
    expect(profitLossTotals([{ amount: 0.1 }, { amount: 0.2 }]).net).toBe(0.3);
    expect(profitLossTotals([])).toEqual({ income: 0, loss: -0, net: 0 });
  });
  it('历史记录不根据金额正负猜测原因或操作员', () => {
    const data = { documents: [], products: [], suppliers: [], clients: [] } as unknown as InventoryData;
    const item = { id: 'p', documentId: 'd', kind: 'supplierReturn', amount: -10, date: '2026-11-15' };
    expect(profitLossContext(data, item).reason).toBe('历史记录（原因未记录）');
    expect(profitLossContext(data, { ...item, event: 'refundDelete' }).reason).toBe('删除退款冲回');
  });
});
