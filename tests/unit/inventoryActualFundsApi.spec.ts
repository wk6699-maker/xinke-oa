import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('supplier refund and funds roll back together and concurrent retries receive only once', async () => {
  const api = await inventoryFixture(19410);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'refund-account', version: 1, data: { name: 'Refund fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const product = await api.command({ type: 'product.save', data: { name: 'Refund product', unit: 'piece' } });
    const supplier = await api.command({ type: 'supplier.save', data: { name: 'Refund supplier' } });
    async function confirm(data: unknown) {
      const draft = await api.command({ type: 'document.save', data });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
      const result = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.result;
    }
    const purchase = await confirm({ kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] });
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(upload.status).toBe(201);
    const payment = await api.command({ type: 'supplierPayment.add', data: { id: purchase.id, version: purchase.version, amount: '100', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
    const returned = await confirm({ kind: 'supplierReturn', supplierId: supplier.body.result.id, date: '2026-11-03', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100' }] });
    const command = { type: 'supplierRefund.save', operationId: 'actual-refund', data: { id: returned.id, amount: '60', date: '2026-11-03', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId: account.body.result.account.id, amountMinor: 6000 }] } };
    const before = (await api.request('/api/inventory')).body;
    await api.withWriteFailure(async () => {
      expect((await api.command(command)).status).not.toBe(200);
      expect((await api.request('/api/inventory')).body).toEqual(before);
      expect((await api.request('/api/funds/accounts')).body.version).toBe(2);
    });
    const results = await Promise.all([api.command(command), api.command(command)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    const saved = (await api.request('/api/inventory')).body;
    expect(saved.refunds).toHaveLength(1);
    const ledger = (await api.request(`/api/funds/ledger?accountId=${account.body.result.account.id}`)).body;
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.closingMinor).toBe(16000);
    const snapshot = (await api.request('/api/state')).body;
    const unchanged = await fetch(`${api.baseURL}/api/state`, {
      method: 'PUT',
      headers: { cookie: api.cookie, 'content-type': 'application/json', 'if-match': String(snapshot.version) },
      body: JSON.stringify({ payload: snapshot.payload }),
    });
    expect(unchanged.status, await unchanged.text()).toBe(200);
    const { funds: _funds, ...legacy } = command;
    expect((await api.command(legacy)).status).toBe(400);
    const doc = saved.documents.find(item => item.id === returned.id);
    const deleted = await api.command({ type: 'supplierRefund.delete', data: { id: returned.id, version: doc.version, refundId: results[0].body.result.id } });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    const afterDelete = (await api.request('/api/inventory')).body;
    expect(afterDelete.refunds).toHaveLength(0);
    const afterDoc = afterDelete.documents.find((item: any) => item.id === returned.id);
    expect(afterDoc.received).toBe(0);
    const ledgerAfterDelete = (await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`)).body;
    expect(ledgerAfterDelete.entries).toHaveLength(0);
    expect(ledgerAfterDelete.closingMinor).toBe(10000);
    const events = (await api.readPersistedPayload()).funds.events;
    expect(events.filter((event: any) => event.sourceType === 'supplierRefund')).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceId: `refund:${results[0].body.result.id}`, voided: true })]),
    );
  } finally { await api.close(); }
}, 30000);
