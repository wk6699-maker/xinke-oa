import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

describe('customer cost permissions independent of inventory prices', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(18849); }, 20000);
  afterAll(async () => { await api?.close(); });

  it('returns granted customer costs and preserves sync without granting inventory prices or writes', async () => {
    await api.request('/api/inventory');
    const state = (await api.request('/api/state')).body;
    const cost = { id: 'manual-cost', clientId: 'client', docId: 'fee', amount: 120, note: 'service cost' };
    const payload = { ...state.payload, costs: [cost], permissionGroups: state.payload.permissionGroups.map(group => ({ ...group, permissions: [...group.permissions, 'cost', 'clientProfitAnalysis'] })) };
    expect((await api.request('/api/state', { payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const headers = { cookie: login.response.headers.get('set-cookie')!.split(';')[0] };
    const visible = (await api.request('/api/state', undefined, 'GET', headers)).body;
    expect(visible.payload.costs).toHaveLength(1);
    expect(visible.payload.costs[0]).toMatchObject(cost);
    expect((await api.request('/api/inventory', undefined, 'GET', headers)).body.permissions).not.toContain('inventoryCost');
    const unchanged = await api.request('/api/state', { payload: visible.payload }, 'PUT', { ...headers, 'if-match': String(visible.version) });
    expect(unchanged.status, JSON.stringify(unchanged.body)).toBe(200);
    const fresh = (await api.request('/api/state', undefined, 'GET', headers)).body;
    const changed = await api.request('/api/state/costs', { items: [{ ...cost, amount: 1 }] }, 'PUT', { ...headers, 'if-match': String(fresh.version) });
    expect(changed.status).toBe(403);
    expect((await api.request('/api/state')).body.payload.costs).toEqual(visible.payload.costs);
  });
});
