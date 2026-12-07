import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

it('rejects malformed or unauthenticated commands and commits concurrent retries only once', async () => {
  const api = await inventoryFixture(18829);
  try {
    const before = (await api.request('/api/state')).body;
    const endpoint = `${api.baseURL}/api/clients/client/delete`;
    expect((await fetch(endpoint, { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await fetch(endpoint, { method: 'POST', headers: { cookie: api.cookie }, body: '{' })).status).toBe(400);
    expect((await api.request('/api/clients/client/delete', { operationId: '', expectedVersion: before.version })).status).toBe(400);
    expect((await api.request('/api/state')).body).toEqual(before);
    const command = { operationId: randomUUID(), expectedVersion: before.version };
    const results = await Promise.all([api.request('/api/clients/client/delete', command), api.request('/api/clients/client/delete', command)]);
    expect(results.some(result => result.status === 200)).toBe(true);
    expect(results.every(result => [200, 409].includes(result.status))).toBe(true);
    expect((await api.request('/api/clients/client/delete', command)).status).toBe(200);
    const after = (await api.request('/api/state')).body;
    expect(after.payload.clients).toEqual([]);
    expect(after.payload.auditLogs.filter(item => item.entityId === 'client' && item.action === 'delete')).toHaveLength(1);
  } finally { await api.close(); }
}, 30000);

it('preserves files outside the upload directory when attachment identity is forged', async () => {
  const api = await inventoryFixture(18830);
  try {
    const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    const before = (await api.request('/api/state')).body;
    before.payload.records[0].attachments = [{ ...upload.body.attachment, id: '../state.sqlite', url: '/uploads/../state.sqlite' }];
    const setup = await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(before.version) });
    expect(setup.status).toBe(200);
    const result = await api.request('/api/clients/client/delete', { operationId: randomUUID(), expectedVersion: setup.body.version });
    expect(result.status).toBe(200);
    expect(result.body.result.cleanupPending).toBe(true);
    expect((await api.request('/api/state')).status).toBe(200);
    expect((await api.request(upload.body.attachment.url)).status).toBe(200);
  } finally { await api.close(); }
}, 30000);

it('keeps the customer and voucher intact when committing fails', async () => {
  const api = await inventoryFixture(18824);
  try {
    const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    const before = (await api.request('/api/state')).body;
    before.payload.records[0].attachments = [upload.body.attachment];
    const setup = await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(before.version) });
    const snapshot = (await api.request('/api/state')).body;
    const command = { operationId: randomUUID(), expectedVersion: setup.body.version };
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/clients/client/delete', command)).status).toBe(503);
      expect((await api.request('/api/state')).body).toEqual(snapshot);
      expect((await api.request(upload.body.attachment.url)).status).toBe(200);
    });
    expect((await api.request('/api/clients/client/delete', command)).status).toBe(200);
  } finally { await api.close(); }
}, 30000);

it('recovers a failed cleanup after restart without another deletion log', async () => {
  const api = await inventoryFixture(18825);
  try {
    const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    const before = (await api.request('/api/state')).body;
    before.payload.records[0].attachments = [upload.body.attachment];
    const setup = await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(before.version) });
    const path = join(dirname(api.database), 'uploads', upload.body.attachment.id);
    unlinkSync(path);
    mkdirSync(path);
    const command = { operationId: randomUUID(), expectedVersion: setup.body.version };
    const result = await api.request('/api/clients/client/delete', command);
    expect(result.status).toBe(200);
    expect(result.body.result.cleanupPending).toBe(true);
    expect(result.body.payload.clients).toEqual([]);
    rmSync(path, { recursive: true });
    writeFileSync(path, 'recovered');
    await new Promise(resolve => setTimeout(resolve, 2200));
    await api.restoreBackup();
    const replay = await api.request('/api/clients/client/delete', command);
    expect(replay.status).toBe(200);
    expect(replay.body.result.cleanupPending).toBe(false);
    expect(replay.body.payload.auditLogs.filter(item => item.entityId === 'client')).toHaveLength(1);
  } finally { await api.close(); }
}, 30000);

