import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('allows unchanged inventory receipts with review display fields to sync before another receipt', async () => {
  const api = await inventoryFixture(19623, { setupPayload(payload) {
    payload.payments = [{ id: 'sale-payment', clientId: 'client', docId: 'fee', sourceId: 'dispatch', sourceLineId: 'line', amount: 200, paymentDate: '2026-11-25', method: '银行转账', note: '', attachments: [] }];
    payload.funds = { schemaVersion: 1, version: 1, accounts: [], entries: [], audit: [], operations: {}, receiptReviews: { 'sale-payment': { status: 'pending', version: 1, accountId: 'bank', history: [] } } };
  } });
  try {
    const before = (await api.request('/api/state')).body;
    expect(before.payload.payments[0].receiptReview).toMatchObject({ status: 'pending' });
    const result = await api.request('/api/state', { payload: before.payload }, 'PUT', { 'if-match': String(before.version) });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect((await api.request('/api/state')).body.payload.payments).toEqual(before.payload.payments);

    const synced = (await api.request('/api/state')).body;
    const forged = structuredClone(synced.payload);
    forged.payments[0].receiptReview = { status: 'verified', version: 99, accountId: 'another-bank' };
    const displayOnly = await api.request('/api/state', { payload: forged }, 'PUT', { 'if-match': String(synced.version) });
    expect(displayOnly.status, JSON.stringify(displayOnly.body)).toBe(200);
    const unchanged = (await api.request('/api/state')).body;
    expect(unchanged.payload.payments[0].receiptReview).toEqual(before.payload.payments[0].receiptReview);

    for (const change of [{ amount: 201 }, { sourceId: 'another-dispatch' }]) {
      const modified = structuredClone(unchanged.payload);
      Object.assign(modified.payments[0], change);
      const denied = await api.request('/api/state', { payload: modified }, 'PUT', { 'if-match': String(unchanged.version) });
      expect(denied.status).toBe(400);
    }
    expect((await api.request('/api/state')).body.payload.payments).toEqual(before.payload.payments);
  } finally { await api.close(); }
}, 30000);
