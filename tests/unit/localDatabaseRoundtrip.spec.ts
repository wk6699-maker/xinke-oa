import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

function utcTimestamp(value: string) {
  return Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
}

describe('local database application roundtrip', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(18931); }, 20000);
  afterAll(async () => { await api?.close(); });

  it('persists the same UTC update instant returned by a successful write', async () => {
    const state = (await api.request('/api/state')).body;
    const start = Date.now();
    const saved = await api.request('/api/state/payments', { items: state.payload.payments }, 'PUT', { 'if-match': String(state.version) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const loaded = (await api.request('/api/state')).body;
    expect(utcTimestamp(loaded.updatedAt)).toBe(utcTimestamp(saved.body.updatedAt));
    expect(utcTimestamp(loaded.updatedAt)).toBeGreaterThanOrEqual(start);
    expect(utcTimestamp(loaded.updatedAt)).toBeLessThanOrEqual(Date.now());
  });

  it('allows only one concurrent state write at the same version', async () => {
    const state = (await api.request('/api/state')).body;
    const results = await Promise.all([1, 2].map(() => api.request('/api/state/payments', { items: state.payload.payments }, 'PUT', { 'if-match': String(state.version) })));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect((await api.request('/api/state')).body.version).toBe(state.version + 1);
  });

  it('restores newly written Chinese data, its version and timestamp', async () => {
    const created = await api.command({ type: 'product.save', data: { code: 'RESTORE-NEW', name: '恢复演练新商品', unit: '台' } });
    expect(created.status).toBe(200);
    const before = (await api.request('/api/state')).body;
    await api.restoreBackup();
    const after = (await api.request('/api/state')).body;
    expect(after.version).toBe(before.version);
    expect(after.payload).toEqual(before.payload);
    expect(utcTimestamp(after.updatedAt)).toBe(utcTimestamp(before.updatedAt));
    expect((await api.request('/api/inventory')).body.products.find(item => item.code === 'RESTORE-NEW')?.name).toBe('恢复演练新商品');
  });
});