it('rejects stale snapshots and direct array deletion and preserves unrelated pending edits', async () => {
  const api = await inventoryFixture(18826);
  try {
    const before = (await api.request('/api/state')).body;
    const direct = await api.request('/api/state/clients', { items: [] }, 'PUT', { 'if-match': String(before.version) });
    expect(direct.status).toBe(409);
    const command = { operationId: randomUUID(), expectedVersion: before.version };
    expect((await api.request('/api/clients/client/delete', command)).status).toBe(200);
    expect((await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(before.version) })).status).toBe(409);
    const latest = (await api.request('/api/state')).body;
    expect((await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(latest.version) })).status).toBe(409);
    latest.payload.customerLifecycle = { deletedClientIds: [], operations: {}, cleanup: [] };
    latest.payload.customerInfos.push({ id: 'unrelated', clientId: 'other', name: 'Local edit' });
    expect((await api.request('/api/state', { payload: latest.payload }, 'PUT', { 'if-match': String(latest.version) })).status).toBe(200);
    const after = (await api.request('/api/state')).body;
    expect(after.payload.deletedClientIds).toEqual(['client']);
    expect(after.payload.customerInfos[0].name).toBe('Local edit');
    expect(after.payload).not.toHaveProperty('customerLifecycle');
  } finally { await api.close(); }
}, 30000);

it('checks every cascade grant and refuses viewer or disabled users through direct HTTP', async () => {
  const api = await inventoryFixture(18827);
  try {
    const state = (await api.request('/api/state')).body;
    state.payload.permissionGroups[0].permissions.push('clientDelete');
    expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const headers = { cookie: login.response.headers.get('set-cookie')!.split(';')[0] };
    for (const role of ['操作员', '查看者', '停用']) {
      const before = (await api.request('/api/state')).body;
      if (role !== '操作员') {
        const user = before.payload.users.find(item => item.id === 'operator');
        user.role = role === '查看者' ? role : '操作员';
        user.status = role === '停用' ? '停用' : '正常';
        before.payload.permissionGroups[0].permissions.push('feeDelete');
        expect((await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(before.version) })).status).toBe(200);
      }
      const snapshot = (await api.request('/api/state')).body;
      const result = await api.request('/api/clients/client/delete', { operationId: randomUUID(), expectedVersion: snapshot.version }, 'POST', headers);
      expect(result.status, role).toBe(403);
      expect((await api.request('/api/state')).body).toEqual(snapshot);
    }
  } finally { await api.close(); }
}, 30000);

it('rechecks newly created inventory references rather than deleting with an old version', async () => {
  const api = await inventoryFixture(18828);
  try {
    const product = await api.command({ type: 'product.save', data: { code: 'P', name: 'Product', unit: '台' } });
    const before = (await api.request('/api/state')).body;
    const draft = await api.command({ type: 'document.save', data: { kind: 'dispatch', clientId: 'client', mode: 'linked', feeDocId: 'fee', date: '2026-10-13', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '10' }] } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect((await api.request('/api/clients/client/delete', { operationId: randomUUID(), expectedVersion: before.version })).status).toBe(409);
    const latest = (await api.request('/api/state')).body;
    const denied = await api.request('/api/clients/client/delete', { operationId: randomUUID(), expectedVersion: latest.version });
    expect(denied.status).toBe(409);
    expect(denied.body.error).toContain('库存');
    expect((await api.request('/api/state')).body).toEqual(latest);
    expect((await api.request('/api/inventory')).body.documents).toHaveLength(1);
  } finally { await api.close(); }
}, 30000);

