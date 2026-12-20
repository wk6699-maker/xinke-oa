import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('posts a purchase payment directly with rollback, concurrent replay and deletion protection', async () => {
  const api = await inventoryFixture(19408);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'purchase-account', version: 1, data: { name: 'Purchase fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const product = await api.command({ type: 'product.save', data: { name: 'Fixture product', unit: 'piece' } });
    expect(product.status, JSON.stringify(product.body)).toBe(200);
    const supplier = await api.command({ type: 'supplier.save', data: { name: 'Fixture supplier' } });
    expect(supplier.status, JSON.stringify(supplier.body)).toBe(200);
    const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const purchase = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(200);
    const upload = await api.request('/api/uploads', { name: 'voucher.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(upload.status).toBe(201);
    const command = { type: 'supplierPayment.add', operationId: 'purchase-payment', data: { id: purchase.body.result.id, version: purchase.body.result.version, amount: '60', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId: account.body.result.account.id, amountMinor: 6000 }] } };
    const before = (await api.request('/api/state')).body;
    const inventoryBefore = (await api.request('/api/inventory')).body;
    await api.withWriteFailure(async () => {
      expect((await api.command(command)).status).not.toBe(200);
      expect((await api.request('/api/state')).body).toEqual(before);
      expect((await api.request('/api/inventory')).body).toEqual(inventoryBefore);
      expect((await api.request('/api/funds/accounts')).body.version).toBe(2);
    });
    const concurrent = await Promise.all([api.command(command), api.command(command)]);
    for (const saved of concurrent) expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(concurrent.filter(saved => saved.body.replay)).toHaveLength(1);
    const inventorySaved = (await api.request('/api/inventory')).body;
    const doc = inventorySaved.documents.find(item => item.id === purchase.body.result.id);
    expect(doc.supplierPayments).toHaveLength(1);
    expect(doc.supplierPaidAmount).toBe(60);
    const replay = await api.command(command);
    expect(replay.status, JSON.stringify(replay.body)).toBe(200);
    expect(replay.body.replay).toBe(true);
    let ledger = await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`);
    expect(ledger.status, JSON.stringify(ledger.body)).toBe(200);
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.closingMinor).toBe(4000);
    expect((await api.request('/api/funds/history')).status).toBe(404);
    const fundsVersion = (await api.request('/api/funds/accounts')).body.version;
    const verification = { type: 'funds.reconcile', operationId: 'verify-purchase-payment', version: fundsVersion, sourceVersion: 1, key: JSON.stringify(['supplierPayment', `purchase:${doc.id}:${command.operationId}`]), fingerprint: 'stale', reason: '核对付款凭证', verificationAttachments: [upload.body.attachment], splits: command.funds.splits };
    const verified = await api.request('/api/funds/commands', verification);
    expect(verified.status, JSON.stringify(verified.body)).toBe(400);
    expect(verified.body.error).toContain('资金核实已下线');
    ledger = await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`);
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.closingMinor).toBe(4000);
    expect((await api.command(command)).body.replay).toBe(true);
    const snapshot = (await api.request('/api/state')).body;
    expect((await api.command({ ...command, funds: { ...command.funds, splits: [{ accountId: account.body.result.account.id, amountMinor: 5000 }] } })).status).toBe(400);
    const { funds: _funds, ...legacy } = command;
    expect((await api.command(legacy)).status).toBe(400);
    const deleted = await api.command({ type: 'supplierPayment.delete', data: { id: doc.id, version: doc.version, paymentId: command.operationId } });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    const afterDelete = (await api.request('/api/inventory')).body;
    const deletedDoc = afterDelete.documents.find(item => item.id === doc.id);
    expect(deletedDoc.supplierPayments).toHaveLength(0);
    expect(deletedDoc.supplierPaidAmount).toBe(0);
    ledger = await api.request(`/api/funds/ledger?accountId=${encodeURIComponent(account.body.result.account.id)}`);
    expect(ledger.body.entries).toHaveLength(0);
    expect(ledger.body.closingMinor).toBe(10000);
    const events = (await api.readPersistedPayload()).funds.events;
    expect(events.filter((event: any) => event.sourceType === 'supplierPayment')).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceId: `purchase:${doc.id}:${command.operationId}`, voided: true })]),
    );
    expect(snapshot.version).toBeLessThan((await api.request('/api/state')).body.version);
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/inventory/commands', command, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
