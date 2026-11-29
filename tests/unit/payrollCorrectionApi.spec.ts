import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { calculateSalary, salaryFields } from '../../server/payroll.mjs';

it('salary correction persists atomically and concurrent execution replays over HTTP', async () => {
  const amounts = { ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 60 };
  const api = await inventoryFixture(19432, { setupPayload(payload: any) {
    const admin = payload.users.find((user: any) => user.id === 'admin');
    for (const id of ['maker', 'reviewer', 'approver', 'cashier']) payload.users.push({ ...admin, id, username: id, name: id });
    payload.payroll = { records: [{ id: 'salary', employeeId: 'employee', employeeName: 'Fixture', month: '2026-11', status: 'approved', version: 3, ...calculateSalary(amounts) }] };
  } });
  try {
    const cookies: Record<string, string> = {};
    for (const id of ['maker', 'reviewer', 'approver', 'cashier']) {
      const login = await api.request('/api/auth/login', { identifier: id, password: api.password });
      expect(login.status).toBe(200);
      cookies[id] = login.response.headers.get('set-cookie')!.split(';')[0];
    }
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'account', version: 1, data: { name: 'Salary correction', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, enabled: true, grants: [] } });
    expect(account.status).toBe(200);
    const accountId = account.body.result.account.id;
    const paid = await api.request('/api/payroll/commands', { type: 'pay', id: 'salary', version: 3, paymentDate: '2026-11-15', method: '现金', operationId: 'salary-pay', funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const report = () => api.request(`/api/funds/ledger?accountId=${accountId}`);
    const before = (await report()).body;
    const original = (await api.request('/api/payroll')).body;
    expect(before.entries[0].canRequestAmountCorrection).toBe(true);
    const send = (type: string, data: unknown, user: string, funds?: unknown, operationId = crypto.randomUUID()) => api.request('/api/funds/commands', { type, data, operationId, ...(funds ? { funds } : {}) }, 'POST', { cookie: cookies[user] });
    const data = { eventId: before.entries[0].eventId, eventVersion: 1, amountMinor: 7000, reason: 'Verified bonus' };
    expect((await send('correction.request', { ...data, salaryAmounts: amounts }, 'maker')).status).toBe(400);
    let result = await send('correction.request', { ...data, salaryAmounts: { ...amounts, bonus: 10 } }, 'maker');
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const id = result.body.result.id;
    expect((await send('correction.review', { id, version: 1, pass: true }, 'maker')).status).not.toBe(200);
    result = await send('correction.review', { id, version: 1, pass: true }, 'reviewer');
    expect(result.status).toBe(200);
    result = await send('correction.approve', { id, version: 2, pass: true }, 'approver');
    expect(result.status).toBe(200);
    expect((await report()).body).toEqual(before);
    expect((await api.request('/api/payroll')).body).toEqual(original);
    const funds = { version: before.version, splits: [{ accountId, amountMinor: 7000 }] };
    await api.withWriteFailure(async () => {
      expect((await send('correction.execute', { id, version: 3 }, 'cashier', funds, 'failed')).status).not.toBe(200);
      expect((await report()).body).toEqual(before);
      expect((await api.request('/api/payroll')).body).toEqual(original);
    });
    const results = await Promise.all([send('correction.execute', { id, version: 3 }, 'cashier', funds, 'execute'), send('correction.execute', { id, version: 3 }, 'cashier', funds, 'execute')]);
    for (const response of results) expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(results.filter(response => response.body.replay)).toHaveLength(1);
    expect((await report()).body).toMatchObject({ closingMinor: 13000 });
    expect((await report()).body.entries).toHaveLength(3);
    const payroll = (await api.request('/api/payroll')).body;
    expect(payroll.records).toHaveLength(1);
    expect(payroll.records[0]).toMatchObject({ base: 60, bonus: 10, net: 70, version: 5, operatorId: 'cashier', month: '2026-11', paymentDate: '2026-11-15', method: '现金' });
  } finally { await api.close(); }
}, 30000);
