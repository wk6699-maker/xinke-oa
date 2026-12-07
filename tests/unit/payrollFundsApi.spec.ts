import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { salaryFields } from '../../server/payroll.mjs';

it('salary submission waits for verification, then posts atomically and idempotently over HTTP', async () => {
  const api = await inventoryFixture(19412);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'salary-account', version: 1, data: { name: 'Salary fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    await api.request('/api/payroll/commands', { type: 'employeeCreate', name: '仓管' });
    const salary = await api.request('/api/payroll/commands', { type: 'save', data: { employeeId: 'operator', month: '2026-11', ...Object.fromEntries(salaryFields.map((key: string) => [key, 0])), base: 60, accountId: account.body.result.account.id, method: '现金', paymentDate: '2026-11-15' } });
    expect(salary.status, JSON.stringify(salary.body)).toBe(200);
    expect(salary.body.result).toMatchObject({ status: 'pending', fundsSubmitted: true, accountId: account.body.result.account.id });
    for (const type of ['submit', 'approve', 'reject']) expect((await api.request('/api/payroll/commands', { type, id: salary.body.result.id, version: salary.body.result.version })).status).toBe(403);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    const ledgerUrl = `/api/funds/ledger?accountId=${account.body.result.account.id}`;
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);
    expect((await api.request('/api/payroll/commands', { type: 'pay', id: salary.body.result.id, version: salary.body.result.version, paymentDate: '2026-11-15' })).status).toBe(400);
    expect((await api.request('/api/payroll')).body.records[0].status).toBe('pending');
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);
    const proof = await api.request('/api/uploads', { name: 'salary.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(proof.status).toBe(201);
    const history = (await api.request('/api/funds/history')).body;
    const item = history.pending.find((row: { sourceType: string }) => row.sourceType === 'payrollPayment');
    expect(item).toMatchObject({ amountMinor: 6000, status: 'pending' });
    const command = { type: 'funds.reconcile', operationId: 'salary-issue', version: history.version, sourceVersion: 1, reviewVersion: item.receiptReview.version, key: item.key, fingerprint: item.fingerprint, reason: 'Verified salary', verificationAttachments: [proof.body.attachment], splits: [{ accountId: account.body.result.account.id, amountMinor: 6000 }] };
    expect((await api.request('/api/funds/commands', { ...command, verificationAttachments: [] })).status).toBe(400);
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/funds/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/payroll')).body.records[0].status).toBe('pending');
      expect((await api.request(ledgerUrl)).body.entries).toHaveLength(0);
    });
    const results = await Promise.all([api.request('/api/funds/commands', command), api.request('/api/funds/commands', command)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    expect((await api.request('/api/payroll')).body.records[0]).toMatchObject({ status: 'paid', accountId: account.body.result.account.id });
    expect((await api.request('/api/funds/history')).body.verified).toContainEqual(expect.objectContaining({ sourceType: 'payrollPayment' }));
    expect((await api.request(ledgerUrl)).body).toMatchObject({ closingMinor: 4000 });
    expect((await api.request(ledgerUrl)).body.entries).toHaveLength(1);
    expect((await api.request('/api/funds/commands', command, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
