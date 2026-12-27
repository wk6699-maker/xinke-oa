import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

async function operatorCookie(api: Awaited<ReturnType<typeof inventoryFixture>>) {
  const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
  expect(login.status).toBe(200);
  return login.response.headers.get('set-cookie')!.split(';')[0];
}

it('GET /api/state/version 只返回版本与更新时间，且需要登录', async () => {
  const api = await inventoryFixture(18821);
  try {
    const anonymous = await api.request('/api/state/version', undefined, 'GET', { cookie: '' });
    expect(anonymous.status).toBe(401);

    const state = (await api.request('/api/state')).body;
    const meta = await api.request('/api/state/version');
    expect(meta.status).toBe(200);
    expect(meta.body).toEqual({ version: state.version, updatedAt: state.updatedAt });
    expect(meta.body.payload).toBeUndefined();
  } finally { await api.close(); }
}, 30000);

it('模块级 PUT 改变版本号后，版本端点随之更新，且新放开的模块键可写', async () => {
  const api = await inventoryFixture(18822);
  try {
    const before = (await api.request('/api/state/version')).body;
    const saved = await api.request('/api/state/feeTypes', { items: ['服务费', '咨询费'] }, 'PUT', { 'if-match': String(before.version) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.items).toEqual(['服务费', '咨询费']);
    expect(saved.body.version).toBe(before.version + 1);
    const after = (await api.request('/api/state/version')).body;
    expect(after.version).toBe(before.version + 1);
    expect((await api.request('/api/state')).body.payload.feeTypes).toEqual(['服务费', '咨询费']);
  } finally { await api.close(); }
}, 30000);

it('用户被停用后，版本端点按新版本重新校验并拒绝旧会话', async () => {
  const api = await inventoryFixture(18823);
  try {
    const cookie = await operatorCookie(api);
    const valid = await api.request('/api/state/version', undefined, 'GET', { cookie });
    expect(valid.status).toBe(200);

    const state = (await api.request('/api/state')).body;
    const next = structuredClone(state.payload);
    next.users.find((user: { id: string }) => user.id === 'operator').status = '停用';
    const put = await api.request('/api/state', { payload: next }, 'PUT', { 'if-match': String(state.version) });
    expect(put.status, JSON.stringify(put.body)).toBe(200);

    const denied = await api.request('/api/state/version', undefined, 'GET', { cookie });
    expect(denied.status).toBe(401);
  } finally { await api.close(); }
}, 30000);
