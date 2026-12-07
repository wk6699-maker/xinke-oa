import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('rejects concurrent overcollection and full-state bypass without changing saved data', async () => {
  const api = await inventoryFixture(18965);
  try {
    const initial = (await api.request('/api/state')).body;
    const payment = (id: string) => ({ id, clientId: 'client', docId: 'fee', amount: 600, date: '2026-11-22', method: '现金', note: '', attachments: [] });
    const results = await Promise.all(['first', 'second'].map(id => api.request('/api/state/payments', { items: [payment(id)] }, 'PUT', { 'if-match': String(initial.version) })));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const saved = (await api.request('/api/state')).body;
    expect(saved.payload.payments).toHaveLength(1);
    const items = [...saved.payload.payments, payment('retry')];
    const rejected = await api.request('/api/state/payments', { items }, 'PUT', { 'if-match': String(saved.version) });
    expect(rejected.status).toBe(400);
    const bypass = await api.request('/api/state', { payload: { ...saved.payload, payments: items } }, 'PUT', { 'if-match': String(saved.version) });
    expect(bypass.status).toBe(400);
    const unchanged = (await api.request('/api/state')).body;
    expect(unchanged.version).toBe(saved.version);
    expect(unchanged.payload.payments).toEqual(saved.payload.payments);
    const replay = await api.request('/api/state/payments', { items: saved.payload.payments }, 'PUT', { 'if-match': String(saved.version) });
    expect(replay.status).toBe(200);
    expect((await api.request('/api/state')).body.payload.payments).toHaveLength(1);
  } finally {
    await api.close();
  }
}, 30000);
