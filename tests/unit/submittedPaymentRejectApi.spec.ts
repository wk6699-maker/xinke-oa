import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';
import { dailyExpenseRevision } from '../../shared/daily-expense-model.mjs';

// 票 04：日常费用保存即入账，不再有「待核实→驳回→重新提交→核实」这条链；
// 已入账后核实与驳回入口一律拒止，想改只能走来源业务的受控修改（票 06/07）。
it('a saved daily expense payment posts at once and refuses reject and reconcile afterwards', async () => {
  const api = await inventoryFixture(18949);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'reject-account', version: 1, data: { name: '付款账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 1000000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(upload.status).toBe(201);
    const data = { amount: '5000', recordDate: '2026-11-26', expenseType: '办公费', reimburser: 'Admin', note: '日常费用', attachments: [upload.body.attachment], accountId: account.body.result.account.id, method: '现金' };
    const saved = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'daily-save', data });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    // 保存当场入账：流水有分录、账户余额立即减少。
    const ledger = (await api.request('/api/funds/ledger')).body;
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ amountMinor: -500000, kind: 'expense', source: expect.objectContaining({ type: 'dailyExpensePayment' }) });
    expect(ledger.closingMinor).toBe(500000);
    // 不再有待核实清单项。
    const history = (await api.request('/api/funds/history')).body;
    expect(history.pending.filter((value: any) => value.sourceType === 'dailyExpensePayment')).toEqual([]);
    expect(history.verified.filter((value: any) => value.sourceType === 'dailyExpensePayment')).toEqual([]);
    // 驳回与核实命令对已入账的日常费用付款一律拒止。
    const key = JSON.stringify(['dailyExpensePayment', `expense:${saved.body.result.id}:${saved.body.result.paymentRecords[0].id}`]);
    const reject = await api.request('/api/funds/commands', { type: 'funds.payment.reject', operationId: 'daily-reject', version: history.version, key, fingerprint: 'x', reviewVersion: 1, reason: '请更正金额', splits: [] });
    expect(reject.status).toBe(400);
    expect(reject.body.error).toContain('已登记即入账');
    const reconcile = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'daily-verify', version: history.version, sourceVersion: 1, key, fingerprint: 'x', reason: '核实无误', splits: [{ accountId: data.accountId, amountMinor: 500000 }], verificationAttachments: data.attachments });
    expect(reconcile.status).toBe(400);
    expect((await api.request('/api/funds/ledger')).body.entries).toHaveLength(1);
    // 已入账后不能再直接改费用：保存入口拒绝。
    const expense = (await api.request('/api/state')).body.payload.dailyExpenses[0];
    const resubmit = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'daily-resubmit', data: { ...data, amount: '4500', id: expense.id, revision: dailyExpenseRevision(expense) } });
    expect(resubmit.status).toBe(400);
    expect((await api.request('/api/funds/ledger')).body.entries).toHaveLength(1);
  } finally { await api.close(); }
}, 30000);
