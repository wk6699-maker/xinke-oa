import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('daily expense payments persist atomically and cannot be forged through ordinary saves', async () => {
  const api = await inventoryFixture(19413);
  try {
    const state = (await api.request('/api/state')).body;
    state.payload.dailyExpenses = [{ id: 'daily', docId: 'DAY-1', amount: 100, reimburser: '测试报销人', attachments: [] }];
    expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'daily-account', version: 1, data: { name: 'Daily fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    const context = await api.request('/api/daily-expense-payment?id=daily');
    expect(context.status, JSON.stringify(context.body)).toBe(200);
    const command = { type: 'dailyExpense.pay', operationId: 'daily-payment', data: { id: 'daily', fingerprint: context.body.fingerprint, amount: '60', date: '2026-11-15', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId: account.body.result.account.id, amountMinor: 6000 }] } };
    const ledger = `/api/funds/ledger?accountId=${account.body.result.account.id}`;
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/inventory/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/daily-expense-payment?id=daily')).body.paidMinor).toBe(0);
      expect((await api.request(ledger)).body.entries).toHaveLength(0);
    });
    const first = await api.request('/api/inventory/commands', command);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect((await api.request('/api/inventory/commands', command)).body.replay).toBe(true);
    expect((await api.request('/api/daily-expense-payment?id=daily')).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000 });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 4000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(1);
    for (const change of ['paymentRecords', 'amount', 'delete']) {
      const current = (await api.request('/api/state')).body;
      if (change === 'paymentRecords') current.payload.dailyExpenses[0].paymentRecords = [];
      else if (change === 'amount') current.payload.dailyExpenses[0].amount = 200;
      else current.payload.dailyExpenses = [];
      expect((await api.request('/api/state', { payload: current.payload }, 'PUT', { 'if-match': String(current.version) })).status).toBe(400);
    }
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/daily-expense-payment?id=daily', undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request('/api/inventory/commands', command, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
