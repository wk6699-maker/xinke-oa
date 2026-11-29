import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('maintains trusted manual source versions through full and module saves', async () => {
  const api = await inventoryFixture(18883);
  try {
    let snapshot = (await api.request('/api/state')).body;
    expect(snapshot.payload.records[0]).not.toHaveProperty('invoiceSourceVersion');
    const original = snapshot.payload.records[0];
    const updated = { ...original, invoiceRequirement: { status: 'required' }, invoiceSourceVersion: 900 };
    const moduleSave = await api.request('/api/state/records', { items: [updated] }, 'PUT', { 'if-match': String(snapshot.version) });
    expect(moduleSave.status).toBe(200);
    snapshot = (await api.request('/api/state')).body;
    expect(snapshot.payload.records[0].invoiceSourceVersion).toBe(1);

    snapshot.payload.records[0].invoiceSourceVersion = 901;
    snapshot.payload.records[0].note = 'A note does not change the invoice source';
    expect((await api.request('/api/state', { payload: snapshot.payload }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
    snapshot = (await api.request('/api/state')).body;
    expect(snapshot.payload.records[0].invoiceSourceVersion).toBe(1);

    snapshot.payload.records[0].fee = 1100;
    expect((await api.request('/api/state', { payload: snapshot.payload }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
    snapshot = (await api.request('/api/state')).body;
    expect(snapshot.payload.records[0].invoiceSourceVersion).toBe(2);

    const invalid = { ...snapshot.payload.records[0], invoiceRequirement: { status: 'required', invoiceType: 'invalid' } };
    const rejected = await api.request('/api/state/records', { items: [invalid] }, 'PUT', { 'if-match': String(snapshot.version) });
    expect(rejected.status).toBe(400);
    expect((await api.request('/api/state')).body).toEqual(snapshot);
  } finally { await api.close(); }
}, 30000);

it('exposes only stable supplier choices and requires client and cost access', async () => {
  const api = await inventoryFixture(18884);
  try {
    const created = await api.command({ type: 'supplier.save', data: { name: 'Invoice supplier', contact: 'Private contact', phone: 'Private phone' } });
    expect(created.status).toBe(200);
    const response = await api.request('/api/customer-invoice-suppliers');
    expect(response.status).toBe(200);
    expect(response.body).toContainEqual({ id: created.body.result.id, name: 'Invoice supplier', archived: false });
    expect(response.body.every(item => Object.keys(item).sort().join(',') === 'archived,id,name')).toBe(true);
    expect((await fetch(`${api.baseURL}/api/customer-invoice-suppliers`)).status).toBe(401);
    const login = await fetch(`${api.baseURL}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'operator', password: api.password }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    for (const permissions of [['clients'], ['cost'], ['clients', 'cost']]) {
      const snapshot = (await api.request('/api/state')).body;
      snapshot.payload.permissionGroups[0].permissions = permissions;
      expect((await api.request('/api/state', { payload: snapshot.payload }, 'PUT', { 'if-match': String(snapshot.version) })).status).toBe(200);
      const result = await fetch(`${api.baseURL}/api/customer-invoice-suppliers`, { headers: { cookie } });
      expect(result.status).toBe(permissions.length === 2 ? 200 : 403);
    }
  } finally { await api.close(); }
}, 30000);
