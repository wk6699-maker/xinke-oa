import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

describe('persisted business record numbers', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(19876); }, 20000);
  afterAll(async () => { await api?.close(); });

  it('serializes simultaneous creates and preserves numbers on edit and replay', async () => {
    const product = await api.command({ type: 'product.save', data: { code: 'NUMBER', name: '编号测试商品', unit: '台', precision: 0 } });
    expect(product.status).toBe(200);
    const data = { kind: 'opening', date: '2026-01-01', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '1' }] };
    const results = await Promise.all([api.command({ type: 'document.save', operationId: 'number-a', data }), api.command({ type: 'document.save', operationId: 'number-b', data })]);
    for (const response of results) expect(response.status, JSON.stringify(response.body)).toBe(200);
    const numbers = results.map(response => response.body.result.recordNumber);
    expect(numbers.every(number => /^\d{13}$/.test(number))).toBe(true);
    for (const response of results) expect(response.body.result.recordNumber).toBe(response.body.result.id);
    expect(new Set(numbers).size).toBe(2);
    const original = results[0].body.result;
    const edited = await api.command({ type: 'document.save', data: { ...original, recordNumber: 'fake', note: 'edited' } });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.result.recordNumber).toBe(original.recordNumber);
    const replay = await api.command({ type: 'document.save', operationId: 'number-b', data });
    expect(replay.body.replay).toBe(true);
    expect(replay.body.result.recordNumber).toBe(results[1].body.result.recordNumber);
    const view = await api.request('/api/inventory');
    expect(view.body.documents.find(item => item.id === original.id).recordNumber).toBe(original.recordNumber);
    const state = await api.request('/api/state');
    expect(state.body.payload.recordNumbering).toBeUndefined();
    expect(state.body.payload.records[0].recordNumber).toBeUndefined();
  });
});
