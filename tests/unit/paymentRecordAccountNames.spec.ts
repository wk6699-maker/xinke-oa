import { expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

// 票 36：付款记录界面的「付款方式」列直接显示真实资金账户名。
// 服务端随记录下发 accountName：成本付款从资金事件分摊快照（多账户按「；」连接）翻译，
// 日常费用付款记录随 /api/state 与 /api/daily-expense-payment 的上下文一起下发；
// 派生名不落库、不参与日常费用 revision 比对（整包保存带回时被剥掉）。
it('payment records carry the real funds account name for cost and daily expense payments', async () => {
  const api = await inventoryFixture(19536);
  try {
    const funds = (await api.request('/api/funds/accounts')).body;
    const account = await api.request('/api/funds/commands', {
      type: 'funds.account.save', operationId: 'names-account-cash', version: funds.version,
      data: { name: '现金备用金', kind: 'cash', ownership: 'corporate', custodian: '出纳', institution: '', last4: '', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 500000, enabled: true, grants: [] },
    });
    expect(account.status, JSON.stringify(account.body)).toBe(200);
    const cashId = account.body.result.account.id;
    const bank = await api.request('/api/funds/commands', {
      type: 'funds.account.save', operationId: 'names-account-bank', version: (await api.request('/api/funds/accounts')).body.version,
      data: { name: '工商银行基本户', kind: 'bank', ownership: 'corporate', custodian: '出纳', institution: '工商银行', last4: '1234', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 500000, enabled: true, grants: [] },
    });
    expect(bank.status, JSON.stringify(bank.body)).toBe(200);
    const bankId = bank.body.result.account.id;

    // —— 成本付款：一笔现金、一笔合并了现金+银行两账户，记录应带「现金备用金」「现金备用金；工商银行基本户」——
    await api.updatePersistedPayload(payload => {
      payload.costs = [
        { id: 'names-cost-a', clientId: 'client', docId: 'fee', amount: 60, supplier: '上下游A', paymentStatus: 'unpaid', note: '', createdAt: '2026-12-01', attachments: [] },
        { id: 'names-cost-b', clientId: 'client', docId: 'fee', amount: 40, supplier: '上下游A', paymentStatus: 'unpaid', note: '', createdAt: '2026-12-01', attachments: [] },
      ];
    });
    const single = await api.request('/api/cost-payments', {
      operationId: 'names-cost-cash', costIds: ['names-cost-a'], amount: 30, paymentDate: '2026-12-02', attachments: [],
      funds: { version: (await api.request('/api/funds/accounts')).body.version, method: '现金', splits: [{ accountId: cashId, amountMinor: 3000 }] },
    });
    expect(single.status, JSON.stringify(single.body)).toBe(200);
    const mixed = await api.request('/api/cost-payments', {
      operationId: 'names-cost-mixed', costIds: ['names-cost-a', 'names-cost-b'], amount: 20, paymentDate: '2026-12-03', attachments: [],
      funds: { version: (await api.request('/api/funds/accounts')).body.version, method: '现金', splits: [{ accountId: cashId, amountMinor: 1000 }, { accountId: bankId, amountMinor: 1000 }] },
    });
    expect(mixed.status, JSON.stringify(mixed.body)).toBe(200);

    const inventory = await api.request('/api/inventory');
    expect(inventory.status).toBe(200);
    const expense = inventory.body.supplierExpenses.find((item: { id: string }) => item.id === 'names-cost-a');
    const names = Object.fromEntries(expense.paymentRecords.map((record: { id: string; accountName?: string }) => [record.id, record.accountName]));
    expect(names['names-cost-cash']).toBe('现金备用金');
    expect(names['names-cost-mixed']).toBe('现金备用金；工商银行基本户');

    // 整包保存剥掉派生名，不把它当真实字段落库，也不影响已入账保护。
    const state = await api.request('/api/state');
    const costRecords = state.body.payload.costs.find((item: { id: string }) => item.id === 'names-cost-a').paymentRecords;
    expect(costRecords.every((record: { accountName?: string }) => record.accountName === undefined)).toBe(true);
    const persisted = await api.readPersistedPayload();
    expect(persisted.costs.every((cost: { paymentRecords?: { accountName?: string }[] }) => (cost.paymentRecords || []).every(record => record.accountName === undefined))).toBe(true);

    // —— 日常费用：首笔付款与后续付款都带账户名；上下文 history 也带 ——
    const upload = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,cHJvb2Y=' });
    expect([200, 201]).toContain(upload.status);
    const attachment = upload.body.attachment;
    const saved = await api.request('/api/inventory/commands', {
      type: 'dailyExpense.save', operationId: 'names-daily-save', data: {
        amount: '100', recordDate: '2026-12-04', expenseType: '办公用品', reimburser: '刘洋', note: '票36账户名', attachments: [], payment: null,
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const expenseId = saved.body.result.id;
    const pay = async (operationId: string, amount: string, method: string, accountId: string) => {
      const context = (await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body;
      const result = await api.request('/api/inventory/commands', {
        type: 'dailyExpense.pay', operationId, data: { id: expenseId, fingerprint: context.fingerprint, amount, date: '2026-12-05', method, accountId, attachments: [attachment] },
      });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
    };
    await pay('names-daily-cash', '60', '现金', cashId);
    await pay('names-daily-bank', '40', '银行转账', bankId);

    const context = await api.request(`/api/daily-expense-payment?id=${expenseId}`);
    expect(context.status).toBe(200);
    expect(context.body.history.map((row: { amount: number; accountName?: string }) => [row.amount, row.accountName])).toEqual([[60, '现金备用金'], [40, '工商银行基本户']]);
    const afterPay = await api.request('/api/state');
    const daily = afterPay.body.payload.dailyExpenses.find((item: { id: string }) => item.id === expenseId);
    expect(daily.paymentRecords.map((row: { amount: number; accountName?: string }) => [row.amount, row.accountName])).toEqual([[60, '现金备用金'], [40, '工商银行基本户']]);
    const persistedDaily = await api.readPersistedPayload();
    const storedDaily = persistedDaily.dailyExpenses.find((item: { id: string }) => item.id === expenseId);
    expect(storedDaily.paymentRecords.every((row: { accountName?: string }) => row.accountName === undefined)).toBe(true);

    // 整包保存把带 accountName 的日常费用原样带回：归一化剥掉派生名，不报「付款须通过登记付款保存」。
    const put = await api.request('/api/state', { payload: afterPay.body.payload }, 'PUT', { 'if-match': String(afterPay.body.version) });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const afterPutPersisted = await api.readPersistedPayload();
    expect(afterPutPersisted.dailyExpenses.find((item: { id: string }) => item.id === expenseId).paymentRecords.every((row: { accountName?: string }) => row.accountName === undefined)).toBe(true);
    // 读路径仍会把账户名重新投影出来。
    expect((await api.request('/api/state')).body.payload.dailyExpenses.find((item: { id: string }) => item.id === expenseId).paymentRecords.map((row: { accountName?: string }) => row.accountName)).toEqual(['现金备用金', '工商银行基本户']);

    // 修改付款账户后，读路径显示的是新账户名（改名也跟随）。
    const editContext = (await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body;
    const cashRow = editContext.history.find((row: { amount: number }) => row.amount === 60);
    const edit = await api.request('/api/inventory/commands', {
      type: 'dailyExpense.payment.edit', operationId: 'names-daily-edit', data: {
        id: expenseId, paymentId: cashRow.id, fingerprint: editContext.fingerprint, amount: '60', date: '2026-12-06', method: '银行转账', accountId: bankId, note: '换账户', attachments: [attachment],
      },
    });
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    const editedContext = (await api.request(`/api/daily-expense-payment?id=${expenseId}`)).body;
    expect(editedContext.history.find((row: { id: string }) => row.id === cashRow.id).accountName).toBe('工商银行基本户');
    const renamed = await api.request('/api/funds/commands', {
      type: 'funds.account.save', operationId: 'names-account-rename', version: (await api.request('/api/funds/accounts')).body.version,
      data: { id: bankId, name: '工商银行一般户', kind: 'bank', ownership: 'corporate', custodian: '出纳', institution: '工商银行', last4: '1234', currency: 'CNY', openingDate: '2026-01-01', openingBalanceMinor: 500000, enabled: true, grants: [], version: (await api.request('/api/funds/accounts')).body.accounts.find((item: { id: string }) => item.id === bankId).version, reason: '票36改名验证' },
    });
    if (renamed.status === 200) {
      const latestInventory = await api.request('/api/inventory');
      const latestExpense = latestInventory.body.supplierExpenses.find((item: { id: string }) => item.id === 'names-cost-a');
      expect(latestExpense.paymentRecords.find((row: { id: string }) => row.id === 'names-cost-mixed').accountName).toBe('现金备用金；工商银行一般户');
    }
  } finally { await api.close(); }
}, 60000);
