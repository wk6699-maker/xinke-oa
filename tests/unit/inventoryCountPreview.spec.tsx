import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InventoryCountPreview } from '../../src/components/InventoryCountPreview';
import type { InventoryData, InventoryLine } from '../../src/types/inventory';

const data: InventoryData = { permissions: [], products: [], suppliers: [], clients: [], documents: [], balances: [{ productId: 'p', quantity: 7, sellable: 5, pending: 2 }], devices: [], movements: [], settlements: [], refunds: [], fees: [], categories: [] };
const line: InventoryLine = { productId: 'p', quantity: 1, deviceIds: [], serials: [], sellable: '', pending: '' };

describe('盘点预览', () => {
  it('区分未填写与实盘零库存', () => {
    const blank = renderToStaticMarkup(<InventoryCountPreview data={data} lines={[line]} editing />);
    expect(blank).toContain('未填写');
    const zero = renderToStaticMarkup(<InventoryCountPreview data={data} lines={[{ ...line, sellable: '0', pending: '0' }]} editing />);
    expect(zero).not.toContain('未填写');
    expect(zero).toContain('盘亏 7');
  });
  it('确认预览使用千分位存储值，分别汇总盘盈盘亏', () => {
    const html = renderToStaticMarkup(<InventoryCountPreview data={data} lines={[{ ...line, countedSellable: 6000, countedPending: 1000 }]} />);
    expect(html).toContain('盘盈 1');
    expect(html).toContain('盘亏 1');
  });
});