it('replays a lost deletion response once and rejects operation reuse or revoked grants', async () => {
  const api = await inventoryFixture(18823);
  try {
    const before = (await api.request('/api/state')).body;
    const command = { operationId: randomUUID(), expectedVersion: before.version };
    const result = await api.request('/api/clients/client/delete', command);
    expect(result.status).toBe(200);
    const replay = await api.request('/api/clients/client/delete', command);
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.replay).toBe(true);
    expect(replay.body.payload.auditLogs.filter(item => item.entityId === 'client')).toHaveLength(1);
    expect((await api.request('/api/clients/other/delete', command)).status).toBe(409);
    const state = (await api.request('/api/state')).body;
    const payload = structuredClone(state.payload);
    payload.users.find(item => item.id === 'admin').status = '停用';
    expect((await api.request('/api/state', { payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
    expect((await api.request('/api/clients/client/delete', command)).status).toBe(403);
  } finally { await api.close(); }
}, 30000);

it('cleans committed attachments but preserves a shared voucher', async () => {
  const api = await inventoryFixture(18822);
  try {
    const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    const unique = await api.request('/api/uploads', { name: 'unique.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    const before = (await api.request('/api/state')).body;
    const payload = structuredClone(before.payload);
    payload.clients.push({ ...payload.clients[0], id: 'other', company: 'Other' });
    payload.records[0].attachments = [upload.body.attachment, unique.body.attachment];
    payload.records.push({ ...payload.records[0], id: 'other-fee', clientId: 'other', attachments: [upload.body.attachment] });
    const setup = await api.request('/api/state', { payload }, 'PUT', { 'if-match': String(before.version) });
    const result = await api.request('/api/clients/client/delete', { operationId: randomUUID(), expectedVersion: setup.body.version });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.result.cleanupPending).toBe(false);
    expect((await api.request(upload.body.attachment.url)).status).toBe(200);
    expect(result.body.payload.records.map(item => item.id)).toEqual(['other-fee']);
  } finally { await api.close(); }
}, 30000);

it('deletes ordinary customer ledgers together while preserving other customers', async () => {
  const api = await inventoryFixture(18821);
  try {
    const before = (await api.request('/api/state')).body;
    const payload = structuredClone(before.payload);
    payload.clients.push({ ...payload.clients[0], id: 'other', company: 'Other' });
    payload.records.push({ ...payload.records[0], id: 'other-fee', clientId: 'other' });
    payload.payments.push({ id: 'payment', clientId: 'client', docId: 'fee', amount: 10 });
    payload.costs.push({ id: 'cost', clientId: 'client', docId: 'fee', amount: 20 });
    payload.customerInfos.push({ id: 'info', clientId: 'client', name: 'Maintenance' });
    const setup = await api.request('/api/state', { payload }, 'PUT', { 'if-match': String(before.version) });
    expect(setup.status).toBe(200);
    const result = await api.request('/api/clients/client/delete', { operationId: randomUUID(), expectedVersion: setup.body.version });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const after = (await api.request('/api/state')).body;
    expect(after.payload.clients.map(item => item.id)).toEqual(['other']);
    expect(after.payload.records.map(item => item.id)).toEqual(['other-fee']);
    expect(after.payload.payments).toEqual([]);
    expect(after.payload.costs).toEqual([]);
    expect(after.payload.customerInfos).toEqual([]);
  } finally { await api.close(); }
}, 30000);

it('commits an empty customer deletion and its audit before returning success', async () => {
  const api = await inventoryFixture(18820);
  try {
    const before = (await api.request('/api/state')).body;
    const client = { ...before.payload.clients[0], id: 'empty', company: 'Empty customer' };
    const setup = await api.request('/api/state/clients', { items: [...before.payload.clients, client] }, 'PUT', { 'if-match': String(before.version) });
    expect(setup.status).toBe(200);
    const result = await api.request('/api/clients/empty/delete', { operationId: randomUUID(), expectedVersion: setup.body.version });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const after = (await api.request('/api/state')).body;
    expect(after.payload.clients.map(item => item.id)).toEqual(['client']);
    expect(after.payload.auditLogs.filter(item => item.entityId === 'empty' && item.action === 'delete')).toHaveLength(1);
    expect(after.payload.deletedClientIds).toContain('empty');
  } finally { await api.close(); }
}, 30000);
