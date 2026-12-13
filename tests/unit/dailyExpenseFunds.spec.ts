import { expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { dailyExpensePaymentView } from '../../server/daily-expense-payments.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

const proof = [{ id: 'upload-abcd-1234.png', name: 'proof.png', url: '/uploads/upload-abcd-1234.png' }];
function fixture() {
  let state: any = {
    users: ['maker', 'reviewer', 'approver', 'cashier'].map(id => ({ id, role: '管理员', status: '正常' })),
    dailyExpenses: [{ id: 'expense', docId: 'DAY-1', amount: 100, reimburser: '张三', accountId: 'cash', attachments: proof }],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', version: 1, kind: 'cash', enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
  };
  const run = (type: string, data: any = {}, user = 'maker', operationId = crypto.randomUUID(), funds?: any) => {
    const result = inventoryFundsCommand(state, user, { type, data, operationId, ...(funds ? { funds } : {}) });
    state = result.payload;
    return result;
  };
  return { run, get state() { return state; }, data: () => ({ id: 'expense', fingerprint: dailyExpensePaymentView(state, 'maker', 'expense').fingerprint, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }) };
}

// 登记付款只落业务明细（待核实），资金账户分文不动：入账发生在资金核实环节。
it('daily expenses register a pending payment without touching the funds ledger', () => {
  const f = fixture(), data = f.data();
  expect(f.state.funds.entries).toHaveLength(0);
  f.run('dailyExpense.pay', data, 'maker', 'pay');
  expect(f.state.funds.entries).toHaveLength(0);
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.dailyExpenses[0].paymentRecords[0]).toMatchObject({ status: 'pending', amount: 60, accountId: 'cash' });
  // paidMinor 是「已登记金额」；没核实完就不算已付款，状态停在未付清。
  expect(dailyExpensePaymentView(f.state, 'maker', 'expense')).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
  expect(f.run('dailyExpense.pay', data, 'maker', 'pay').replay).toBe(true);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(() => f.run('dailyExpense.pay', { ...f.data(), amount: '101' }, 'maker', 'over')).toThrow('未付');
  const product = f.run('product.save', { name: 'After daily payment', unit: 'piece' }).result;
  expect(f.state.inventory.products).toContainEqual(product);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.funds.entries).toHaveLength(0);
});

// 带资金请求等于要求当场入账，必须被挡住——否则核实环节又成了摆设。
it('refuses a funds request, a bypass and a mismatched idempotency reuse', () => {
  const f = fixture(), data = f.data();
  const funds = { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] };
  for (const request of [funds, { ...funds, splits: [] }, { version: 1 }]) {
    expect(() => f.run('dailyExpense.pay', data, 'maker', 'bypass', request)).toThrow('尚不支持资金分配');
  }
  expect(f.state.dailyExpenses[0].paymentRecords).toBeUndefined();
  expect(f.state.funds.entries).toHaveLength(0);
  f.run('dailyExpense.pay', data, 'maker', 'same-id');
  expect(() => f.run('dailyExpense.pay', { ...data, note: 'changed' }, 'maker', 'same-id')).toThrow();
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.funds.entries).toHaveLength(0);
});
