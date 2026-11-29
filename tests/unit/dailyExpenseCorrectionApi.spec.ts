import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

for (const source of ['dailyExpense', 'customerReceipt', 'costPayment'] as const) it(`reapproves ${source} amount changes and atomically replaces the original payment`, async () => {
  const api = await inventoryFixture(19430, {
    setupPayload(payload: any) {
      const admin = payload.users.find((user: { id: string }) => user.id === 'admin');
      for (const id of ['maker', 'reviewer', 'approver', 'cashier']) payload.users.push({ ...admin, id, username: id, name: id });
      payload.dailyExpenses = [{ id: 'daily-correct', docId: 'DAY-CORRECT', amount: 100, reimburser: 'Fixture', attachments: [] }];
      payload.records[0].fee = 100;
      payload.costs = [{ id: 'cost-a', supplier: 'Fixture', amount: 40, paymentStatus: 'unpaid' }, { id: 'cost-b', supplier: 'Fixture', amount: 60, paymentStatus: 'unpaid' }];
    },
  });
  try {
    const cookies: Record<string, string> = {};
    for (const id of ['maker', 'reviewer', 'approver', 'cashier', 'operator']) {
      const login = await api.request('/api/auth/login', { identifier: id, password: api.password });
      expect(login.status).toBe(200);
      cookies[id] = login.response.headers.get('set-cookie')!.split(';')[0];
    }
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'daily-correction-account', version: 1, data: { name: 'Daily correction cash', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(upload.status).toBe(201);
    const context = await api.request('/api/daily-expense-payment?id=daily-correct');
    const funds = { version: 2, splits: [{ accountId, amountMinor: 6000 }] };
    const payment = source === 'dailyExpense'
      ? await api.command({ type: 'dailyExpense.pay', data: { id: 'daily-correct', fingerprint: context.body.fingerprint, amount: '60', date: '2026-11-02', method: '现金', attachments: [upload.body.attachment] }, funds })
      : source === 'customerReceipt'
        ? await api.request('/api/customer-receipts', { operationId: 'receipt-correct', payment: { id: 'receipt-correct', clientId: 'client', docId: 'fee', amount: 60, paymentDate: '2026-11-02', method: '现金', note: '', attachments: [upload.body.attachment] }, funds })
        : await api.request('/api/cost-payments', { operationId: 'cost-correct', costIds: ['cost-a', 'cost-b'], amount: 60, paymentDate: '2026-11-02', attachments: [upload.body.attachment], funds: { ...funds, method: '现金' } });
    expect(payment.status, JSON.stringify(payment.body)).toBe(200);
    if (source === 'customerReceipt' || source === 'costPayment') {
      const history = (await api.request('/api/funds/history')).body;
      const receipt = history.pending.find((item: { sourceId: string }) => item.sourceId === (source === 'costPayment' ? 'cost:cost-correct' : 'payment:receipt-correct'));
      const verified = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'verify-receipt', version: history.version, sourceVersion: 1, key: receipt.key, fingerprint: receipt.fingerprint, reason: 'Checked proof', reviewVersion: receipt.receiptReview.version, verificationAttachments: [upload.body.attachment], splits: funds.splits });
      expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    }
    const storedPayment = (payload: any) => source === 'dailyExpense' ? payload.dailyExpenses[0].paymentRecords[0] : source === 'customerReceipt' ? payload.payments[0] : { ...payload.costs[1].paymentRecords[0], amount: payload.costs.reduce((sum: number, cost: any) => sum + cost.paymentRecords[0].amount, 0) };
    const originalPayment = storedPayment((await api.request('/api/state')).body.payload);
    const report = () => api.request(`/api/funds/ledger?accountId=${accountId}`);
    const before = (await report()).body;
    expect(before.entries[0].canRequestAmountCorrection).toBe(true);
    const eventId = before.entries[0].eventId;
    const send = (type: string, data: unknown, user: string, operationId = crypto.randomUUID(), funds?: unknown) => api.request('/api/funds/commands', { type, operationId, data, ...(funds ? { funds } : {}) }, 'POST', { cookie: cookies[user] });
    const requestData = { eventId, eventVersion: 1, amountMinor: 7000, reason: 'Verified amount' };
    expect((await send('correction.request', requestData, 'operator')).status).toBe(403);
    let proposal = await send('correction.request', requestData, 'maker');
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(200);
    expect(proposal.body.result).toMatchObject(source === 'dailyExpense' ? { type: 'dailyExpensePayment.correct', targetId: 'daily-correct' } : source === 'customerReceipt' ? { type: 'customerReceipt.correct', targetId: 'fee' } : { type: 'costPayment.correct', targetId: 'cost-correct' });
    expect((await report()).body).toEqual(before);
    expect(storedPayment((await api.request('/api/state')).body.payload).amount).toBe(60);
    expect((await send('correction.review', { id: proposal.body.result.id, version: 1, pass: true }, 'maker')).status).toBe(400);
    proposal = await send('correction.review', { id: proposal.body.result.id, version: 1, pass: false, note: 'Check evidence' }, 'reviewer');
    expect(proposal.status).toBe(200);
    expect((await report()).body).toEqual(before);
    proposal = await send('correction.request', requestData, 'maker');
    proposal = await send('correction.cancel', { id: proposal.body.result.id, version: 1 }, 'maker');
    expect(proposal.status).toBe(200);
    const approve = async (amountMinor: number) => {
      let result = await send('correction.request', { ...requestData, amountMinor }, 'maker');
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      const id = result.body.result.id;
      result = await send('correction.review', { id, version: 1, pass: true }, 'reviewer');
      expect(result.status).toBe(200);
      result = await send('correction.approve', { id, version: 2, pass: true }, 'approver');
      expect(result.status).toBe(200);
      return id;
    };
    const overLimit = await approve(11000);
    expect((await send('correction.execute', { id: overLimit, version: 3 }, 'cashier', 'over-limit', { version: before.version, splits: [{ accountId, amountMinor: 11000 }] })).status).toBe(400);
    expect((await report()).body).toEqual(before);
    expect((await send('correction.cancel', { id: overLimit, version: 3 }, 'maker')).status).toBe(200);
    const id = await approve(7000);
    expect((await api.command({ type: 'approval.pay', data: { id, version: 3 } })).status).toBe(400);
    expect((await send('correction.execute', { id, version: 3, amountMinor: 8000 }, 'cashier')).status).toBe(400);
    const allocation = { version: before.version, splits: [{ accountId, amountMinor: 7000 }] };
    await api.withWriteFailure(async () => {
      expect((await send('correction.execute', { id, version: 3 }, 'cashier', 'failed-daily-correction', allocation)).status).not.toBe(200);
      expect((await report()).body).toEqual(before);
      expect(storedPayment((await api.request('/api/state')).body.payload).amount).toBe(60);
    });
    const results = await Promise.all([send('correction.execute', { id, version: 3 }, 'cashier', 'daily-correction-execute', allocation), send('correction.execute', { id, version: 3 }, 'cashier', 'daily-correction-execute', allocation)]);
    for (const result of results) expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(results.filter(result => result.body.replay)).toHaveLength(1);
    expect((await report()).body).toMatchObject(source !== 'customerReceipt' ? { expenseMinor: 7000, closingMinor: 13000 } : { incomeMinor: 7000, closingMinor: 27000 });
    expect((await report()).body.entries).toHaveLength(3);
    const current = (await api.request('/api/state')).body;
    expect(source === 'dailyExpense' ? current.payload.dailyExpenses[0].paymentRecords : source === 'customerReceipt' ? current.payload.payments : current.payload.costs[1].paymentRecords).toHaveLength(1);
    const saved = storedPayment(current.payload);
    expect(saved).toEqual({ ...originalPayment, amount: 70, ...(source === 'costPayment' ? { totalAmount: 70 } : {}) });
    if (source === 'costPayment') current.payload.costs[1].paymentRecords[0].amount = 80;
    else saved.amount = 80;
    expect((await api.request('/api/state', { payload: current.payload }, 'PUT', { 'if-match': String(current.version) })).status).toBe(400);
  } finally { await api.close(); }
}, 30000);
