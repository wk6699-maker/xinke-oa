import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 票 04：日常费用付款保存即入账——登记当场产生分录、余额变化，不再有待核实与核实环节。
it('daily expense payments post immediately on registration and keep the guard satisfied', async () => {
  const api = await inventoryFixture(19413);
  try {
    const state = (await api.request('/api/state')).body;
    state.payload.dailyExpenses = [{ id: 'daily', docId: 'DAY-1', amount: 100, reimburser: '测试报销人', attachments: [] }];
    expect((await api.request('/api/state', { payload: state.payload }, 'PUT', { 'if-match': String(state.version) })).status).toBe(200);
    const account = await api.request('/api/funds/commands', { type: 'funds.account.save', operationId: 'daily-account', version: 1, data: { name: 'Daily fixture', kind: 'cash', ownership: 'corporate', custodian: 'Company', institution: '', last4: '', currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 10000, enabled: true, grants: [] } });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const accountId = account.body.result.account.id;
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    const context = await api.request('/api/daily-expense-payment?id=daily');
    expect(context.status, JSON.stringify(context.body)).toBe(200);
    const command = { type: 'dailyExpense.pay', operationId: 'daily-payment', data: { id: 'daily', fingerprint: context.body.fingerprint, amount: '60', date: '2026-11-15', method: '现金', accountId, attachments: [upload.body.attachment] } };
    const ledger = `/api/funds/ledger?accountId=${accountId}`;
    // 写入中途失败必须整笔回滚：不留明细、不留分录、余额不动。
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/inventory/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/daily-expense-payment?id=daily')).body.paidMinor).toBe(0);
      expect((await api.request(ledger)).body.entries).toHaveLength(0);
      expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 10000 });
    });
    const first = await api.request('/api/inventory/commands', command);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.result).toMatchObject({ status: 'verified', amount: 60, accountId });
    expect((await api.request('/api/inventory/commands', command)).body.replay).toBe(true);
    // 登记即入账：明细在（已登记金额 60）、分录当场出现、余额从 100 减到 40。
    expect((await api.request('/api/daily-expense-payment?id=daily')).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 4000 });
    expect((await api.request(ledger)).body.entries).toEqual([expect.objectContaining({ amountMinor: -6000, kind: 'expense', source: expect.objectContaining({ type: 'dailyExpensePayment' }) })]);
    // 重放不重复扣款。
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 4000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(1);
    // 已入账的日常费用付款不再出现在资金核实的待核实或已核实清单里。
    const history = (await api.request('/api/funds/history')).body;
    expect(history.pending.filter((item: any) => item.sourceType === 'dailyExpensePayment')).toEqual([]);
    expect(history.verified.filter((item: any) => item.sourceType === 'dailyExpensePayment')).toEqual([]);
    // 客户端不得自行带资金字段绕过入账路径。
    const fresh = (await api.request('/api/daily-expense-payment?id=daily')).body;
    const forged = { ...command, operationId: 'daily-forged', data: { ...command.data, fingerprint: fresh.fingerprint, amount: '40' }, funds: { version: (await api.request('/api/funds/accounts')).body.version, splits: [{ accountId, amountMinor: 4000 }] } };
    const rejected = await api.request('/api/inventory/commands', forged);
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(400);
    expect(rejected.body.error).toContain('尚不支持资金分配');
    expect((await api.request(ledger)).body.entries).toHaveLength(1);
    // 核实与驳回入口对已入账的日常费用付款一律拒止。
    const row = { key: JSON.stringify(['dailyExpensePayment', 'expense:daily:daily-payment']), fingerprint: 'x' };
    const reconcile = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'daily-reconcile', version: (await api.request('/api/funds/accounts')).body.version, sourceVersion: 1, key: row.key, fingerprint: row.fingerprint, reason: '核对无误', verificationAttachments: [upload.body.attachment], splits: [{ accountId, amountMinor: 6000 }] });
    expect(reconcile.status).toBe(400);
    const reject = await api.request('/api/funds/commands', { type: 'funds.payment.reject', operationId: 'daily-reject', version: (await api.request('/api/funds/accounts')).body.version, key: row.key, fingerprint: row.fingerprint, reviewVersion: 1, reason: '账户有误' });
    expect(reject.status).toBe(400);
    // 登记第二笔付清余款：余额归零，业务状态变为已付款。
    const second = await api.request('/api/inventory/commands', { ...command, operationId: 'daily-payment-2', data: { ...command.data, fingerprint: fresh.fingerprint, amount: '40' } });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect((await api.request('/api/daily-expense-payment?id=daily')).body).toMatchObject({ paidMinor: 10000, remainingMinor: 0, status: 'paid' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 0 });
    expect((await api.request(ledger)).body.entries).toHaveLength(2);
    // 绕过命令直接改整包状态必须被已入账保护挡住。
    for (const change of ['paymentRecords', 'amount', 'delete']) {
      const current = (await api.request('/api/state')).body;
      if (change === 'paymentRecords') current.payload.dailyExpenses[0].paymentRecords = [];
      else if (change === 'amount') current.payload.dailyExpenses[0].amount = 200;
      else current.payload.dailyExpenses = [];
      expect((await api.request('/api/state', { payload: current.payload }, 'PUT', { 'if-match': String(current.version) })).status).toBe(400);
    }
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    expect((await api.request('/api/daily-expense-payment?id=daily', undefined, 'GET', { cookie })).status).toBe(403);
    expect((await api.request('/api/inventory/commands', command, 'POST', { cookie })).status).toBe(403);
  } finally { await api.close(); }
}, 30000);
