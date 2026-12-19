import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 票 04：日常费用首笔与后续付款都保存即入账——登记当场扣余额，不再有核实/撤销核实环节。
// 一条 100 元的日常费用先付 60、再付 30，每一步余额、明细、业务状态都当场变化。
it('a daily expense paid in two installments posts each installment immediately', async () => {
  const api = await inventoryFixture(19417);
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'chain-account', version: 1, data: { name: '日常费用账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    const ledger = `/api/funds/ledger?accountId=${accountId}`;
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(upload.status).toBe(201);
    const attachment = upload.body.attachment;

    // 录一条 100 元的费用，同时登记首笔 60 元付款：保存即入账，余额当场从 1000 减到 940。
    const saved = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'chain-save', data: {
      amount: '100', recordDate: '2026-11-20', expenseType: '办公费', reimburser: 'Admin', note: '分两笔付', attachments: [attachment],
      payment: { amount: '60', date: '2026-11-20', method: '现金', accountId },
    } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const expenseId = saved.body.result.id;
    expect(saved.body.result.paymentRecords).toMatchObject([{ amount: 60, status: 'verified', version: 1 }]);
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 94000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(1);
    // 首笔不再出现在资金核实清单里。
    const firstHistory = (await api.request('/api/funds/history')).body;
    expect(firstHistory.pending.filter((row: any) => row.sourceType === 'dailyExpensePayment')).toEqual([]);
    expect(firstHistory.verified.filter((row: any) => row.sourceType === 'dailyExpensePayment')).toEqual([]);

    // 再登记第二笔 30 元：同样当场入账，余额从 940 减到 910，状态仍是未付清（还差 10）。
    const context = (await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body;
    const second = await api.request('/api/inventory/commands', { type: 'dailyExpense.pay', operationId: 'chain-pay-second', data: { id: expenseId, fingerprint: context.fingerprint, amount: '30', date: '2026-11-21', method: '现金', attachments: [attachment] } });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 91000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(2);
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 9000, remainingMinor: 1000, status: 'partial' });

    // 已入账的两笔都不再提供核实或撤销核实入口：命令一律拒止，余额不变。
    const history = (await api.request('/api/funds/history')).body;
    expect(history.pending.filter((row: any) => row.sourceType === 'dailyExpensePayment')).toEqual([]);
    expect(history.verified.filter((row: any) => row.sourceType === 'dailyExpensePayment')).toEqual([]);
    const accounts = (await api.request('/api/funds/accounts')).body;
    const sourceKey = JSON.stringify(['dailyExpensePayment', `expense:${expenseId}:${saved.body.result.paymentRecords[0].id}`]);
    const reconcile = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'chain-verify-first', version: accounts.version, sourceVersion: 1, key: sourceKey, fingerprint: 'x', reviewVersion: 1, reason: '核对无误', splits: [{ accountId, amountMinor: 6000 }], verificationAttachments: [attachment] });
    expect(reconcile.status).toBe(400);
    expect(reconcile.body.error).toContain('已登记即入账');
    const reject = await api.request('/api/funds/commands', { type: 'funds.payment.reject', operationId: 'chain-reject-first', version: accounts.version, key: sourceKey, fingerprint: 'x', reviewVersion: 1, reason: '账户有误' });
    expect(reject.status).toBe(400);
    expect(reject.body.error).toContain('已登记即入账');
    // 撤销核实入口查的是资金事件；已入账的日常费用付款没有可撤销的核实事件。
    const revoke = await api.request('/api/funds/commands', { type: 'funds.reconcile.revoke', operationId: 'chain-revoke-first', eventId: 'missing-event', eventVersion: 1, version: accounts.version, reason: '第一笔金额登记错了' });
    expect(revoke.status).toBe(400);
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 91000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(2);

    // 第三笔付清余款 10 元：状态变为已付款，余额从 910 减到 900。
    const thirdContext = (await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body;
    const third = await api.request('/api/inventory/commands', { type: 'dailyExpense.pay', operationId: 'chain-pay-third', data: { id: expenseId, fingerprint: thirdContext.fingerprint, amount: '10', date: '2026-11-22', method: '现金', attachments: [attachment] } });
    expect(third.status, JSON.stringify(third.body)).toBe(200);
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'paid' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 90000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(3);
  } finally { await api.close(); }
}, 60000);
