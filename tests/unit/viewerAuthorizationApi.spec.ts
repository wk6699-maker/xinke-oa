import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('viewer grants cannot authorize legacy or inventory writes through HTTP', async () => {
  const api = await inventoryFixture(18791);
  try {
    const state = (await api.request('/api/state')).body;
    const next = structuredClone(state.payload);
    next.users.find(user => user.id === 'operator').role = '查看者';
    next.permissionGroups[0].permissions.push('feeEdit', 'inventoryProducts');
    const setup = await api.request('/api/state', { payload: next }, 'PUT', { 'if-match': String(state.version) });
    expect(setup.status, JSON.stringify(setup.body)).toBe(200);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    expect(login.status).toBe(200);
    const headers = { cookie: login.response.headers.get('set-cookie')!.split(';')[0] };
    expect((await api.request('/api/inventory', undefined, 'GET', headers)).status).toBe(200);
    const current = (await api.request('/api/state', undefined, 'GET', headers)).body;
    const records = structuredClone(current.payload.records);
    records[0].fee = 1;
    const denied = await api.request('/api/state/records', { items: records }, 'PUT', { ...headers, 'if-match': String(current.version) });
    expect(denied.status).toBe(403);
    expect((await api.request('/api/inventory/commands', { operationId: 'viewer-write', type: 'product.save', data: { code: 'P', name: 'Test', unit: '台' } }, 'POST', headers)).status).toBe(403);
    const after = (await api.request('/api/state')).body;
    expect(after.version).toBe(current.version);
    expect(after.payload.records[0].fee).toBe(1000);
  } finally { await api.close(); }
}, 30000);
