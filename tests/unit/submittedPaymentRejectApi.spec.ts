import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { dailyExpenseRevision } from '../../shared/daily-expense-model.mjs';

it('daily expense rejection is persisted, blocks posting and can be corrected and verified', async () => {
  const api = await inventoryFixture(18949);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'reject-account', version: 1, data: { name: '付款账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(upload.status).toBe(201);
    const data = { amount: '5000', recordDate: '2026-11-26', expenseType: '办公费', reimburser: 'Admin', note: '日常费用', attachments: [upload.body.attachment], accountId: account.body.result.account.id, method: '现金' };
    const saved = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'daily-save', data });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const history = (await api.request('/api/funds/history')).body;
    const item = history.pending.find((value: any) => value.sourceType === 'dailyExpensePayment');
    expect(item.receiptReview.status).toBe('pending');
    const command = { type: 'funds.payment.reject', operationId: 'daily-reject', version: history.version, key: item.key, fingerprint: item.fingerprint, reviewVersion: item.receiptReview.version, reason: '请更正金额', splits: [] };
    expect((await api.request('/api/funds/commands', { ...command, reason: '' })).status).toBe(400);
    const rejected = await api.request('/api/funds/commands', command);
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect((await api.request('/api/funds/commands', command)).body.replay).toBe(true);
    const rejectedHistory = (await api.request('/api/funds/history')).body;
    expect(rejectedHistory.pending[0].receiptReview).toMatchObject({ status: 'rejected', rejectionReason: command.reason });
    expect((await api.request('/api/funds/ledger')).body.entries).toHaveLength(0);
    const rejectedExpense = (await api.request('/api/state')).body.payload.dailyExpenses[0];
    const resubmit = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'daily-resubmit', data: { ...data, amount: '4500', id: rejectedExpense.id, revision: dailyExpenseRevision(rejectedExpense) } });
    expect(resubmit.status, JSON.stringify(resubmit.body)).toBe(200);
    const currentHistory = (await api.request('/api/funds/history')).body;
    const current = currentHistory.pending[0];
    expect(current).toMatchObject({ amountMinor: 450000, receiptReview: { status: 'pending' } });
    expect(current.sourceId).toBe(item.sourceId);
    const verify = { type: 'funds.reconcile', operationId: 'daily-verify', version: currentHistory.version, sourceVersion: 1, key: current.key, fingerprint: current.fingerprint, reviewVersion: current.receiptReview.version, reason: '核实无误', splits: [{ accountId: data.accountId, amountMinor: 450000 }], verificationAttachments: data.attachments };
    const posted = await api.request('/api/funds/commands', verify);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    expect((await api.request('/api/funds/history')).body.verified).toHaveLength(1);
    const after = (await api.request('/api/funds/history')).body;
    expect((await api.request('/api/funds/commands', { ...command, operationId: 'reject-posted', version: after.version, fingerprint: after.verified[0].fingerprint, reviewVersion: current.receiptReview.version })).status).toBe(400);
  } finally { await api.close(); }
}, 30000);
