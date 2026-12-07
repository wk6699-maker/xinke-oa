import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

describe('工资独立接口及同步隔离', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(18893); }, 20000);
  afterAll(async () => { await api?.close(); });
  it('保存后可重新读取，通用状态不泄露且无法覆盖工资', async () => {
    expect((await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' })).status).toBe(200);
    const saved = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: 'operator', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 5000 } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await api.request('/api/payroll')).body.records[0].net).toBe(5000);
    const state = (await api.request('/api/state')).body;
    expect(state.payload).not.toHaveProperty('payroll');
    const tampered = await api.request('/api/state', { payload: { ...state.payload, payroll: { records: [] } } }, 'PUT', { 'if-match': String(state.version) });
    expect(tampered.status, JSON.stringify(tampered.body)).toBe(200);
    expect(tampered.body.payload).not.toHaveProperty('payroll');
    expect((await api.request('/api/payroll')).body.records[0].id).toBe(saved.body.result.id);
    for (const type of ['submit', 'approve', 'reject']) {
      expect((await api.request('/api/payroll/commands', { type, id: saved.body.result.id, version: 1 })).status).toBe(403);
    }
    const concurrent = await Promise.all([1, 2].map(() => api.request('/api/payroll/commands', { type: 'save', id: saved.body.result.id, version: 1, data: { ...saved.body.result, base: 5100 } })));
    expect(concurrent.map(item => item.status).sort()).toEqual([200, 409]);
  });
  it('没有工资权限的登录用户不能读取或修改，停用账号不能访问', async () => {
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    expect(login.status).toBe(200);
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/payroll', undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request('/api/payroll/commands', { type: 'delete', id: 'anything', version: 1 }, 'POST', { cookie })).status).toBe(403);
    const state = (await api.request('/api/state')).body;
    state.payload.users = state.payload.users.map((user: { id: string }) => user.id === 'operator' ? { ...user, status: '停用' } : user);
    expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
    expect((await api.request('/api/payroll', undefined, 'GET', { cookie })).status).toBe(403);
  });
});
