import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

for (const supplier of [false, true]) it(`${supplier ? 'supplier' : 'customer'} refund correction persists atomically and replays without duplicates`, async () => {
  const api = await inventoryFixture(19431, { setupPayload(payload: any) {
    const admin = payload.users.find((user: any) => user.id === 'admin');
    for (const id of ['maker', 'reviewer', 'approver', 'cashier']) payload.users.push({ ...admin, id, username: id, name: id });
  } });
  try {
    const cookies: Record<string, string> = {};
    for (const id of ['maker', 'reviewer', 'approver', 'cashier']) {
      const login = await api.request('/api/auth/login', { identifier: id, password: api.password });
      expect(login.status).toBe(200);
      cookies[id] = login.response.headers.get('set-cookie')!.split(';')[0];
    }
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'account', version: 1, data: { name: 'Refund correction', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, enabled: true, grants: [] } });
    expect(account.status).toBe(200);
    const accountId = account.body.result.account.id;
    const product = (await api.command({ type: 'product.save', data: { name: 'Product', unit: 'piece' } })).body.result;
    const vendor = (await api.command({ type: 'supplier.save', data: { name: 'Supplier' } })).body.result;
    const confirm = async (data: unknown) => {
      const draft = await api.command({ type: 'document.save', data });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
      const result = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: draft.body.result.version } });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.result;
    };
    const purchase = await confirm({ kind: 'purchase', date: '2026-11-02', supplierId: vendor.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100', supplierPaymentStatus: 'onAccount' }] });
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(upload.status).toBe(201);
    let returned: any;
    let sale: any;
    if (supplier) {
      expect((await api.command({ type: 'supplierPayment.add', data: { id: purchase.id, version: purchase.version, amount: '100', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] } })).status).toBe(200);
      returned = await confirm({ kind: 'supplierReturn', date: '2026-11-03', supplierId: vendor.id, lines: [{ productId: product.id, quantity: '1', unitPrice: '100' }] });
    } else {
      sale = await confirm({ kind: 'dispatch', date: '2026-11-03', mode: 'sale', clientId: 'client', employee: 'Manager', lines: [{ productId: product.id, quantity: '1', unitPrice: '150', paymentStatus: 'paid', paymentMethod: '现金' }] });
      returned = await confirm({ kind: 'customerReturn', date: '2026-11-04', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
    }
    const saved = await api.command({ type: supplier ? 'supplierRefund.save' : 'refund.save', data: { ...(supplier ? { id: returned.id } : { sourceId: returned.id, clientId: 'client', docId: sale.feeDocId }), amount: '60', date: '2026-11-05', method: '现金', attachments: [upload.body.attachment] }, funds: { version: 2, splits: [{ accountId, amountMinor: 6000 }] } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const report = () => api.request(`/api/funds/ledger?accountId=${accountId}`);
    const before = (await report()).body;
    expect(before.entries[0].canRequestAmountCorrection).toBe(true);
    const send = (type: string, data: unknown, user: string, funds?: unknown, operationId = crypto.randomUUID()) => api.request('/api/funds/commands', { type, data, operationId, ...(funds ? { funds } : {}) }, 'POST', { cookie: cookies[user] });
    let result = await send('correction.request', { eventId: before.entries[0].eventId, eventVersion: 1, amountMinor: 7000, reason: 'Verify' }, 'maker');
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const id = result.body.result.id;
    result = await send('correction.review', { id, version: 1, pass: true }, 'reviewer');
    expect(result.status).toBe(200);
    result = await send('correction.approve', { id, version: 2, pass: true }, 'approver');
    expect(result.status).toBe(200);
    expect((await report()).body).toEqual(before);
    const original = (await api.request('/api/inventory')).body;
    const allocation = { version: before.version, splits: [{ accountId, amountMinor: 7000 }] };
    await api.withWriteFailure(async () => {
      expect((await send('correction.execute', { id, version: 3 }, 'cashier', allocation, 'failed')).status).not.toBe(200);
      expect((await report()).body).toEqual(before);
      expect((await api.request('/api/inventory')).body.refunds).toEqual(original.refunds);
    });
    const results = await Promise.all([send('correction.execute', { id, version: 3 }, 'cashier', allocation, 'execute'), send('correction.execute', { id, version: 3 }, 'cashier', allocation, 'execute')]);
    for (const response of results) expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(results.filter(response => response.body.replay)).toHaveLength(1);
    expect((await report()).body).toMatchObject({ closingMinor: supplier ? 27000 : 13000 });
    expect((await report()).body.entries).toHaveLength(3);
    const state = (await api.request('/api/state')).body;
    const inventory = (await api.request('/api/inventory')).body;
    expect(inventory.refunds).toHaveLength(1);
    expect(inventory.refunds[0].amount).toBe(70);
    if (!supplier) expect(state.payload.payments.find((item: any) => item.inventoryRefund).amount).toBe(-70);
    state.payload.inventory = inventory;
    state.payload.inventory.refunds[0].amount = 80;
    expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(400);
  } finally { await api.close(); }
}, 30000);
