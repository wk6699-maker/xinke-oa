import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 票 03：成本付款登记即入账——提交后直接出分录、余额变化、成本标为已付；
// 不再有待核实条目、驳回命令或「驳回后删除」路径。
it('posts a cost payment directly through the API and no longer offers rejection or rejected-deletion', async () => {
  const api = await inventoryFixture(18950);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'delete-account', version: 1, data: { name: '删除账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    await api.updatePersistedPayload(payload => {
      payload.costs = [{ id: 'cost', clientId: 'client', docId: 'fee', amount: 50, supplier: 'Supplier', paymentStatus: 'unpaid', note: '', createdAt: '2026-11-02', attachments: [] }];
    });
    const command = { operationId: 'cost-pay', costIds: ['cost'], amount: 50, paymentDate: '2026-11-02', attachments: [], funds: { version: 2, method: '现金', splits: [{ accountId, amountMinor: 5000 }] } };
    const submitted = await api.request('/api/cost-payments', command);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body.replay).toBe(false);
    expect((await api.request('/api/cost-payments', command)).body.replay).toBe(true);
    const ledger = (await api.request('/api/funds/ledger')).body;
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.closingMinor).toBe(100000 - 5000);
    const state = (await api.request('/api/state')).body.payload;
    expect(state.costs[0]).toMatchObject({ paymentStatus: 'paid' });
    expect(state.costs[0].paymentRecords).toHaveLength(1);
    expect(state.costs[0].paymentRecords[0].id).toBe('cost-pay');

    const history = (await api.request('/api/funds/history')).body;
    expect(history.pending.some((value: { sourceType: string }) => value.sourceType === 'costPayment')).toBe(false);
    expect(history.verified.some((value: { sourceType: string }) => value.sourceType === 'costPayment')).toBe(false);
    const reject = await api.request('/api/funds/commands', { type: 'funds.cost.reject', operationId: 'cost-reject', version: history.version, key: JSON.stringify(['costPayment', 'cost:cost-pay']), fingerprint: 'x', paymentId: 'cost-pay', reviewVersion: 1, reason: '账户有误', splits: [] });
    expect(reject.status, JSON.stringify(reject.body)).toBe(400);
    expect(reject.body.error).toContain('已登记即入账');
    const reconcile = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'cost-verify', version: history.version, sourceVersion: 1, key: JSON.stringify(['costPayment', 'cost:cost-pay']), fingerprint: 'x', reason: '核对', reviewVersion: 1, verificationAttachments: [], splits: [] });
    expect(reconcile.status, JSON.stringify(reconcile.body)).toBe(400);
    expect(reconcile.body.error).toContain('无需资金核实');
    const remove = await api.request('/api/funds/commands', { type: 'funds.payment.delete', operationId: 'cost-delete', version: history.version, sourceVersion: 1, key: JSON.stringify(['costPayment', 'cost:cost-pay']), fingerprint: 'x', sourceType: 'costPayment', sourceId: 'cost:cost-pay', reviewVersion: 1, reason: '', splits: [] });
    expect(remove.status, JSON.stringify(remove.body)).toBe(400);
    const after = (await api.request('/api/state')).body.payload;
    expect(after.costs[0]).toMatchObject({ paymentStatus: 'paid' });
    expect(after.costs[0].paymentRecords).toHaveLength(1);
    expect((await api.request('/api/funds/ledger')).body.entries).toHaveLength(1);
    expect((await api.request('/api/funds/ledger')).body.closingMinor).toBe(95000);
  } finally { await api.close(); }
}, 30000);
