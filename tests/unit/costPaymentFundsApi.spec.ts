import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('CAS saves pending cost payment, verifies once and protects both write paths', async () => {
  const api = await inventoryFixture(19388);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'cost-account', version: 1, data: { name: 'Cost fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 200000, enabled: true, grants: [] } });
    expect(account.status).toBe(200);
    await api.updatePersistedPayload(payload => {
      payload.costs = ['a', 'b'].map(id => ({ id, clientId: 'client', docId: 'fee', amount: 600, supplier: 'Supplier', paymentStatus: 'unpaid', note: '', createdAt: '2026-11-02', attachments: [] }));
    });
    const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(upload.status).toBe(201);
    const command = { operationId: 'grouped-cost', costIds: ['a', 'b'], amount: 1000, paymentDate: '2026-11-02', attachments: [], funds: { version: 2, method: '现金', splits: [{ accountId: account.body.result.account.id, amountMinor: 100000 }] } };
    const before = (await api.request('/api/state')).body;
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/cost-payments', command)).status).not.toBe(200);
      expect((await api.request('/api/state')).body).toEqual(before);
      expect((await api.request('/api/funds/accounts')).body.version).toBe(2);
    });
    const concurrent = await Promise.all([
      api.request('/api/cost-payments', command),
      api.request('/api/cost-payments', command),
    ]);
    for (const saved of concurrent) expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(concurrent.filter(saved => saved.body.replay)).toHaveLength(1);
    const snapshot = (await api.request('/api/state')).body;
    const replay = await api.request('/api/cost-payments', command);
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.replay).toBe(true);
    expect((await api.request('/api/state')).body.version).toBe(snapshot.version);
    const ledger = await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`);
    expect(ledger.status, JSON.stringify(ledger.body)).toBe(200);
    expect(ledger.body.entries).toHaveLength(0);
    expect(ledger.body.closingMinor).toBe(200000);
    expect((await api.request('/api/cost-payments', { ...command, amount: 999 })).status).toBe(400);
    expect((await api.request('/api/cost-payments', { ...command, action: 'delete', paymentId: command.operationId })).status).toBe(400);
    const changed = structuredClone(snapshot.payload);
    changed.costs[0].paymentRecords = [];
    const generic = await api.request('/api/state', { payload: changed }, 'PUT', { 'if-match': String(snapshot.version) });
    expect(generic.status, JSON.stringify(generic.body)).toBe(400);
    expect(generic.body.error).toContain('不能直接修改或删除');
    expect((await api.request('/api/state')).body.version).toBe(snapshot.version);
    const history = await api.request('/api/funds/history');
    const item = history.body.pending.find(value => value.sourceId === 'cost:grouped-cost');
    expect(item.receiptReview.status).toBe('pending');
    const approve = { type: 'funds.reconcile', operationId: 'verify-cost', version: (await api.request('/api/funds/accounts')).body.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: 'Proof checked', reviewVersion: item.receiptReview.version, verificationAttachments: [upload.body.attachment], splits: command.funds.splits };
    const verified = await api.request('/api/funds/commands', approve);
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect((await api.request('/api/funds/commands', approve)).body.replay).toBe(true);
    const posted = await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`);
    expect(posted.body.entries).toHaveLength(1);
    expect(posted.body.closingMinor).toBe(100000);
    const draft = { id: 'paid-cost-draft', clientId: 'client', docId: 'fee', amount: 50, supplier: 'Supplier', reimburser: 'Admin', costType: 'Hardware', paymentStatus: 'paid', note: 'Atomic paid cost', createdAt: '2026-11-02T00:00:00.000Z', attachments: [upload.body.attachment] };
    const createPaid = { operationId: 'paid-draft-payment', cost: draft, costIds: [draft.id], amount: 50, paymentDate: '2026-11-02', attachments: draft.attachments, funds: { version: (await api.request('/api/funds/accounts')).body.version, method: '现金', splits: [{ accountId: account.body.result.account.id, amountMinor: 5000 }] } };
    const createdPaid = await api.request('/api/cost-payments', createPaid);
    expect(createdPaid.status, JSON.stringify(createdPaid.body)).toBe(200);
    expect((await api.request('/api/cost-payments', createPaid)).body.replay).toBe(true);
    const savedDraft = (await api.request('/api/state')).body.payload.costs.find(value => value.id === draft.id);
    expect(savedDraft.paymentRecords).toHaveLength(1);
    expect(savedDraft.paymentRecords[0].paymentReview.status).toBe('pending');
    expect((await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`)).body.closingMinor).toBe(100000);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/cost-payments', command, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
