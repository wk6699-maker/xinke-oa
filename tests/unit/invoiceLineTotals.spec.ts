import { describe, expect, it } from 'vitest';
import { invoiceLineTotals, invoiceProductTotals } from '../../shared/invoice-ledger.mjs';

describe('发票行级数量统计', () => {
  it('金额型手工费用和成本不参与库存商品数量与金额统计', () => {
    const manual = ['fee', 'cost'].map(sourceType => ({ sourceType, documentId: 'doc', productId: 'p', lineId: 'a', kind: 'purchase', amount: 100 }));
    expect(invoiceLineTotals(manual, 'doc', 'p', 'a')).toEqual({ quantity: 0, amount: 0 });
    expect(invoiceProductTotals({ invoiceEntries: manual, documents: [] }, 'p')).toEqual({ received: 0, issued: 0, pending: 0, remaining: 0, available: 0 });
  });
  const entries = [
    { documentId: 'doc', productId: 'p', lineId: 'a', kind: 'dispatch', quantity: 2, amount: 20 },
    { documentId: 'doc', productId: 'p', lineId: 'b', kind: 'dispatch', quantity: 1, amount: 10 },
    { documentId: 'other', productId: 'p', lineId: 'a', kind: 'dispatch', quantity: 5, amount: 50 },
    { documentId: 'doc', productId: 'p', lineId: 'a', kind: 'dispatch', quantity: 9, amount: 90, voidedAt: '2026-11-20' },
  ];

  it('按单据和稳定行身份隔离，兼容未传行ID的商品汇总', () => {
    expect(invoiceLineTotals(entries, 'doc', 'p', 'a')).toEqual({ quantity: 2000, amount: 2000 });
    expect(invoiceLineTotals(entries, 'doc', 'p', 'b')).toEqual({ quantity: 1000, amount: 1000 });
    expect(invoiceLineTotals(entries, 'doc', 'p')).toEqual({ quantity: 3000, amount: 3000 });
    expect(invoiceLineTotals(entries, 'doc', 'p', undefined, false)).toEqual({ quantity: 0, amount: 0 });
  });

  it('同商品多行不会重复扣减待开票数量', () => {
    const inventory = { invoiceEntries: entries, documents: [{ id: 'doc', kind: 'dispatch', status: 'confirmed', lines: [
      { id: 'a', productId: 'p', quantity: 5, invoiceStatus: 'required' },
      { id: 'b', productId: 'p', quantity: 5, invoiceStatus: 'required' },
    ] }] };
    expect(invoiceProductTotals(inventory, 'p').pending).toBe(7);
  });

  it('唯一行兼容历史无行ID登记，多行不猜配，主票仍保留统计', () => {
    const legacy = [{ documentId: 'doc', productId: 'p', kind: 'dispatch', quantity: 2, amount: 20 }];
    expect(invoiceLineTotals(legacy, 'doc', 'p', 'a')).toEqual({ quantity: 2000, amount: 2000 });
    expect(invoiceLineTotals(legacy, 'doc', 'p', 'a', false)).toEqual({ quantity: 0, amount: 0 });
    const inventory = { invoiceEntries: legacy, documents: [{ id: 'doc', kind: 'dispatch', status: 'confirmed', lines: [
      { id: 'a', productId: 'p', quantity: 5, invoiceStatus: 'required' },
      { id: 'b', productId: 'p', quantity: 5, invoiceStatus: 'required' },
    ] }] };
    expect(invoiceProductTotals(inventory, 'p')).toMatchObject({ issued: 2, pending: 10 });
  });
});
