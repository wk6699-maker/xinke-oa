import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 日常费用付款的两段式：登记只落待核实明细，钱在资金核实环节才真正出账。
it('daily expense payments register without a debit and post on reconciliation', async () => {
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
    await api.withWriteFailure(async () => {
      expect((await api.request('/api/inventory/commands', command)).status).not.toBe(200);
      expect((await api.request('/api/daily-expense-payment?id=daily')).body.paidMinor).toBe(0);
      expect((await api.request(ledger)).body.entries).toHaveLength(0);
    });
    const first = await api.request('/api/inventory/commands', command);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect((await api.request('/api/inventory/commands', command)).body.replay).toBe(true);
    // 登记完：明细在（已登记金额 60）、钱没动、没核实完所以仍是未付清。
    expect((await api.request('/api/daily-expense-payment?id=daily')).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 10000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(0);
    // 带资金请求想跳过核实直接入账，必须被拒。指纹要用登记之后最新的，
    // 否则会被指纹校验先挡下，测不到资金守卫本身。
    const fresh = (await api.request('/api/daily-expense-payment?id=daily')).body;
    const forged = { ...command, operationId: 'daily-forged', data: { ...command.data, fingerprint: fresh.fingerprint, amount: '40' }, funds: { version: (await api.request('/api/funds/accounts')).body.version, splits: [{ accountId, amountMinor: 4000 }] } };
    const rejected = await api.request('/api/inventory/commands', forged);
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(400);
    expect(rejected.body.error).toContain('尚不支持资金分配');
    expect((await api.request(ledger)).body.entries).toHaveLength(0);
    // 核实这一笔，钱才出账。
    const history = (await api.request('/api/funds/history')).body;
    const row = history.pending.find((item: any) => item.sourceType === 'dailyExpensePayment');
    expect(row).toMatchObject({ amountMinor: 6000, accountIds: [accountId] });
    const reconciled = await api.request('/api/funds/commands', { type: 'funds.reconcile', operationId: 'daily-reconcile', version: (await api.request('/api/funds/accounts')).body.version, sourceVersion: 1, key: row.key, fingerprint: row.fingerprint, reason: '核对无误', verificationAttachments: [upload.body.attachment], splits: [{ accountId, amountMinor: 6000 }] });
    expect(reconciled.status, JSON.stringify(reconciled.body)).toBe(200);
    expect((await api.request('/api/daily-expense-payment?id=daily')).body).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
    expect((await api.request(ledger)).body).toMatchObject({ closingMinor: 4000 });
    expect((await api.request(ledger)).body.entries).toHaveLength(1);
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
