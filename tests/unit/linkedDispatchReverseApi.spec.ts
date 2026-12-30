import { describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

/**
 * 关联费用出库（mode=linked）在费用单收过款、退过款之后仍必须能撤销并冲回成本；
 * 删除走既有链路：撤销 → 编辑成草稿 → 取消草稿 → 删除已取消单据。
 * 走真实 HTTP 命令入口（inventoryFixture 起独立服务与临时库）。
 */
describe('关联费用出库撤销与删除（HTTP）', () => {
  it('费用单已有收款与退款时仍可撤销，成本冲回且费用单原样不动', async () => {
    const api = await inventoryFixture(18800);
    try {
      await api.updatePersistedPayload(payload => {
        payload.records[0].paid = 400;
        payload.payments.push({ id: 'receipt-1', docId: 'fee', clientId: 'client', amount: 400, method: '现金', paymentDate: '2026-10-12' });
        payload.inventory = { ...(payload.inventory || {}), refunds: [{ id: 'refund-1', docId: 'fee', clientId: 'client', amount: 100 }] };
      });
      const product = await api.command({ type: 'product.save', data: { code: 'R1', name: '关联出库路由器', unit: '台', precision: 0, purchasePrice: '200', salePrice: '400' } });
      expect(product.status, JSON.stringify(product.body)).toBe(200);
      const opening = await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: product.body.result.id, quantity: '5', unitPrice: '200' }] } });
      expect(opening.status).toBe(200);
      expect((await api.command({ type: 'document.confirm', data: { id: opening.body.result.id, version: 1 } })).status).toBe(200);
      const draft = await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', date: '2026-10-12', employee: '经理', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '400' }] } });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
      const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
      let state = await api.readPersistedPayload();
      expect(state.costs.filter(item => item.docId === 'fee').reduce((sum, item) => sum + item.amount, 0)).toBe(200);
      const reversed = await api.command({ type: 'document.reverse', data: { id: draft.body.result.id, version: 2 } });
      expect(reversed.status, JSON.stringify(reversed.body)).toBe(200);
      expect(reversed.body.result.status).toBe('reversed');
      state = await api.readPersistedPayload();
      expect(state.costs.filter(item => item.docId === 'fee').reduce((sum, item) => sum + item.amount, 0)).toBe(0);
      expect(state.records[0]).toMatchObject({ fee: 1000, paid: 400 });
      expect(state.payments).toHaveLength(1);
      expect(state.inventory.refunds).toHaveLength(1);
      const view = await api.request('/api/inventory');
      const balance = view.body.balances.find(item => item.productId === product.body.result.id);
      expect(balance.quantity).toBe(5);
      // 删除：撤销 → 编辑（reversed 可再保存成草稿）→ 取消草稿 → 删除
      const saved = await api.command({ type: 'document.save', data: { ...draft.body.result, status: 'reversed', version: reversed.body.result.version } });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const cancelled = await api.command({ type: 'document.cancel', data: { id: draft.body.result.id, version: saved.body.result.version } });
      expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
      const deleted = await api.command({ type: 'document.delete', data: { id: draft.body.result.id, version: cancelled.body.result.version } });
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
      state = await api.readPersistedPayload();
      expect(state.inventory.documents.some(item => item.id === draft.body.result.id)).toBe(false);
    } finally {
      await api.close();
    }
  }, 30000);
});
