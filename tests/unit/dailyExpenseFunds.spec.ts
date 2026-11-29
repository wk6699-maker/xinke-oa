import { expect, it } from 'vitest';
import { inventoryFundsCommand } from '../../server/inventory-funds-command.mjs';
import { dailyExpensePaymentView } from '../../server/daily-expense-payments.mjs';
import { fundsBalanceMinor } from '../../server/funds-ledger.mjs';

const proof = [{ id: 'upload-abcd-1234.png', name: 'proof.png', url: '/uploads/upload-abcd-1234.png' }];
function fixture() {
  let state: any = {
    users: ['maker', 'reviewer', 'approver', 'cashier'].map(id => ({ id, role: '管理员', status: '正常' })),
    dailyExpenses: [{ id: 'expense', docId: 'DAY-1', amount: 100, reimburser: '张三', attachments: proof }],
    funds: { schemaVersion: 1, version: 1, accounts: [{ id: 'cash', version: 1, enabled: true, currency: 'CNY', openingDate: '2026-11-01', openingBalanceMinor: 20000, grants: [] }], entries: [], audit: [], operations: {} },
  };
  const run = (type: string, data: any = {}, user = 'maker', operationId = crypto.randomUUID(), funds?: any) => {
    const result = inventoryFundsCommand(state, user, { type, data, operationId, ...(funds ? { funds } : {}) });
    state = result.payload;
    return result;
  };
  return { run, get state() { return state; }, data: () => ({ id: 'expense', fingerprint: dailyExpensePaymentView(state, 'maker', 'expense').fingerprint, amount: '60', date: '2026-11-15', method: '现金', attachments: proof }) };
}

it('daily expenses record actual partial payments and funds once, never on fee creation', () => {
  const f = fixture(), data = f.data();
  expect(f.state.funds.entries).toHaveLength(0);
  expect(() => f.run('dailyExpense.pay', data)).toThrow('资金账户');
  const funds = { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] };
  const before = structuredClone(f.state);
  expect(() => f.run('dailyExpense.pay', data, 'maker', 'bad', { ...funds, splits: [{ accountId: 'cash', amountMinor: 5000 }] })).toThrow();
  expect(f.state).toEqual(before);
  f.run('dailyExpense.pay', data, 'maker', 'pay', funds);
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(dailyExpensePaymentView(f.state, 'maker', 'expense')).toMatchObject({ paidMinor: 6000, remainingMinor: 4000 });
  expect(f.run('dailyExpense.pay', data, 'maker', 'pay', funds).replay).toBe(true);
  expect(() => f.run('dailyExpense.pay', { ...f.data(), amount: '41' }, 'maker', 'over', { version: 2, splits: [{ accountId: 'cash', amountMinor: 4100 }] })).toThrow('未付');
  const product = f.run('product.save', { name: 'After daily payment', unit: 'piece' }).result;
  expect(f.state.inventory.products).toContainEqual(product);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
});

it('daily expenses reuse the global approval chain and debit only on cashier payment', () => {
  const f = fixture();
  f.run('approval.enable');
  const request = f.run('dailyExpense.pay', f.data()).result;
  expect(request).toMatchObject({ type: 'dailyExpense.pay', targetId: 'expense', status: 'review' });
  expect(f.state.dailyExpenses[0].paymentRecords).toBeUndefined();
  expect(f.state.funds.entries).toHaveLength(0);
  expect(() => f.run('approval.review', { id: request.id, version: request.version, pass: true })).toThrow('不同操作员');
  const reviewed = f.run('approval.review', { id: request.id, version: request.version, pass: true }, 'reviewer').result;
  const approved = f.run('approval.approve', { id: request.id, version: reviewed.version, pass: true }, 'approver').result;
  expect(f.state.funds.entries).toHaveLength(0);
  const data = { id: request.id, version: approved.version, date: '2026-11-16', method: '现金', attachments: proof };
  expect(() => f.run('approval.pay', data, 'cashier')).toThrow('资金账户');
  const funds = { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] };
  f.run('approval.pay', data, 'cashier', 'approved-payment', funds);
  expect(fundsBalanceMinor(f.state, 'cash')).toBe(14000);
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
  expect(f.state.inventory.financeApprovals[0].status).toBe('paid');
  expect(f.run('approval.pay', data, 'cashier', 'approved-payment', funds).replay).toBe(true);
});

it('rejects payment after approval if the underlying expense changes', () => {
  const f = fixture();
  f.run('approval.enable');
  const request = f.run('dailyExpense.pay', f.data()).result;
  const reviewed = f.run('approval.review', { id: request.id, version: request.version, pass: true }, 'reviewer').result;
  const approved = f.run('approval.approve', { id: request.id, version: reviewed.version, pass: true }, 'approver').result;
  f.state.dailyExpenses[0].amount = 110;
  const before = structuredClone(f.state);
  expect(() => f.run('approval.pay', { id: request.id, version: approved.version, date: '2026-11-16', method: '现金', attachments: proof }, 'cashier', 'stale-payment', { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] })).toThrow('变化');
  expect(f.state).toEqual(before);
});

it('refuses account bypass, insufficient balance and mismatched idempotency reuse', () => {
  const f = fixture(), data = f.data();
  for (const funds of [null, false, 0, {}]) expect(() => f.run('dailyExpense.pay', data, 'maker', 'bypass', funds)).toThrow();
  f.state.funds.accounts[0].openingBalanceMinor = 1000;
  expect(() => f.run('dailyExpense.pay', data, 'maker', 'short', { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] })).toThrow();
  expect(f.state.dailyExpenses[0].paymentRecords).toBeUndefined();
  f.state.funds.accounts[0].openingBalanceMinor = 20000;
  const funds = { version: 1, splits: [{ accountId: 'cash', amountMinor: 6000 }] };
  f.run('dailyExpense.pay', data, 'maker', 'same-id', funds);
  expect(() => f.run('dailyExpense.pay', { ...data, note: 'changed' }, 'maker', 'same-id', funds)).toThrow();
  expect(f.state.dailyExpenses[0].paymentRecords).toHaveLength(1);
});
