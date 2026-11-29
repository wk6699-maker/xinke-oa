import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('reallocates atomically over HTTP with rollback, concurrent replay and authorization', async () => {
  const api = await inventoryFixture(19389);
  try {
    const data = { name: 'Correction A', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 0, enabled: true, grants: [] };
    const a = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'a', version: 1, data });
    const b = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'b', version: 2, data: { ...data, name: 'Correction B' } });
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    const proof = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    await api.updatePersistedPayload(payload => {
      payload.payments = [{ id: 'correction-receipt', amount: 12, paymentDate: '2026-11-02', method: '现金' }];
      payload.funds.receiptReviews = { 'correction-receipt': { status: 'pending', version: 1, accountId: a.body.result.account.id, history: [] } };
    });
    const preview = (await api.request('/api/funds/history')).body;
    const item = preview.pending.find((value: { sourceId: string }) => value.sourceId === 'payment:correction-receipt');
    const verified = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'verify', version: preview.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: 'Fixture evidence', reviewVersion: 1, verificationAttachments: [proof.body.attachment], splits: [{ accountId: a.body.result.account.id, amountMinor: 1200 }] });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const before = (await api.request(`/api/funds/ledger?accountId=${a.body.result.account.id}`)).body;
    const command = { type: 'funds.event.reallocate', operationId: 'correct', version: before.version, eventId: before.entries[0].eventId, eventVersion: 1, reason: 'Wrong original account', splits: [{ accountId: b.body.result.account.id, amountMinor: 1200 }] };
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/funds/commands', command)).status).not.toBe(200);
      expect((await api.request(`/api/funds/ledger?accountId=${a.body.result.account.id}`)).body).toEqual(before);
    });
    const results = await Promise.all([api.request('/api/funds/commands', command), api.request('/api/funds/commands', command)]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    const originalReport = (await api.request(`/api/funds/ledger?accountId=${a.body.result.account.id}`)).body;
    expect(originalReport).toMatchObject({ incomeMinor: 0, closingMinor: 0 });
    expect(originalReport.entries).toHaveLength(2);
    const replacementReport = (await api.request(`/api/funds/ledger?accountId=${b.body.result.account.id}`)).body;
    expect(replacementReport).toMatchObject({ incomeMinor: 1200, closingMinor: 1200 });
    expect(replacementReport.entries).toHaveLength(1);
    expect((await api.request('/api/funds/commands', command)).body.replay).toBe(true);
    expect((await api.request('/api/funds/commands', { ...command, reason: 'Changed replay' })).status).toBe(400);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/funds/commands', { ...command, operationId: 'unauthorized', version: replacementReport.version }, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
