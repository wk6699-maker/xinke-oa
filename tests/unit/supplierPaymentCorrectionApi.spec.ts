import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

it('reapproves supplier corrections over HTTP and atomically replaces one payment', async () => {
  const api = await inventoryFixture(19429);
  try {
    await api.updatePersistedPayload(payload => {
      const admin = payload.users.find((user: { id: string }) => user.id === 'admin');
      for (const id of ['maker', 'reviewer', 'approver', 'cashier']) payload.users.push({ ...admin, id, username: id, name: id });
    });
    const cookies: Record<string, string> = {};
    for (const id of ['maker', 'reviewer', 'approver', 'cashier', 'operator']) {
      const login = await api.request('/api/auth/login', { identifier: id, password: api.password });
      expect(login.status).toBe(200);
      cookies[id] = login.response.headers.get('set-cookie')!.split(';')[0];
    }
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'correction-account', version: 1, data: { name: 'Correction cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    const product = await api.command({ type: 'product.save', data: { name: 'Correction product', unit: 'piece' } });
    const supplier = await api.command({ type: 'supplier.save', data: { name: 'Correction supplier' } });
    const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: supplier.body.result.id, date: '2026-11-02', lines: [{ productId: product.body.result.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] } });
    const purchase = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(200);
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(upload.status).toBe(201);
    const payment = await api.command({ type: 'supplierPayment.add', data: { id: purchase.body.result.id, version: purchase.body.result.version, amount: '60', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
    const history = await api.request('/api/funds/history');
    const item = history.body.pending.find((item: { sourceType: string }) => item.sourceType === 'supplierPayment');
    expect(item.status).toBe('pending');
    const verified = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'verify-original-payment', version: history.body.version, sourceVersion: 1, key: item.key, fingerprint: item.fingerprint, reason: 'Verify original payment', verificationAttachments: [upload.body.attachment], splits: [{ accountId, amountMinor: 6000 }] });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    const report = () => api.request(`/api/funds/ledger?accountId=${accountId}`);
    const before = (await report()).body;
    const inventoryBefore = (await api.request('/api/inventory')).body;
    const eventId = before.entries[0].eventId;
    const send = (type: string, data: unknown, user: string, operationId = crypto.randomUUID(), funds?: unknown) => api.request('/api/funds/commands', { type, operationId, data, ...(funds ? { funds } : {}) }, 'POST', { cookie: cookies[user] });
    const requestData = { eventId, eventVersion: 1, amountMinor: 7000, reason: 'Correct original amount' };
    expect((await send('correction.request', requestData, 'operator')).status).toBe(403);
    let proposal = await send('correction.request', requestData, 'maker');
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(200);
    expect((await report()).body).toEqual(before);
    expect((await api.request('/api/inventory')).body.documents).toEqual(inventoryBefore.documents);
    expect((await send('correction.review', { id: proposal.body.result.id, version: 1, pass: true }, 'maker')).status).toBe(400);
    proposal = await send('correction.review', { id: proposal.body.result.id, version: 1, pass: false, note: 'Rejected evidence' }, 'reviewer');
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(200);
    expect((await report()).body).toEqual(before);
    proposal = await send('correction.request', requestData, 'maker');
    expect(proposal.status).toBe(200);
    proposal = await send('correction.cancel', { id: proposal.body.result.id, version: 1 }, 'maker');
    expect(proposal.status).toBe(200);
    expect((await report()).body).toEqual(before);
    proposal = await send('correction.request', requestData, 'maker');
    proposal = await send('correction.review', { id: proposal.body.result.id, version: 1, pass: true }, 'reviewer');
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(200);
    proposal = await send('correction.approve', { id: proposal.body.result.id, version: 2, pass: true }, 'approver');
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(200);
    const data = { id: proposal.body.result.id, version: 3 };
    expect((await api.command({ type: 'approval.pay', data })).status).toBe(400);
    expect((await send('correction.execute', { ...data, amountMinor: 8000 }, 'cashier')).status).toBe(400);
    const allocation = { version: before.version, splits: [{ accountId, amountMinor: 7000 }] };
    await api.withWriteFailure(async () => {
      expect((await send('correction.execute', data, 'cashier', 'failed-correction', allocation)).status).not.toBe(200);
      expect((await report()).body).toEqual(before);
      expect((await api.request('/api/inventory')).body.documents).toEqual(inventoryBefore.documents);
    });
    const results = await Promise.all([send('correction.execute', data, 'cashier', 'execute-correction', allocation), send('correction.execute', data, 'cashier', 'execute-correction', allocation)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    const after = (await report()).body;
    expect(after).toMatchObject({ expenseMinor: 7000, closingMinor: 13000 });
    expect(after.entries).toHaveLength(3);
    const saved = (await api.request('/api/inventory')).body.documents.find((item: { id: string }) => item.id === purchase.body.result.id);
    expect(saved.supplierPayments).toHaveLength(1);
    expect(saved.supplierPayments[0].amount).toBe(70);
    expect(saved.supplierPaidAmount).toBe(70);
  } finally { await api.close(); }
}, 30000);
