import { describe, expect, it } from 'vitest';
import { backfillCostPaymentStatus, COST_PAYMENT_STATUS_BACKFILL_VERSION } from '../../server/cost-payment-status-backfill.mjs';
import { inventoryFixture } from '../inventory-fixture.mjs';

const legacy = (id: string, extra: Record<string, unknown> = {}) => ({ id, docId: 'doc', clientId: 'client', amount: 100, supplier: '旧供应商', note: '', createdAt: '2026-08-26T00:00:00.000Z', attachments: [], ...extra });

describe('历史手工成本补 paymentStatus（票 22）', () => {
  it('只给缺 paymentStatus 的手工成本补 unpaid，已有状态、库存结算成本与带付款记录的记录不动', () => {
    const payload = {
      costs: [
        legacy('missing'),
        legacy('paid', { paymentStatus: 'paid' }),
        legacy('unpaid', { paymentStatus: 'unpaid' }),
        legacy('settled', { sourceId: 'dispatch-1', costType: '商品出库' }),
        legacy('with-records', { paymentRecords: [{ id: 'p1', amount: 30 }] }),
        legacy('no-supplier', { supplier: undefined }),
      ],
    };
    const { payload: next, changed } = backfillCostPaymentStatus(payload);
    expect(changed).toBe(true);
    const byId = Object.fromEntries(next.costs.map(cost => [cost.id, cost]));
    expect(byId.missing.paymentStatus).toBe('unpaid');
    expect(byId['no-supplier'].paymentStatus).toBe('unpaid');
    expect(byId.paid.paymentStatus).toBe('paid');
    expect(byId.unpaid.paymentStatus).toBe('unpaid');
    expect(byId.settled.paymentStatus).toBeUndefined();
    expect(byId['with-records'].paymentStatus).toBeUndefined();
    expect(next.costPaymentStatusBackfill.version).toBe(COST_PAYMENT_STATUS_BACKFILL_VERSION);
    expect(next.costPaymentStatusBackfill.filled).toEqual(['missing', 'no-supplier']);
    // 原 payload 不被就地修改
    expect(payload.costs[0].paymentStatus).toBeUndefined();
  });

  it('跑过一次后幂等：版本标记在，重启不再改动也不改写标记', () => {
    const first = backfillCostPaymentStatus({ costs: [legacy('missing')] });
    expect(first.changed).toBe(true);
    const second = backfillCostPaymentStatus(first.payload);
    expect(second.changed).toBe(false);
    expect(second.payload).toBe(first.payload);
  });

  it('没有成本或没有 costs 数组时不动数据', () => {
    expect(backfillCostPaymentStatus({}).changed).toBe(false);
    expect(backfillCostPaymentStatus({ costs: [] }).changed).toBe(false);
  });
});

describe('服务启动时补录历史手工成本付款状态', () => {
  it('启动后缺 paymentStatus 的手工成本变成 unpaid，并保留一次补录标记', async () => {
    const api = await inventoryFixture(19433, {
      setupPayload: payload => {
        payload.costs = [
          legacy('legacy-missing'),
          legacy('legacy-paid', { paymentStatus: 'paid', amount: 50 }),
          legacy('legacy-settled', { sourceId: 'dispatch-1', costType: '商品出库' }),
        ];
      },
    });
    try {
      const state = await api.request('/api/state');
      const costs = state.body.payload.costs;
      expect(costs.find((cost: { id: string }) => cost.id === 'legacy-missing').paymentStatus).toBe('unpaid');
      expect(costs.find((cost: { id: string }) => cost.id === 'legacy-paid').paymentStatus).toBe('paid');
      expect(costs.find((cost: { id: string }) => cost.id === 'legacy-settled').paymentStatus).toBeUndefined();
      expect(state.body.payload.costPaymentStatusBackfill.version).toBe(COST_PAYMENT_STATUS_BACKFILL_VERSION);
      const inventory = await api.request('/api/inventory');
      const expense = inventory.body.supplierExpenses.find((item: { id: string }) => item.id === 'legacy-missing');
      expect(expense.paymentStatus).toBe('unpaid');
    } finally { await api.close(); }
  });
});
