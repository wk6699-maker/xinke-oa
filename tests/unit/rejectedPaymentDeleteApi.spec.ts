import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('deletes a rejected cost payment through the funds command route and offers the button in history', async () => {
  const api = await inventoryFixture(18950);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'delete-account', version: 1, data: { name: '删除账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    await api.updatePersistedPayload(payload => {
      payload.costs = [{ id: 'cost', clientId: 'client', docId: 'fee', amount: 100, supplier: 'Supplier', paymentStatus: 'unpaid', note: '', createdAt: '2026-11-02', attachments: [] }];
    });
    const submitted = await api.request('/api/cost-payments', { operationId: 'cost-pay', costIds: ['cost'], amount: 50, paymentDate: '2026-11-02', attachments: [], funds: { version: 2, method: '现金', splits: [{ accountId, amountMinor: 5000 }] } });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    const pending = (await api.request('/api/funds/history')).body;
    const item = pending.pending.find((value: any) => value.sourceType === 'costPayment');
    expect(item.receiptReview.status).toBe('pending');
    expect(item.canDeleteRejected).toBe(false);
    const rejected = await api.request('/api/funds/commands', { type: 'funds.cost.reject', operationId: 'cost-reject', version: pending.version, key: item.key, fingerprint: item.fingerprint, paymentId: item.sourceId.slice('cost:'.length), reviewVersion: item.receiptReview.version, reason: '账户有误', splits: [] });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    const afterReject = (await api.request('/api/funds/history')).body;
    const rejectedItem = afterReject.pending.find((value: any) => value.sourceId === item.sourceId);
    expect(rejectedItem).toMatchObject({ canDeleteRejected: true, receiptReview: { status: 'rejected', rejectionReason: '账户有误' } });
    const remove = { type: 'funds.payment.delete', operationId: 'cost-delete', version: afterReject.version, sourceVersion: 1, key: rejectedItem.key, fingerprint: rejectedItem.fingerprint, sourceType: 'costPayment', sourceId: rejectedItem.sourceId, reviewVersion: rejectedItem.receiptReview.version, reason: '', splits: [] };
    expect((await api.request('/api/funds/commands', { ...remove, reviewVersion: rejectedItem.receiptReview.version - 1 })).status).toBe(400);
    const deleted = await api.request('/api/funds/commands', remove);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect((await api.request('/api/funds/commands', remove)).body.replay).toBe(true);
    const afterDelete = (await api.request('/api/funds/history')).body;
    expect(afterDelete.pending).toEqual([]);
    const cost = (await api.request('/api/state')).body.payload.costs[0];
    expect(cost).toMatchObject({ paymentStatus: 'unpaid', paymentRecords: [] });
    expect((await api.request('/api/funds/ledger')).body.entries).toHaveLength(0);
  } finally { await api.close(); }
}, 30000);
