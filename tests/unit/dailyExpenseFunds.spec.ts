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

// 票 07：日常费用付款明细可改可删，账户流水同步。
it('modifies a posted daily-expense payment: old event voided, new event at new value, totals recomputed', () => {
  const f = fixture();
  const paid = f.run('dailyExpense.pay', f.data(), 'maker', 'pay');
  const paymentId = paid.result.id;
  const bank = { id: 'bank', version: 1, kind: 'bank', enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] };
  f.state.funds.accounts.push(bank);
  const editCommand = { id: 'expense', paymentId, fingerprint: f.data().fingerprint, amount: '30', date: '2026-11-20', method: '银行转账', accountId: 'bank', note: '改过', attachments: proof };
  const edited = f.run('dailyExpense.payment.edit', editCommand, 'maker', 'edit-1');
  const events = f.state.funds.events;
  expect(events).toHaveLength(2);
  expect(events[0].voided).toBe(true);
  expect(events[1].voided).toBeUndefined();
  expect(events[1]).toMatchObject({ sourceType: 'dailyExpensePayment', amountMinor: 3000, occurredOn: '2026-11-20', method: '银行转账' });
  // 原现金账户恢复 60 元，新银行账户扣 30 元。
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
  expect(fundsBalanceMinor(f.state, 'bank')).toBe(17000);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.dailyExpenses[0].paymentRecords[0]).toMatchObject({ id: paymentId, amount: 30, date: '2026-11-20', method: '银行转账', accountId: 'bank', note: '改过', status: 'verified' });
  expect(dailyExpensePaymentView(f.state, 'maker', 'expense')).toMatchObject({ paidMinor: 3000, remainingMinor: 7000, status: 'partial' });
  // 同一修改请求重放不重复作废/补记。
  const replay = f.run('dailyExpense.payment.edit', editCommand, 'maker', 'edit-1');
  expect(replay.replay).toBe(true);
  expect(f.state.funds.events).toHaveLength(2);
});

it('deletes a posted daily-expense payment: event voided, balance restored, expense back to unpaid', () => {
  const f = fixture();
  const paid = f.run('dailyExpense.pay', f.data(), 'maker', 'pay');
  const paymentId = paid.result.id;
  const deleted = f.run('dailyExpense.payment.delete', { id: 'expense', paymentId, fingerprint: f.data().fingerprint }, 'maker', 'del-1');
  expect(f.state.funds.events[0].voided).toBe(true);
  expect(f.state.funds.entries.every((entry: any) => entry.voided)).toBe(true);
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(20000);
  expect(f.state.dailyExpenses[0].paymentRecords).toEqual([]);
  expect(dailyExpensePaymentView(f.state, 'maker', 'expense')).toMatchObject({ paidMinor: 0, remainingMinor: 10000, status: 'unpaid' });
  expect(deleted.result).toMatchObject({ paidMinor: 0, remainingMinor: 10000, status: 'unpaid' });
});

it('rejects an edit that would overdraw the account or lacks permission', () => {
  const f = fixture();
  const paid = f.run('dailyExpense.pay', f.data(), 'maker', 'pay');
  const paymentId = paid.result.id;
  const before = structuredClone(f.state);
  // 把账户余额改到只剩 1000 分：60 元付款已让余额为负，改大金额到 90 元会被拒。
  const poor = structuredClone(f.state);
  poor.funds.accounts[0].openingBalanceMinor = 1000;
  expect(() => inventoryFundsCommand(poor, 'maker', { type: 'dailyExpense.payment.edit', operationId: 'poor-edit', data: { id: 'expense', paymentId, fingerprint: f.data().fingerprint, amount: '90', date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof } })).toThrow('余额不足');
  expect(poor.dailyExpenses[0].paymentRecords[0].amount).toBe(60);
  // 没有 dailyExpenseEdit / dailyExpenseDelete 的用户被拒。
  const viewer = { ...f.state, users: [...f.state.users, { id: 'viewer', role: '操作员', status: '正常', permissionGroupId: 'viewer' }], permissionGroups: [{ id: 'viewer', permissions: ['dailyExpenses'] }] };
  expect(() => inventoryFundsCommand(viewer, 'viewer', { type: 'dailyExpense.payment.edit', operationId: 'viewer-edit', data: { id: 'expense', paymentId, fingerprint: f.data().fingerprint, amount: '30', date: '2026-11-15', method: '现金', accountId: 'cash', note: '', attachments: proof } })).toThrow('FORBIDDEN');
  expect(() => inventoryFundsCommand(viewer, 'viewer', { type: 'dailyExpense.payment.delete', operationId: 'viewer-del', data: { id: 'expense', paymentId, fingerprint: f.data().fingerprint } })).toThrow('FORBIDDEN');
  expect(f.state).toEqual(before);
});
