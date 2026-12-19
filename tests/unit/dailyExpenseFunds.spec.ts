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

// 票 04：登记付款保存即入账，账户分文不差的当场扣减，业务状态随之变化。
it('daily expenses register and post a payment immediately against the chosen account', () => {
  const f = fixture(), data = f.data();
  expect(f.state.funds.entries).toHaveLength(0);
  const first = f.run('dailyExpense.pay', data, 'maker', 'pay');
  expect(f.state.funds.entries).toHaveLength(1);
  expect(f.state.funds.entries[0]).toMatchObject({ accountId: 'cash', amountMinor: -6000, kind: 'expense' });
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000 - 6000);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.dailyExpenses[0].paymentRecords[0]).toMatchObject({ status: 'verified', amount: 60, accountId: 'cash' });
  expect(first.result).toMatchObject({ status: 'verified', amount: 60 });
  expect(f.state.funds.events).toEqual([expect.objectContaining({ sourceType: 'dailyExpensePayment', direction: 'out', amountMinor: 6000 })]);
  // paidMinor 是「已登记金额」；60/100 还没付清，状态停在未付清。
  expect(dailyExpensePaymentView(f.state, 'maker', 'expense')).toMatchObject({ paidMinor: 6000, remainingMinor: 4000, status: 'partial' });
  // 同一操作编号重放：不重复扣款、不产生第二条分录。
  expect(f.run('dailyExpense.pay', data, 'maker', 'pay').replay).toBe(true);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.funds.entries).toHaveLength(1);
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
  expect(() => f.run('dailyExpense.pay', { ...f.data(), amount: '101' }, 'maker', 'over')).toThrow('未付');
  const product = f.run('product.save', { name: 'After daily payment', unit: 'piece' }).result;
  expect(f.state.inventory.products).toContainEqual(product);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.funds.entries).toHaveLength(1);
});

// 带资金请求会被资金守卫直接挡下；校验失败或重放都不再额外扣款。
it('refuses a funds request, a bypass and a mismatched idempotency reuse', () => {
  const f = fixture(), data = f.data();
  const funds = { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] };
  for (const request of [funds, { ...funds, splits: [] }, { version: 1 }]) {
    expect(() => f.run('dailyExpense.pay', data, 'maker', 'bypass', request)).toThrow('尚不支持资金分配');
  }
  expect(f.state.dailyExpenses[0].paymentRecords).toBeUndefined();
  expect(f.state.funds.entries).toHaveLength(0);
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
  f.run('dailyExpense.pay', data, 'maker', 'same-id');
  expect(f.state.funds.entries).toHaveLength(1);
  expect(() => f.run('dailyExpense.pay', { ...data, note: 'changed' }, 'maker', 'same-id')).toThrow();
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.funds.entries).toHaveLength(1);
});
