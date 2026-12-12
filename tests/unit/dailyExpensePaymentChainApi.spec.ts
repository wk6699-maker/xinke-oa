import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 第二层：真实 HTTP 夹具上的整条链路（票 01 验收）。
// 一条 100 元的日常费用先付 60、再付 30，中间核实第一笔、最后撤销第一笔的核实：
// 余额只在核实那一刻减少、撤销那一刻回滚，费用级状态每一步都按剩余明细重算。
it('a daily expense paid in two installments posts only on verification and rolls back on revoke', async () => {
  const api = await inventoryFixture(19417, {
    // 审批流开启时，dailyExpense.pay 不带资金请求：登记的是待核实明细，不动余额。
    setupPayload: payload => { payload.inventory = { ...(payload.inventory || {}), financeWorkflow: { enabled: true } }; },
  });
  try {
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'chain-account', version: 1, data: { name: '日常费用账户', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 100000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    const ledger = `/api/funds/ledger?accountId=${accountId}`;
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(upload.status).toBe(201);
    const attachment = upload.body.attachment;

    // 录一条 100 元的费用，同时登记首笔 60 元付款：钱还没有出去，只在待核实队列里。
    const saved = await api.request('/api/inventory/commands', { type: 'dailyExpense.save', operationId: 'chain-save', data: {
      amount: '100', recordDate: '2026-11-20', expenseType: '办公费', reimburser: 'Admin', note: '分两笔付', attachments: [attachment],
      payment: { amount: '60', date: '2026-11-20', method: '现金', accountId },
    } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const expenseId = saved.body.result.id;
    expect(saved.body.result.paymentRecords).toMatchObject([{ amount: 60, status: 'pending', version: 1 }]);
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 100000, entries: [] });

    // 核实第一笔：余额只减这一笔，费用级状态仍是未付清。
    const firstHistory = (await api.request('/api/funds/history')).body;
    const first = firstHistory.pending.find((row: any) => row.sourceType === 'dailyExpensePayment' && row.sourceId === `expense:${expenseId}:${saved.body.result.paymentRecords[0].id}`);
    expect(first).toMatchObject({ amountMinor: 6000, receiptReview: { status: 'pending', version: 1 } });
    const verified = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'chain-verify-first', version: firstHistory.version, sourceVersion: 1, key: first.key, fingerprint: first.fingerprint, reviewVersion: first.receiptReview.version, reason: '核对无误', splits: [{ accountId, amountMinor: 6000 }], verificationAttachments: [attachment] });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 94000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(1);
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });

    // 再登记第二笔 30 元：待核实，不动余额。
    const context = (await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body;
    const second = await api.request('/api/inventory/commands', { type: 'dailyExpense.pay', operationId: 'chain-pay-second', data: { id: expenseId, fingerprint: context.fingerprint, amount: '30', date: '2026-11-21', method: '现金', attachments: [attachment] } });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 94000 });
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 9000, remainingMinor: 1000, status: 'partial' });

    // 撤销第一笔的核实：余额回滚到只剩未入账的状态，状态按剩余明细重算。
    const verifiedHistory = (await api.request('/api/funds/history')).body;
    const verifiedRow = verifiedHistory.verified.find((row: any) => row.sourceType === 'dailyExpensePayment');
    const revoked = await api.request('/api/funds/commands', { type: 'funds.reconcile.revoke', operationId: 'chain-revoke-first', eventId: verifiedRow.eventId, eventVersion: verifiedRow.eventVersion, version: verifiedHistory.version, reason: '第一笔金额登记错了' });
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
    const rolledBack = (await api.request(ledger)).body;
    expect(rolledBack).toMatchObject({ closingMinor: 100000 });
    // 原分录还在，另加一条等额反向分录：撤销不是删除，账要留下痕迹。
    expect(rolledBack.entries).toHaveLength(2);
    // 支出是负数分录，反向分录等额取正，两条相加回到零。
    expect(rolledBack.entries.map((entry: any) => entry.amountMinor).sort((a: number, b: number) => a - b)).toEqual([-6000, 6000]);
    // 撤销核实不等于删除这一笔：明细回到待核实，钱仍是「已登记」，
    // 所以已付合计不变（6000+3000），只有被驳回的明细才不计入已付。
    expect((await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body).toMatchObject({ paidMinor: 9000, remainingMinor: 1000, status: 'partial' });

    // 两笔都回到待核实：撤销只打回被撤销的那一笔，另一笔从未离开过队列。
    const after = (await api.request('/api/funds/history')).body;
    const pendingIds = after.pending.filter((row: any) => row.sourceType === 'dailyExpensePayment').map((row: any) => row.sourceId).sort();
    expect(pendingIds).toEqual([`expense:${expenseId}:${saved.body.result.paymentRecords[0].id}`, `expense:${expenseId}:${second.body.result.id}`].sort());
    expect(after.verified.filter((row: any) => row.sourceType === 'dailyExpensePayment')).toHaveLength(0);
  } finally { await api.close(); }
}, 60000);
